"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/workspace";
import { CompanyDocumentError, loadCompanyDocument, saveCompanyDocument } from "@/lib/reporting/company-document-store";
import { COMPLEMENT_KEY, complementDefinition, emptyComplements, parseComplementCsv, parseComplementEntry, parseComplements, scopeSchema, type ComplementScope } from "@/lib/croisee/complements";

export type ComplementFormState = { error?: string; ok?: string } | undefined;
export async function saveCroiseeComplement(slug: string, companyId: string, chapter: string, boundScope: ComplementScope, expectedRevision: number, entryId: string | null, _previous: ComplementFormState, form: FormData): Promise<ComplementFormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (!companyId || workspace.company?.id !== companyId) return { error: "La société affichée a changé. Recharge la page avant de saisir." };
  const scope = scopeSchema.safeParse(boundScope);
  if (!scope.success || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return { error: "Périmètre ou révision invalide. Recharge la page." };
  try {
    const current = await loadCompanyDocument(workspace.id, COMPLEMENT_KEY, parseComplements, emptyComplements);
    if (current.revision !== expectedRevision) return { error: "Ces compléments ont changé dans un autre onglet. Recharge la page avant de réessayer." };
    const old = entryId ? current.entries.find(e => e.id === entryId) : null;
    if (entryId && (!old || complementDefinition(old.metric)?.chapter !== chapter || old.scope.from !== scope.data.from || old.scope.to !== scope.data.to || old.scope.service !== scope.data.service)) return { error: "Ce complément n’appartient pas au périmètre affiché." };
    const operation = String(form.get("operation") ?? "save");
    let entries = [...current.entries];
    if (operation === "remove") {
      if (!old) return { error: "Complément introuvable." };
      entries = entries.filter(e => e.id !== old.id);
    } else if (operation === "csv") {
      if (entryId) return { error: "Opération invalide." };
      const imported = parseComplementCsv(String(form.get("csv") ?? ""), companyId, scope.data, chapter, randomUUID, new Date().toISOString());
      entries.push(...imported);
    } else if (operation === "save") {
      const metric = old?.metric ?? String(form.get("metric") ?? "");
      if (complementDefinition(metric)?.chapter !== chapter) return { error: "Indicateur absent de ce chapitre." };
      const population = String(form.get("population") ?? "").trim();
      const rawValue = String(form.get("value") ?? "").trim();
      const unit = String(form.get("unit") ?? "");
      const entry = parseComplementEntry({ id: old?.id ?? randomUUID(), metric, scope: scope.data, label: String(form.get("label") ?? ""), value: rawValue === "" ? null : unit === "texte" ? rawValue : rawValue.replace(",", "."), unit, definition: String(form.get("definition") ?? ""), source: String(form.get("source") ?? ""), sourceDate: String(form.get("sourceDate") ?? ""), status: String(form.get("status") ?? ""), population: population === "" ? null : /^\d+$/.test(population) ? Number(population) : NaN, updatedAt: new Date().toISOString() });
      if (!entry) return { error: "Vérifie la valeur, l’unité, la définition et la source. Une donnée documentée exige une valeur, une référence et une date de source ; un commentaire porte sur un seul mois." };
      entries = old ? entries.map(e => e.id === old.id ? entry : e) : [...entries, entry];
    } else return { error: "Opération inconnue." };
    const next = parseComplements({ ...current, entries });
    if (!next) return { error: "Dossier invalide ou limite de 500 compléments atteinte." };
    await saveCompanyDocument(workspace.id, session.user.id, COMPLEMENT_KEY, expectedRevision, next, parseComplements, { operation: operation === "remove" ? "complement-removed" : operation === "csv" ? "complements-imported" : "complement-saved", itemCount: entries.length });
    revalidatePath(`/e/${slug}/studio-rh/masse-salariale/croisee`);
    return { ok: operation === "remove" ? "Complément retiré." : "Compléments enregistrés pour cette société et ce périmètre." };
  } catch (error) {
    return { error: error instanceof CompanyDocumentError ? error.message : error instanceof Error && /^(En-tête|Ligne \d+|Aucune ligne|Import trop|Limite|Guillemets)/.test(error.message) ? error.message : "Enregistrement impossible. Recharge la page avant de réessayer." };
  }
}
