import { and, eq } from "drizzle-orm";
import { workspaceEvent, workspaceSetting } from "@/db/schema";
import { withWorkspace } from "@/db/workspace-scope";
import { DOSSIER_KEY, emptyDossier, parseDossier, type DossierSettings } from "./notes";

// Cap 13, lot L7b : procédure visée, notes et pièces du dossier, propres à la société. Le journal ne reçoit aucun texte de note.
export class DossierError extends Error {}

export async function getDossier(workspaceId: string): Promise<{ settings: DossierSettings; unreadable: boolean }> {
  const [row] = await withWorkspace(workspaceId, (tx) => tx.select({ value: workspaceSetting.value }).from(workspaceSetting)
    .where(and(eq(workspaceSetting.workspaceId, workspaceId), eq(workspaceSetting.key, DOSSIER_KEY))));
  if (!row) return { settings: emptyDossier(), unreadable: false };
  const parsed = parseDossier(row.value);
  return parsed ? { settings: parsed, unreadable: false } : { settings: emptyDossier(), unreadable: true };
}

export async function updateDossier(workspaceId: string, actor: string, change: (current: DossierSettings) => DossierSettings, detail: Record<string, unknown>): Promise<DossierSettings> {
  return withWorkspace(workspaceId, async (tx) => {
    await tx.insert(workspaceSetting).values({ workspaceId, key: DOSSIER_KEY, value: emptyDossier(), updatedBy: actor }).onConflictDoNothing();
    const [row] = await tx.select({ value: workspaceSetting.value }).from(workspaceSetting)
      .where(and(eq(workspaceSetting.workspaceId, workspaceId), eq(workspaceSetting.key, DOSSIER_KEY))).for("update");
    const current = row ? parseDossier(row.value) : null;
    if (!current) throw new DossierError("Dossier enregistré illisible : rien n’a été remplacé.");
    const next = parseDossier(change(current));
    if (!next) throw new DossierError("Dossier invalide après modification : rien n’a été enregistré.");
    await tx.update(workspaceSetting).set({ value: next, updatedBy: actor, updatedAt: new Date() })
      .where(and(eq(workspaceSetting.workspaceId, workspaceId), eq(workspaceSetting.key, DOSSIER_KEY)));
    await tx.insert(workspaceEvent).values({ workspaceId, actorUserId: actor, kind: "setting.changed", detail: { key: DOSSIER_KEY, ...detail } });
    return next;
  });
}
