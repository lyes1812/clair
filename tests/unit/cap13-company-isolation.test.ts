import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Cap 13, lot L0 : test d'isolation A/B. Deux sociétés d'un même espace (et un autre espace) ne voient
// jamais les relevés, la balance âgée, le FEC, le plan de trésorerie, les catégories ni les saisies par créance de l'autre.
// Base PostgreSQL fictive migrée, rôle non superutilisateur (RLS en mode FORCE).

process.env.CLAIR_SECRETS_KEY ??= Buffer.alloc(32, 3).toString("base64");

const { db, pool } = await import("@/db/client");
const { organization } = await import("@/db/schema");
const sync = await import("@/lib/connectors/sync");
const { CompanySelectionError, withCompanyScope } = await import("@/db/workspace-scope");
const { createCompany, listCompanies } = await import("@/lib/companies");
const { importBankFiles } = await import("@/lib/bank/import");
const { readBankLedger } = await import("@/lib/bank/store");
const { fixtureCamt, fixtureIban, fixtureMonths } = await import("@/lib/bank/fixture");
const { importAgedFiles } = await import("@/lib/aged/import");
const { readAgedBalance } = await import("@/lib/aged/store");
const { AGED_AS_OF, agedCsv } = await import("@/lib/aged/fixture");
const { importFecFiles, fecCoverage } = await import("@/lib/fec/import");
const { fixtureFecBytes, fixtureFecFilename } = await import("@/lib/fec/fixture");
const { readCrisisLines, readSupplierLines, getCashPlan, updateCashPlan } = await import("@/lib/restructuring/crisis/store");
const { emptyCashPlan } = await import("@/lib/restructuring/crisis/cashplan");
const { getCategorization, updateCategorization } = await import("@/lib/bank/categorization-store");
const { getSetting, setSetting } = await import("@/lib/settings");
const { CLAIMS_KEY } = await import("@/lib/restructuring/crisis/claims");

const run = Date.now();
const W = `test-cap13-l0-${run}`;
const OTHER = `${W}-autre`;
const actor = null as unknown as string;
const enc = (s: string) => new TextEncoder().encode(s);
const fecOptions = { exerciseEnd: "2025-09" } as const;
const fecName = fixtureFecFilename(fecOptions);

let A = "";
let B = "";
let otherCompany = "";
let fecSync = "";
let bankSync = "";
let agedSync = "";
const inA = <T>(fn: () => Promise<T>) => withCompanyScope(W, A, fn);
const inB = <T>(fn: () => Promise<T>) => withCompanyScope(W, B, fn);

beforeAll(async () => {
  await db.insert(organization).values([
    { id: W, name: "Espace fictif Cap 13", slug: W, createdAt: new Date() },
    { id: OTHER, name: "Autre espace fictif", slug: OTHER, createdAt: new Date() },
  ]);
  A = (await listCompanies(W))[0].id;
  B = (await createCompany(W, actor, { name: "Société fictive B" })).id;
  otherCompany = (await listCompanies(OTHER))[0].id;

  // Tout le dossier de crise est déposé et saisi dans la société A.
  await inA(async () => {
    fecSync = await importFecFiles(W, [{ filename: fecName, bytes: fixtureFecBytes(fecOptions) }], actor);
    await sync.applySync(W, fecSync, actor);
    bankSync = await importBankFiles(W, [{ filename: "releve.xml", bytes: enc(fixtureCamt(fixtureMonths("2026-06", 3), 5_000_000, fixtureIban())) }], actor);
    await sync.applySync(W, bankSync, actor);
    agedSync = await importAgedFiles(W, [{ filename: "balance-agee.csv", bytes: enc(agedCsv()) }], actor, { asOf: AGED_AS_OF });
    await sync.applySync(W, agedSync, actor);
    await updateCashPlan(W, actor, (c) => ({ ...c, overdraftCents: 1_000_000 }), "overdraft-set");
    await updateCategorization(W, actor, (c) => ({ ...c, noAi: true }), "no-ai");
    await setSetting(W, CLAIMS_KEY, { fixture: true }, actor);
  });
});
afterAll(async () => {
  await db.delete(organization).where(sql`id in (${W}, ${OTHER})`);
  await pool.end();
});

describe("Cap 13 L0 : isolation par société dans un espace", () => {
  it("la société A lit bien son propre dossier (contrôle du jeu de test)", async () => {
    await inA(async () => {
      expect(await fecCoverage(W)).not.toEqual([]);
      expect((await readBankLedger(W)).length).toBeGreaterThan(0);
      expect(await readAgedBalance(W)).not.toBeNull();
      expect((await getCashPlan(W)).overdraftCents).toBe(1_000_000);
      expect((await getCategorization(W)).noAi).toBe(true);
      expect(await getSetting(W, CLAIMS_KEY, (v) => v)).toEqual({ fixture: true });
    });
  });

  it("la société B ne voit aucun FEC, relevé, balance âgée ni lecture d'aperçu de A", async () => {
    await inB(async () => {
      expect(await fecCoverage(W)).toEqual([]);
      expect(await readBankLedger(W)).toEqual([]);
      expect(await readBankLedger(W, bankSync)).toEqual([]);
      expect(await readAgedBalance(W)).toBeNull();
      expect(await readAgedBalance(W, agedSync)).toBeNull();
      expect(await sync.getSync(W, fecSync)).toBeNull();
      expect(await sync.getSync(W, bankSync)).toBeNull();
    });
  });

  it("la société B ne lit pas les écritures de A, même en forçant l'identifiant de lecture", async () => {
    await inB(async () => {
      expect(await readCrisisLines(W, { kind: "fec", syncId: fecSync, filename: fecName }, "2025-09-30")).toEqual([]);
      expect(await readSupplierLines(W, { kind: "fec", syncId: fecSync, filename: fecName }, "2025-09-30")).toEqual([]);
    });
  });

  it("la société B part d'un plan, de catégories et de saisies vierges, et ses écritures ne touchent pas A", async () => {
    await inB(async () => {
      expect(await getCashPlan(W)).toEqual(emptyCashPlan());
      expect((await getCategorization(W)).noAi).toBe(false);
      expect(await getSetting(W, CLAIMS_KEY, (v) => v)).toBeNull();
      await updateCashPlan(W, actor, (c) => ({ ...c, overdraftCents: 5 }), "overdraft-set");
    });
    await inA(async () => expect((await getCashPlan(W)).overdraftCents).toBe(1_000_000));
  });

  it("une applySync de A demandée depuis B est refusée sans rien appliquer", async () => {
    await expect(inB(() => sync.applySync(W, bankSync, actor))).rejects.toThrow();
  });

  it("un autre espace ne voit rien de A, et ne peut pas viser une société de W", async () => {
    await withCompanyScope(OTHER, otherCompany, async () => {
      expect(await readBankLedger(OTHER)).toEqual([]);
      expect(await readAgedBalance(OTHER)).toBeNull();
      expect(await readCrisisLines(OTHER, { kind: "fec", syncId: fecSync, filename: fecName }, "2025-09-30")).toEqual([]);
      expect(await getCashPlan(OTHER)).toEqual(emptyCashPlan());
    });
    await expect(withCompanyScope(OTHER, A, () => getCashPlan(OTHER))).rejects.toBeInstanceOf(CompanySelectionError);
  });
});
