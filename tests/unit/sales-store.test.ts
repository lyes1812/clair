import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.CLAIR_SECRETS_KEY ??= Buffer.alloc(32, 3).toString("base64");

const { db, pool } = await import("@/db/client");
const { organization } = await import("@/db/schema");
const sync = await import("@/lib/connectors/sync");
const { importSalesFiles } = await import("@/lib/sales/import");
const { readSalesInvoices } = await import("@/lib/sales/store");
const { getSalesRules, saveSalesRules } = await import("@/lib/sales/rules-store");
const { SALES_ROWS, SALES_RULES, salesCsv, salesXlsx } = await import("@/lib/sales/fixture");
type SalesSyncSummary = import("@/lib/sales/import").SalesSyncSummary;

// Dépôt des factures clients fictives (6 factures, CA HT 925,00 €) : aperçu, application, remplacement, isolement des espaces.
const run = Date.now();
const A = `test-sales-a-${run}`;
const B = `test-sales-b-${run}`;
const actor = null as unknown as string;
const enc = (s: string) => new TextEncoder().encode(s);

let first = "";
beforeAll(async () => {
  await db.insert(organization).values([
    { id: A, name: "Espace A", slug: A, createdAt: new Date() },
    { id: B, name: "Espace B", slug: B, createdAt: new Date() },
  ]);
  first = await importSalesFiles(A, [{ filename: "factures.csv", bytes: enc(salesCsv()) }], actor);
});
afterAll(async () => {
  await db.delete(organization).where(sql`id in (${A}, ${B})`);
  await pool.end();
});

describe("dépôt des factures clients", () => {
  it("aperçu : 6 factures, CA HT au centime, anomalie listée, rien en vigueur avant application", async () => {
    const s = await sync.getSync(A, first);
    expect(s!.status).toBe("preview");
    expect(s!.summary as SalesSyncSummary).toMatchObject({ invoiceCount: 6, htCents: 92_500, firstDate: "2026-01-15", lastDate: "2026-02-28", months: ["2026-01", "2026-02"], anomalyCount: 1 });
    expect(await readSalesInvoices(A)).toBeNull();
    const preview = await readSalesInvoices(A, first);
    expect(preview).toMatchObject({ pending: true });
    expect(preview!.invoices.map((i) => i.number)).toEqual(SALES_ROWS.map((r) => r[0]));
  });

  it("fichier refusé : dépôt en échec, avec la raison", async () => {
    const bad = await importSalesFiles(A, [{ filename: "doublon.csv", bytes: enc(salesCsv([...SALES_ROWS, SALES_ROWS[1]])) }], actor);
    const s = await sync.getSync(A, bad);
    expect(s!.status).toBe("failed");
    expect(s!.errorMessage).toMatch(/F-002 présente deux fois/);
  });

  it("application, même fichier redéposé sans doublon, nouveau fichier qui remplace le précédent", async () => {
    await sync.applySync(A, first, actor);
    expect((await readSalesInvoices(A))!.syncId).toBe(first);
    const again = await importSalesFiles(A, [{ filename: "factures.csv", bytes: enc(salesCsv()) }], actor);
    expect((await sync.getSync(A, again))!.status).toBe("unchanged");
    const xlsx = await importSalesFiles(A, [{ filename: "factures.xlsx", bytes: await salesXlsx() }], actor);
    expect((await sync.getSync(A, xlsx))!.summary).toMatchObject({ replaces: [first] });
    await sync.applySync(A, xlsx, actor);
    const now = await readSalesInvoices(A);
    expect(now).toMatchObject({ syncId: xlsx, pending: false });
    expect(now!.invoices.reduce((t, i) => t + i.htCents, 0)).toBe(92_500);
  });

  it("correspondances enregistrées par espace, isolées de l'autre espace", async () => {
    await saveSalesRules(A, SALES_RULES, actor);
    expect((await getSalesRules(A))!.value).toEqual(SALES_RULES);
    expect(await getSalesRules(B)).toBeNull();
    expect(await readSalesInvoices(B)).toBeNull();
  });
});
