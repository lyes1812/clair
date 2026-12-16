"use server";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/workspace";
import { loadCompanyDocument, saveCompanyDocument, CompanyDocumentError } from "@/lib/reporting/company-document-store";
import { EQUALITY_KEY, emptyEquality, parseEquality, EqualityError } from "@/lib/reporting/equality";
import { EqualityCalculationFormError, equalityCalculationFromForm } from "@/lib/reporting/equality-calculation-form";
export type EqualityCalculationFormState = { error?: string; ok?: string } | undefined;
const validId = (value: string) => /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
export async function saveEqualityCalculationAction(slug: string, displayedCompany: string, revision: number, campaignId: string, _previous: EqualityCalculationFormState, form: FormData): Promise<EqualityCalculationFormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (!workspace.company || workspace.company.id !== displayedCompany) return { error: "La société de ce formulaire a changé. Recharge la campagne avant d’enregistrer les compléments." };
  if (!validId(campaignId)) return { error: "Campagne introuvable pour cette société." };
  try {
    const current = await loadCompanyDocument(workspace.id, EQUALITY_KEY, parseEquality, emptyEquality);
    if (current.revision !== revision) throw new EqualityCalculationFormError("La campagne a changé dans un autre onglet. Recharge la page.");
    const previous = current.campaigns.find(row => row.id === campaignId);
    if (!previous) throw new EqualityCalculationFormError("Campagne introuvable pour cette société.");
    if (previous.regime !== "50-250" && previous.regime !== "over-250") throw new EqualityCalculationFormError("Choisis d’abord le régime applicable à la société pour cette campagne.");
    const prepared = equalityCalculationFromForm(form, { regime: previous.regime, from: previous.from, to: previous.to }, workspace.company.id);
    const candidate = { ...structuredClone(previous), ...prepared, status: "preparing" as const };
    const next = { ...current, campaigns: current.campaigns.map(row => row.id === campaignId ? candidate : row) };
    if (!parseEquality(next)) throw new EqualityCalculationFormError("Compléments invalides pour cette campagne. Vérifie la période, le régime et le dossier justificatif.");
    await saveCompanyDocument(workspace.id, session.user.id, EQUALITY_KEY, revision, next, parseEquality, { operation: "calculation-saved", itemCount: next.campaigns.length });
  } catch (error) { return { error: error instanceof EqualityCalculationFormError || error instanceof CompanyDocumentError || error instanceof EqualityError ? error.message : "Enregistrement des compléments refusé. Recharge la page avant de réessayer." }; }
  revalidatePath(`/e/${slug}/studio-rh/reporting-social`);
  return { ok: "Compléments enregistrés et indicateurs recalculés. La campagne est en préparation." };
}
export async function resetEqualityCalculationAction(slug: string, displayedCompany: string, revision: number, campaignId: string, _previous: EqualityCalculationFormState, _form: FormData): Promise<EqualityCalculationFormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (!workspace.company || workspace.company.id !== displayedCompany || !validId(campaignId)) return { error: "La société ou la campagne de ce formulaire a changé. Recharge la page." };
  try {
    const current = await loadCompanyDocument(workspace.id, EQUALITY_KEY, parseEquality, emptyEquality);
    if (current.revision !== revision) throw new EqualityCalculationFormError("La campagne a changé dans un autre onglet. Recharge la page.");
    if (!current.campaigns.some(row => row.id === campaignId)) throw new EqualityCalculationFormError("Campagne introuvable pour cette société.");
    const next = { ...current, campaigns: current.campaigns.map(row => row.id === campaignId ? { ...row, calculation: null, calculationSource: "", calculationDate: null, status: "preparing" as const } : row) };
    if (!parseEquality(next)) throw new EqualityCalculationFormError("Réinitialisation impossible. Vérifie le dossier de cette campagne.");
    await saveCompanyDocument(workspace.id, session.user.id, EQUALITY_KEY, revision, next, parseEquality, { operation: "calculation-reset", itemCount: next.campaigns.length });
  } catch (error) { return { error: error instanceof EqualityCalculationFormError || error instanceof CompanyDocumentError ? error.message : "Réinitialisation refusée. Recharge la page." }; }
  revalidatePath(`/e/${slug}/studio-rh/reporting-social`);
  return { ok: "Compléments de calcul retirés. La campagne est en préparation ; ses références Égapro sont conservées." };
}
