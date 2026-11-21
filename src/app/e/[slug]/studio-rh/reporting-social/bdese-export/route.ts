import { requireWorkspace, workspaceDisplayName } from "@/lib/workspace";
import { loadCompanyDocument } from "@/lib/reporting/company-document-store";
import { BDESE_CHAPTERS, BDESE_DEFINITION, BDESE_KEY, BDESE_REGIMES, BDESE_SOURCES, bdeseDossier, bdeseHorizon, bdeseSheet, emptyBdeseState, parseBdeseState } from "@/lib/reporting/bdese";
import { buildWorkbook, type SheetSpec } from "@/lib/export/xlsx";
import { xlsxResponse } from "@/lib/export/response";
export const dynamic = "force-dynamic";
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { workspace } = await requireWorkspace(slug);
  const rawYear = new URL(request.url).searchParams.get("annee") ?? "";
  if (!/^\d{4}$/.test(rawYear) || Number(rawYear) < 2000 || Number(rawYear) > 2100) return new Response("Année de dossier invalide.", { status: 400, headers: { "cache-control": "no-store" } });
  const state = await loadCompanyDocument(workspace.id, BDESE_KEY, parseBdeseState, emptyBdeseState);
  const dossier = bdeseDossier(state, Number(rawYear));
  const catalogue: SheetSpec = { name: "Rubriques", note: "Comptage des informations saisies, sans mesure de complétude réglementaire.", columns: [
    { key: "chapter", header: "Chapitre", kind: "text" }, { key: "label", header: "Rubrique", kind: "text", width: 55 }, { key: "count", header: "Informations saisies", kind: "nombre" }, { key: "status", header: "État", kind: "text" },
  ], rows: BDESE_CHAPTERS.map(chapter => { const rows = dossier.rows.filter(row => row.chapter === chapter.id); return [chapter.id, chapter.label, rows.length, rows.length ? "Informations à qualifier ligne par ligne" : { nd: "chapitre non renseigné" }]; }) };
  const buffer = await buildWorkbook({
    title: `BDESE · dossier de préparation ${dossier.year}`, workspaceName: workspaceDisplayName(workspace), generatedAt: new Date().toISOString(),
    filters: [{ label: "Société", value: workspace.company?.name ?? workspace.name }, { label: "Année de référence", value: String(dossier.year) },
      { label: "Horizon", value: bdeseHorizon(dossier.year).join(" · ") }, { label: "Cadre choisi", value: BDESE_REGIMES.find(regime => regime.id === dossier.regime)!.label },
      { label: "Référence de l’accord", value: dossier.regime === "accord" ? dossier.agreementReference || "n.d. — non renseignée" : "Sans objet : cadre distinct d’un accord" }, { label: "Révision du dossier", value: String(state.revision) },
      { label: "Portée", value: BDESE_DEFINITION }],
    sheets: [catalogue, bdeseSheet(dossier)],
    sources: [{ label: "Saisie dans Clair", detail: "Informations, références, dates de source et auteurs portés sur chaque ligne. Aucune validation réglementaire ou synchronisation documentaire automatique.", syncedAt: null, status: "Dossier de préparation" },
      ...BDESE_SOURCES.map(source => ({ label: source.label, detail: source.href, syncedAt: null, status: "Référence officielle" }))],
    definitions: [{ term: "Dossier BDESE", definition: BDESE_DEFINITION }, { term: "Origine", definition: "Saisie observée : information renseignée par un utilisateur. Perspective saisie : hypothèse explicitement qualifiée, obligatoire après l’année de référence." },
      { term: "Statuts", definition: "À renseigner : donnée absente ; Renseigné : valeur et référence saisies ; À vérifier : information de travail ; Non applicable motivé : motif saisi et aucune valeur. Aucun statut ne constitue un avis de conformité." },
      { term: "Montants et unités", definition: "Les valeurs sont conservées comme saisies, sans reconstitution ni addition entre unités ou chapitres. Une donnée absente est n.d. ; un zéro explicitement saisi est conservé." },
      { term: "Horizon", definition: "Deux années précédentes, année de référence et trois années de perspectives. Le cadre applicable est choisi par l’utilisateur et reste à vérifier selon l’accord et les textes applicables." }],
  });
  return xlsxResponse(buffer, `bdese-preparation-${dossier.year}.xlsx`);
}
