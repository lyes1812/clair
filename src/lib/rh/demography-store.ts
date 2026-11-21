import { and, eq, sql } from "drizzle-orm";
import { rhBuild, workspaceEvent, workspaceSetting } from "@/db/schema";
import { withWorkspace } from "@/db/workspace-scope";
import { canonicalJson, sha256 } from "@/lib/crypto";
import type { PersonDraft, RhSource } from "./referential/types";
import { DEMOGRAPHY_KEY, DemographyError, PERSON_KEY, emptyDemography, parseDemography, type DemographyEntry, type DemographySettings } from "./pyramid";

// Jamais de nom, prénom ni NIR déduit : l'empreinte ne sert qu'à ne pas reprendre
// un complément quand l'identité externe stable de la source a changé.
export function demographyIdentity(person: Pick<PersonDraft, "personKey" | "externalId" | "identifierKind" | "siren">): string {
  return sha256(canonicalJson({ personKey: person.personKey, externalId: person.externalId, identifierKind: person.identifierKind, siren: person.siren }));
}
export async function getDemography(workspaceId: string): Promise<DemographySettings> {
  const [row] = await withWorkspace(workspaceId, tx => tx.select({ value: workspaceSetting.value }).from(workspaceSetting).where(and(eq(workspaceSetting.workspaceId, workspaceId), eq(workspaceSetting.key, DEMOGRAPHY_KEY))));
  if (!row) return emptyDemography();
  const value = parseDemography(row.value);
  if (!value) throw new DemographyError("Compléments de naissance illisibles. Aucune donnée remplacée.");
  return value;
}
export function applicableBirthDates(entries: DemographyEntry[], source: RhSource, persons: PersonDraft[]): Map<string, string> {
  const identities = new Map(persons.map(p => [p.personKey, demographyIdentity(p)]));
  return new Map(entries.filter(e => e.source === source && identities.get(e.personKey) === e.identity).map(e => [e.personKey, e.birthDate]));
}
export async function updateDemography(workspaceId: string, actor: string, expectedRevision: number, source: RhSource, entries: DemographyEntry[], replace: boolean, expectedBuildId?: string, removeKeys: string[] = []): Promise<void> {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= Number.MAX_SAFE_INTEGER || entries.some(e => e.source !== source) || removeKeys.some(key => !PERSON_KEY.test(key) || !key.startsWith(`${source}:`)) || !parseDemography({ revision: expectedRevision, entries })) throw new DemographyError("Compléments de naissance invalides.");
  await withWorkspace(workspaceId, async tx => {
    if (expectedBuildId) {
      const [build] = await tx.select({ id: rhBuild.id }).from(rhBuild).where(and(eq(rhBuild.id, expectedBuildId), eq(rhBuild.source, source), eq(rhBuild.status, "current"))).for("share");
      if (!build) throw new DemographyError("La lecture RH a changé depuis l’affichage. Recharge la page.");
    }
    const [row] = await tx.select({ value: workspaceSetting.value }).from(workspaceSetting).where(and(eq(workspaceSetting.workspaceId, workspaceId), eq(workspaceSetting.key, DEMOGRAPHY_KEY))).for("update");
    const current = row ? parseDemography(row.value) : emptyDemography();
    if (!current) throw new DemographyError("Compléments de naissance illisibles. Aucune donnée remplacée.");
    if (current.revision !== expectedRevision) throw new DemographyError("Ces compléments ont changé dans un autre onglet. Recharge la page.");
    const replacedKeys = new Set([...entries.map(e => e.personKey), ...removeKeys]);
    const next = { revision: expectedRevision + 1, entries: [...current.entries.filter(e => e.source !== source || (!replace && !replacedKeys.has(e.personKey))), ...entries] };
    if (!parseDemography(next)) throw new DemographyError("Limite de compléments atteinte ou données invalides.");
    const updated = await tx.insert(workspaceSetting).values({ workspaceId, key: DEMOGRAPHY_KEY, value: next, updatedBy: actor, updatedAt: new Date() }).onConflictDoUpdate({ target: [workspaceSetting.workspaceId, workspaceSetting.companyId, workspaceSetting.key], set: { value: next, updatedBy: actor, updatedAt: new Date() }, setWhere: sql`${workspaceSetting.value}->>'revision' = ${String(expectedRevision)}` }).returning({ id: workspaceSetting.id });
    if (!updated.length) throw new DemographyError("Ces compléments ont changé dans un autre onglet. Recharge la page.");
    await tx.insert(workspaceEvent).values({ workspaceId, actorUserId: actor, kind: "setting.changed", detail: { key: DEMOGRAPHY_KEY, revision: next.revision, rowCount: next.entries.length, changedCount: entries.length, removedCount: removeKeys.length, operation: replace ? "source-replaced" : "entry-saved" } });
  });
}
