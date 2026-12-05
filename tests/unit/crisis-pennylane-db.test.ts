import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.CLAIR_SECRETS_KEY ??= Buffer.alloc(32, 3).toString("base64");
process.env.CLAIR_ENABLE_FIXTURE_PROVIDERS = "true";

const { db, pool } = await import("@/db/client");
const { organization } = await import("@/db/schema");
const sync = await import("@/lib/connectors/sync");
const { readCrisis } = await import("@/lib/restructuring/crisis/context");
const { readPennylaneLedger } = await import("@/lib/restructuring/crisis/pennylane-source");

// Cap 13, lot L9 : sans FEC appliqué, la lecture Pennylane (transport fictif, profil A) alimente la position.
const run = Date.now();
const A = `test-crisis-pl-a-${run}`;
const B = `test-crisis-pl-b-${run}`;
const actor = null as unknown as string;

async function settle(workspaceId: string, id: string) {
  for (let i = 0; i < 200; i++) {
    const s = await sync.getSync(workspaceId, id);
    if (s && s.status !== "running") return s;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("synchronisation bloquée");
}
const workspace = (id: string) => ({ id, name: "Espace fictif", role: "admin" as const, company: null as never });

beforeAll(async () => {
  await db.insert(organization).values([
    { id: A, name: "Espace A", slug: A, createdAt: new Date() },
    { id: B, name: "Espace B", slug: B, createdAt: new Date() },
  ]);
  const verified = await sync.verifyKey("pennylane", "fixture-pl-A-1");
  await sync.saveCredential(A, "pennylane", "fixture-pl-A-1", verified, actor);
  const id = await sync.startSync(A, "pennylane", ["2026-09"], actor);
  const s = await settle(A, id);
  if (s.status !== "preview") throw new Error(`statut ${s.status} ${s.errorMessage ?? ""}`);
  await sync.applySync(A, id, actor);
});
afterAll(async () => {
  await db.delete(organization).where(sql`id in (${A}, ${B})`);
  await pool.end();
});

describe("Cap 13 lit Pennylane quand aucun FEC n'est appliqué", () => {
  it("contrôles P01 et P02 passés sur l'exercice d'octobre 2025 à septembre 2026", async () => {
    const pl = await readPennylaneLedger(A);
    expect(pl?.exercise).toMatchObject({ filename: "Pennylane (API)", firstDate: "2025-10-01" });
    expect(pl?.control.blocking).toBeNull();
    expect(pl?.control.checks.map((c) => [c.code, c.status])).toEqual([["P01", "ok"], ["P02", "ok"]]);
  });
  it("position lue : source Pennylane affichée, dettes sociales créditrices, aucune banque", async () => {
    const ctx = await readCrisis(workspace(A), A, {});
    expect(ctx.ledger.kind).toBe("pennylane");
    expect(ctx.ledger.label).toMatch(/^Pennylane \(API\), lecture appliquée le /);
    expect(ctx.source).toMatchObject({ kind: "pennylane", filename: "Pennylane (API)" });
    if (ctx.position.kind !== "value") throw new Error(ctx.position.reason);
    expect(ctx.position.natures.find((n) => n.id === "social")!.debt.cents).toBeGreaterThan(0);
    expect(ctx.position.cash.available.cents).toBe(0);
  });
  it("isolation : un autre espace n'a ni lecture Pennylane ni position", async () => {
    expect(await readPennylaneLedger(B)).toBeNull();
    const ctx = await readCrisis(workspace(B), B, {});
    expect(ctx.position).toMatchObject({ kind: "nd", reason: expect.stringContaining("aucune lecture Pennylane") });
  });
});
