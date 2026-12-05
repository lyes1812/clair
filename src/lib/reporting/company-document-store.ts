import { and, eq, sql } from "drizzle-orm";
import { workspaceEvent, workspaceSetting } from "@/db/schema";
import { withWorkspace } from "@/db/workspace-scope";

export type CompanyDocumentKey = "rh.bdese.v1" | "rh.equality.v1" | "rh.croisee.complements.v1" | "rh.croisee.library.v1" | "rh.croisee.favorites.v1" | "rh.payfit.insights.v1" | "rh.payroll.counterUnits.v1";
const keys: CompanyDocumentKey[] = ["rh.bdese.v1", "rh.equality.v1", "rh.croisee.complements.v1", "rh.croisee.library.v1", "rh.croisee.favorites.v1", "rh.payfit.insights.v1", "rh.payroll.counterUnits.v1"];
export class CompanyDocumentError extends Error {}
const checkKey = (key: CompanyDocumentKey) => { if (!keys.includes(key)) throw new CompanyDocumentError("Dossier inconnu."); };

export async function loadCompanyDocument<T>(workspaceId: string, key: CompanyDocumentKey, parse: (value: unknown) => T | null, empty: () => T): Promise<T> {
  checkKey(key);
  const [row] = await withWorkspace(workspaceId, tx => tx.select({ value: workspaceSetting.value }).from(workspaceSetting).where(and(eq(workspaceSetting.workspaceId, workspaceId), eq(workspaceSetting.key, key))));
  if (!row) return empty();
  const value = parse(row.value);
  if (!value) throw new CompanyDocumentError("Dossier illisible. Les informations conservées n’ont pas été remplacées.");
  return value;
}

// Le contenu RH reste dans le paramètre de la société. Le journal ne reçoit que
// la révision et des compteurs, jamais les valeurs, commentaires ou justificatifs.
export async function saveCompanyDocument<T extends { revision: number }>(workspaceId: string, actor: string, key: CompanyDocumentKey, expectedRevision: number, next: T, parse: (value: unknown) => T | null, meta: { operation: string; itemCount: number }): Promise<number> {
  checkKey(key);
  const parsed = parse(next);
  if (!parsed || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= Number.MAX_SAFE_INTEGER || parsed.revision !== expectedRevision || !/^[a-z-]{1,40}$/.test(meta.operation) || !Number.isSafeInteger(meta.itemCount) || meta.itemCount < 0 || meta.itemCount > 100_000) throw new CompanyDocumentError("Dossier ou révision invalide.");
  const value = { ...parsed, revision: expectedRevision + 1 };
  await withWorkspace(workspaceId, async tx => {
    const [row] = await tx.select({ value: workspaceSetting.value }).from(workspaceSetting).where(and(eq(workspaceSetting.workspaceId, workspaceId), eq(workspaceSetting.key, key))).for("update");
    const current = row ? parse(row.value) : null;
    if (row && !current) throw new CompanyDocumentError("Dossier illisible. Aucune information n’a été remplacée.");
    if ((current?.revision ?? 0) !== expectedRevision || (!row && expectedRevision !== 0)) throw new CompanyDocumentError("Le dossier a changé dans un autre onglet. Recharge la page avant de réessayer.");
    const now = new Date();
    const changed = await tx.insert(workspaceSetting).values({ workspaceId, key, value, updatedBy: actor, updatedAt: now }).onConflictDoUpdate({
      target: [workspaceSetting.workspaceId, workspaceSetting.companyId, workspaceSetting.key],
      set: { value, updatedBy: actor, updatedAt: now },
      setWhere: and(eq(workspaceSetting.workspaceId, workspaceId), eq(workspaceSetting.key, key), sql`${workspaceSetting.value}->>'revision' = ${String(expectedRevision)}`),
    }).returning({ id: workspaceSetting.id });
    if (!changed.length) throw new CompanyDocumentError("Le dossier a changé dans un autre onglet. Recharge la page avant de réessayer.");
    await tx.insert(workspaceEvent).values({ workspaceId, actorUserId: actor, kind: "setting.changed", detail: { key, revision: value.revision, operation: meta.operation, itemCount: meta.itemCount } });
  });
  return value.revision;
}
