import type { WorkbookSpec } from "@/lib/export/xlsx";
import type { CroiseeContext } from "@/app/e/[slug]/studio-rh/masse-salariale/croisee/context";
import { loadRestructuringContext } from "@/lib/restructuring/context";
import { restructuringWorkbook } from "@/lib/restructuring/export";
import { CompanyDocumentError } from "@/lib/reporting/company-document-store";
import { companyAddress } from "@/lib/company-routing";
import { requireWorkspace, workspaceDisplayName } from "@/lib/workspace";

export async function loadCroiseeProjects(ctx: CroiseeContext) {
  const { workspace } = await requireWorkspace(ctx.slug);
  if (workspace.id !== ctx.workspace.id || !workspace.company || workspace.company.id !== ctx.workspace.company?.id) throw new CompanyDocumentError("La société sélectionnée a changé. Recharge les projets.");
  const query = ctx.query as typeof ctx.query & { reference?: string; projet?: string };
  return loadRestructuringContext(ctx.slug, { reference: query.reference ?? "", projet: query.projet ?? "", vue: "overview" });
}
export async function croiseeProjectsWorkbook(ctx: CroiseeContext, generatedAt: string): Promise<WorkbookSpec> {
  const data = await loadCroiseeProjects(ctx);
  const spec = restructuringWorkbook({ ...data, workspaceName: workspaceDisplayName(ctx.workspace), generatedAt });
  return { ...spec, sheets: [...spec.sheets, { name: "Effectifs fin horizon", columns: [{ key: "metric", header: "Indicateur", kind: "text" as const, width: 58 }, { key: "etp", header: "ETP", kind: "etp" as const, width: 24 }, { key: "reason", header: "Observation", kind: "text" as const, width: 65 }], rows: [["Écart ETP de fin d’horizon (référence − projet)", data.model.endEtpDelta.value === null ? { nd: data.model.endEtpDelta.reason ?? "ETP non disponible." } : data.model.endEtpDelta.value, data.model.endEtpDelta.reason ?? "Stock contractuel au dernier mois de l’horizon."]], note: "Référence − projet ; aucune moyenne annuelle ni ETP payé reconstitué." }], title: "Masse salariale croisée · Restructuration", filters: [{ label: "Société", value: ctx.workspace.company?.name ?? "n.d. — société non sélectionnée" }, ...spec.filters] };
}
export function projectWorkspaceHref(ctx: CroiseeContext, selected: { reference?: string | null; proposal?: string | null }, view = "overview") {
  const query = new URLSearchParams({ vue: view });
  if (selected.reference) query.set("reference", selected.reference);
  if (selected.proposal) query.set("projet", selected.proposal);
  return companyAddress(`/e/${ctx.slug}/studio-restructuring?${query}`, ctx.workspace.company?.id);
}
