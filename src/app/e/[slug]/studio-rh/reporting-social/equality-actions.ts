"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireWorkspace } from "@/lib/workspace";
import { companyAddress } from "@/lib/company-routing";
import { CompanyDocumentError, loadCompanyDocument, saveCompanyDocument } from "@/lib/reporting/company-document-store";
import { EQUALITY_KEY, EqualityError, INDICATOR_IDS, emptyEquality, newEqualityCampaign, parseEquality, type EqualityCampaign, type EqualityIndicator, type EqualityRegime } from "@/lib/reporting/equality";

export type EqualityFormState = { error?: string; ok?: string } | undefined;
const text = (form: FormData, name: string) => typeof form.get(name) === "string" ? String(form.get(name)).trim() : "";
export async function saveEqualityAction(slug: string, displayedCompany: string, revision: number, campaignId: string | null, _previous: EqualityFormState, form: FormData): Promise<EqualityFormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (!workspace.company || workspace.company.id !== displayedCompany) return { error: "La société sélectionnée a changé. Recharge le dossier avant de l’enregistrer." };
  let savedId: string;
  try {
    const current = await loadCompanyDocument(workspace.id, EQUALITY_KEY, parseEquality, emptyEquality);
    if (current.revision !== revision) throw new EqualityError("Le dossier a changé dans un autre onglet. Recharge la page.");
    const previous = campaignId ? current.campaigns.find(row => row.id === campaignId) : null;
    if (campaignId && !previous) throw new EqualityError("Période introuvable pour cette société.");
    const id = previous?.id ?? randomUUID();
    const candidate: EqualityCampaign = previous ? structuredClone(previous) : newEqualityCampaign(id, text(form, "from"), text(form, "to"), text(form, "regime") as EqualityRegime);
    candidate.from = text(form, "from"); candidate.to = text(form, "to"); candidate.regime = text(form, "regime") as EqualityRegime;
    candidate.applicabilityReason = text(form, "applicabilityReason");
    candidate.status = (text(form, "status") || "preparing") as EqualityCampaign["status"];
    const score = text(form, "score");
    if (score && !/^\d{1,3}$/.test(score)) throw new EqualityError("La note globale doit être un entier entre 0 et 100, ou rester vide.");
    candidate.score = score === "" ? null : Number(score);
    candidate.scoreSource = text(form, "scoreSource"); candidate.declarationDate = text(form, "declarationDate") || null;
    if (previous && (candidate.from !== previous.from || candidate.to !== previous.to || candidate.regime !== previous.regime)) {
      const documented = previous.calculation !== null || previous.score !== null || INDICATOR_IDS.some(key => previous.indicators[key].status !== "missing");
      if (documented) throw new EqualityError("Cette période ou ce régime porte déjà des résultats. Crée une nouvelle période, ou réinitialise explicitement les compléments et résultats avant de modifier ce périmètre.");
    }
    if (previous) for (const key of INDICATOR_IDS) {
      // Les indicateurs hors du régime choisi ne sont pas effacés en silence.
      if (!form.has(`${key}-status`)) continue;
      const points = text(form, `${key}-points`);
      if (points && !/^\d{1,2}$/.test(points)) throw new EqualityError("Points invalides : choisis une valeur du barème ou laisse le champ vide.");
      candidate.indicators[key] = { status: text(form, `${key}-status`) as EqualityIndicator["status"], points: points === "" ? null : Number(points), value: text(form, `${key}-value`), source: text(form, `${key}-source`), sourceDate: text(form, `${key}-sourceDate`) || null, reason: text(form, `${key}-reason`) };
    }
    const next = { ...current, campaigns: [...current.campaigns.filter(row => row.id !== id), candidate] };
    if (!parseEquality(next)) throw new EqualityError("Vérifie la période de douze mois, le régime, les points, les motifs et les références. Un résultat saisi exige une source datée ; un indicateur non calculable exige un motif et aucun point.");
    await saveCompanyDocument(workspace.id, session.user.id, EQUALITY_KEY, revision, next, parseEquality, { operation: previous ? "campaign-updated" : "campaign-created", itemCount: next.campaigns.length });
    savedId = id;
  } catch (error) { return { error: error instanceof EqualityError || error instanceof CompanyDocumentError ? error.message : "Enregistrement impossible. Recharge la page avant de réessayer." }; }
  revalidatePath(`/e/${slug}/studio-rh/reporting-social`);
  redirect(companyAddress(`/e/${slug}/studio-rh/reporting-social?vue=index&campagne=${savedId}`, workspace.company.id));
}
