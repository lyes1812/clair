import "@/styles/donnees.css";
import "@/styles/reporting-social.css";
import "@/styles/bdese.css";
import { FamilyTabs } from "@/components/FamilyTabs";
import { requireWorkspace, workspaceDisplayName } from "@/lib/workspace";
import { loadPayrollContext } from "@/lib/payroll/context";
import { socialReportOf } from "@/lib/reporting/social";
import { loadCompanyDocument } from "@/lib/reporting/company-document-store";
import { BDESE_CHAPTERS, BDESE_KEY, bdeseDossier, bdeseYear, emptyBdeseState, parseBdeseState } from "@/lib/reporting/bdese";
import { REPORTING_VUES } from "./tabs";
import { BdeseView } from "./BdeseView";

type Search = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
export async function BdesePage({ slug, search }: { slug: string; search: Search }) {
  const { workspace } = await requireWorkspace(slug);
  const companyId = workspace.company?.id;
  const currentYear = Number(new Intl.DateTimeFormat("fr", { year: "numeric", timeZone: "Europe/Paris" }).format(new Date()));
  const year = bdeseYear(one(search.annee), currentYear);
  const chapter = BDESE_CHAPTERS.find(c => c.id === one(search.chapitre))?.id ?? "01";
  const base = `/e/${slug}/studio-rh/reporting-social`;
  if (!companyId) return <p className="notice">Choisis une société dans le sélecteur pour ouvrir son dossier BDESE.</p>;
  const [state, payroll] = await Promise.all([
    loadCompanyDocument(workspace.id, BDESE_KEY, parseBdeseState, emptyBdeseState), loadPayrollContext(slug),
  ]);
  const rawReport = socialReportOf(payroll, { mode: "civil", annee: String(year) });
  // Le rapport choisit une année disponible par défaut : ce dossier doit rester sur son année exacte.
  const report = rawReport.kind === "ready" && rawReport.selection.year === year ? rawReport : null;
  return <div className="rs-page bdese-page" data-testid="bdese-page">
    <header><span className="label">Studio RH</span><h1>Reporting social</h1></header>
    <FamilyTabs label="Entrées Reporting social" testid="rs-tabs" current="bdese" tabs={REPORTING_VUES.map(v => ({ key: v.key, label: v.label, href: `${base}?vue=${v.key}&annee=${year}&societe=${companyId}`, soon: "soon" in v ? v.soon : false }))} />
    <BdeseView slug={slug} companyId={companyId} companyName={workspace.company?.name ?? workspace.name} workspaceName={workspaceDisplayName(workspace)} dossier={bdeseDossier(state, year)} revision={state.revision} chapter={chapter} canEdit={workspace.role !== "reader"} report={report} />
  </div>;
}
