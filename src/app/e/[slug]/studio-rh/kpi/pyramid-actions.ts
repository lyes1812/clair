"use server";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/workspace";
import { loadCollabContext } from "@/lib/rh/view";
import { demographyIdentity, updateDemography } from "@/lib/rh/demography-store";
import { demographyCsv, DemographyError, PERSON_KEY, type DemographyEntry } from "@/lib/rh/pyramid";
import { isIsoDate } from "@/lib/connectors/months";

export type PyramidFormState = { error?: string; ok?: string } | undefined;
export async function savePyramidBirths(slug: string, companyId: string, buildId: string, revision: number, _previous: PyramidFormState, form: FormData): Promise<PyramidFormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (!companyId || workspace.company?.id !== companyId) return { error: "La société de ce formulaire a changé. Recharge la page." };
  const ctx = await loadCollabContext(slug);
  const data = ctx.data;
  if (!data || !ctx.chosen || data.build.id !== buildId) return { error: "La lecture RH a changé depuis l’affichage. Recharge la page avant de saisir les dates." };
  try {
    const operation = String(form.get("operation") ?? "single");
    if (operation === "remove") {
      const key = String(form.get("personKey") ?? "").trim();
      if (!PERSON_KEY.test(key) || !data.persons.some(p => p.personKey === key)) throw new DemographyError("Personne absente de la lecture de cette société.");
      await updateDemography(workspace.id, session.user.id, revision, ctx.chosen, [], false, buildId, [key]);
      revalidatePath(`/e/${slug}/studio-rh/kpi`);
      return { ok: "Date complémentaire retirée pour cette société et cette source." };
    }
    if (!["single", "csv"].includes(operation)) throw new DemographyError("Opération inconnue.");
    const rows = operation === "csv" ? demographyCsv(String(form.get("csv") ?? ""), companyId) : [{ personKey: String(form.get("personKey") ?? "").trim(), birthDate: String(form.get("birthDate") ?? "").trim(), sourceLabel: String(form.get("sourceLabel") ?? "").trim() }];
    if (!rows.length) throw new DemographyError("Aucune date renseignée à enregistrer.");
    const persons = new Map(data.persons.map(p => [p.personKey, p]));
    const entries: DemographyEntry[] = rows.map(row => {
      const person = persons.get(row.personKey);
      if (!PERSON_KEY.test(row.personKey) || !person || !row.personKey.startsWith(`${ctx.chosen}:`)) throw new DemographyError("Une personne est absente de la lecture de cette société. Recharge le modèle CSV.");
      if (!isIsoDate(row.birthDate) || !data.build.referenceDate || row.birthDate > data.build.referenceDate || !row.sourceLabel || row.sourceLabel.length > 180) throw new DemographyError("Date de naissance ou référence documentaire invalide.");
      return { ...row, source: ctx.chosen!, identity: demographyIdentity(person) };
    });
    await updateDemography(workspace.id, session.user.id, revision, ctx.chosen, entries, false, buildId);
  } catch (error) { return { error: error instanceof DemographyError ? error.message : "Enregistrement des compléments refusé. Recharge la page." }; }
  revalidatePath(`/e/${slug}/studio-rh/kpi`);
  return { ok: "Dates complémentaires enregistrées pour cette société et cette source." };
}
