import { requireWorkspace, workspaceDisplayName } from "@/lib/workspace";
import { buildWorkbook, type ExportCell } from "@/lib/export/xlsx";
import { xlsxResponse } from "@/lib/export/response";
import { loadCompanyDocument, CompanyDocumentError } from "@/lib/reporting/company-document-store";
import { EQUALITY_KEY, EQUALITY_SOURCES, emptyEquality, equalityCoverage, indicatorDefinitions, parseEquality, REGIME_LABELS } from "@/lib/reporting/equality";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { workspace } = await requireWorkspace(slug);
  const campaignId = new URL(request.url).searchParams.get("campagne") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(campaignId)) return new Response("Période requise.", { status: 400 });
  try {
    const settings = await loadCompanyDocument(workspace.id, EQUALITY_KEY, parseEquality, emptyEquality);
    const campaign = settings.campaigns.find(row => row.id === campaignId);
    if (!campaign) return new Response("Période introuvable pour cette société.", { status: 404 });
    const definitions = indicatorDefinitions(campaign.regime);
    const rows: ExportCell[][] = definitions.map(def => { const row = campaign.indicators[def.id]; return [def.label, row.status === "entered" ? "Résultat saisi" : row.status === "missing" ? "À renseigner" : "Non calculable", row.value || { nd: "résultat non renseigné" }, row.points === null ? { nd: row.status === "not-calculable" ? row.reason : "points non renseignés" } : row.points, def.maximum, row.source || { nd: "source non renseignée" }, row.sourceDate ?? { nd: "date non renseignée" }, row.reason]; });
    const coverage = equalityCoverage(campaign);
    const buffer = await buildWorkbook({
      title: "Index égalité FH · résultats Égapro saisis", workspaceName: workspaceDisplayName(workspace), generatedAt: new Date().toISOString(),
      filters: [{ label: "Période", value: `${campaign.from} → ${campaign.to}` }, { label: "Régime déclaré", value: REGIME_LABELS[campaign.regime] }, { label: "Statut", value: campaign.status }, { label: "Nature", value: "Résultats saisis ; note globale reprise d’Égapro" }],
      sheets: [
        { name: "Campagne", columns: [{ header: "Information", key: "label", kind: "text" }, { header: "Valeur", key: "value", kind: "text" }], rows: [["Note globale saisie", campaign.score === null ? { nd: "note Égapro non renseignée" } : campaign.score], ["Référence de la note", campaign.scoreSource || { nd: "référence non renseignée" }], ["Maximum calculable documenté", coverage.calculableMaximum === null ? { nd: "statuts incomplets ou régime non déterminé" } : coverage.calculableMaximum], ["Justification du périmètre", campaign.applicabilityReason], ["Date de déclaration renseignée", campaign.declarationDate ?? { nd: "déclaration non renseignée" }]] },
        { name: "Indicateurs", columns: [{ header: "Indicateur", key: "label", kind: "text", width: 45 }, { header: "Statut", key: "status", kind: "text" }, { header: "Résultat saisi", key: "value", kind: "text" }, { header: "Points", key: "points", kind: "nombre" }, { header: "Maximum", key: "maximum", kind: "nombre" }, { header: "Source", key: "source", kind: "text" }, { header: "Date", key: "date", kind: "date" }, { header: "Motif", key: "reason", kind: "text", width: 45 }], rows, note: "Un résultat manquant ne vaut ni zéro ni non-calculable. Les valeurs sont saisies, sans recalcul de l’Index par Clair." },
      ],
      sources: [...EQUALITY_SOURCES.map(source => ({ label: source.label, detail: source.url, syncedAt: null, status: "Référence officielle" })), { label: "Résultats saisis dans Clair", detail: campaign.scoreSource || "Références individuelles dans la feuille Indicateurs", syncedAt: null, status: "Saisie utilisateur" }],
      definitions: [{ term: "Note globale saisie", definition: "Résultat repris explicitement d’Égapro et identifié par sa référence. Clair ne le reconstitue pas à partir des salaires bruts." }, { term: "Maximum calculable documenté", definition: "Somme des maxima des indicateurs avec résultat saisi, seulement si les statuts de tous les indicateurs applicables sont renseignés. Ce maximum n’est pas une note." }, { term: "Assujettissement", definition: "Régime déclaré par l’utilisateur pour cette société. Il n’est pas déduit de la population des effectifs paramétrée dans Clair." }],
    });
    return xlsxResponse(buffer, `index-egalite-${campaign.to}-${workspace.company?.name ?? workspace.name}`);
  } catch (error) {
    if (error instanceof CompanyDocumentError) return new Response(error.message, { status: 422 });
    throw error;
  }
}
