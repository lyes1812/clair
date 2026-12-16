import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
process.env.CLAIR_SECRETS_KEY ??= Buffer.alloc(32, 3).toString("base64");
process.env.CLAIR_ENABLE_FIXTURE_PROVIDERS = "true";
const { db, pool } = await import("@/db/client");
const { user, organization, workspaceCompany } = await import("@/db/schema");
const { withWorkspace, withCompanyScope } = await import("@/db/workspace-scope");
const sync = await import("@/lib/connectors/sync");
const { startRhPayslipScan, loadRhPayslipScan } = await import("@/lib/payroll/rh-payslips-store");
const { getRcPayslipScan } = await import("@/lib/payroll/rc-payslips-store");
const run = randomUUID(), ws = `rh-pdf-test-${run}`, actor = `rh-pdf-user-${run}`, A = randomUUID(), B = randomUUID();
const inCompany = <T>(id: string, fn: () => Promise<T>) => withCompanyScope(ws, id, fn);
const pause = () => new Promise(resolve => setTimeout(resolve, 25));
async function settleSource(id: string) {
  for (let n = 0; n < 200; n++) { const s = await sync.getSync(ws, id); if (s && s.status !== "running") return s; await pause(); }
  throw new Error("Source fictive bloquée");
}
async function settleScan() {
  for (let n = 0; n < 400; n++) { const s = await loadRhPayslipScan(ws); if (s && s.status !== "running") return s; await pause(); }
  throw new Error("Scan fictif bloqué");
}
beforeAll(async () => {
  await db.insert(user).values({ id: actor, name: "Utilisateur fictif", email: `${run}@example.invalid` });
  await db.insert(organization).values({ id: ws, name: "Recette PDF fictive", slug: ws, createdAt: new Date() });
  await withWorkspace(ws, tx => tx.insert(workspaceCompany).values([{ id: A, workspaceId: ws, name: "Fictive A" }, { id: B, workspaceId: ws, name: "Fictive B" }]), { allCompanies: true });
});
afterAll(async () => { await db.delete(organization).where(eq(organization.id, ws)); await db.delete(user).where(eq(user.id, actor)); await pool.end(); });
describe("Bulletins RH — isolation et paie inchangée", () => {
  it("lit A et B indépendamment sans réappliquer les sources ni toucher les RC", async () => {
    const baseline = new Map<string, string>();
    for (const [id, key] of [[A, "fixture-A-1"], [B, "fixture-B-1"]]) await inCompany(id, async () => {
      await sync.saveCredential(ws, "payfit", key, await sync.verifyKey("payfit", key), actor);
      const sourceId = await sync.startSync(ws, "payfit", ["2025-01"], actor);
      expect((await settleSource(sourceId))?.status).toBe("preview");
      await sync.applySync(ws, sourceId, actor); baseline.set(id, sourceId);
    });
    await Promise.all([A, B].map(id => inCompany(id, () => startRhPayslipScan(ws, actor, "2025-01", "2025-01"))));
    const states = await Promise.all([A, B].map(id => inCompany(id, settleScan)));
    expect(states.map(s => s.companyId)).toEqual(["test-a-1", "test-b-1"]);
    expect(states.map(s => s.payrollSyncId)).toEqual([baseline.get(A), baseline.get(B)]);
    expect(states.every(s => ["partial", "complete"].includes(s.status) && s.checkedPayslips > 0)).toBe(true);
    for (const id of [A, B]) await inCompany(id, async () => {
      expect((await sync.activeSync(ws, "payfit"))?.id).toBe(baseline.get(id));
      expect(await getRcPayslipScan(ws)).toBeNull();
    });
    expect(states[0].records.some(a => states[1].records.some(b => a.collaboratorId === b.collaboratorId))).toBe(false);
  }, 30_000);
  it("refuse période future et plus de 24 mois avant tout lancement", async () => {
    await inCompany(A, async () => {
      await expect(startRhPayslipScan(ws, actor, "2024-01", "2026-01")).rejects.toThrow(/24 mois/);
      await expect(startRhPayslipScan(ws, actor, "2099-01", "2099-01")).rejects.toThrow(/futur/);
    });
  });
});
