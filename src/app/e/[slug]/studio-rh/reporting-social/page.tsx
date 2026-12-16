import "@/styles/donnees.css";
import "@/styles/reporting-social.css";
import { FamilyTabs } from "@/components/FamilyTabs";
import { STUDIO_RH_ITEMS } from "@/lib/nav";
import { PageHead } from "../../donnees/ui";
import { requireWorkspace, workspaceDisplayName } from "@/lib/workspace";
import { loadPayrollContext } from "@/lib/payroll/context";
import { socialReportOf } from "@/lib/reporting/social";
import { isMonth } from "@/lib/connectors/months";
import { ReportView } from "./ReportView";
import { EqualityPage } from "./EqualityPage";
import { BdesePage } from "./BdesePage";
import { REPORTING_VUES, resolveReportingVue } from "./tabs";

export const dynamic = "force-dynamic";
type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const ITEM = STUDIO_RH_ITEMS.find((i) => i.path === "studio-rh/reporting-social")!;

export default async function ReportingSocialPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Search> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const vue = resolveReportingVue(one(sp.vue));
  if (vue === "index") return <EqualityPage slug={slug} search={sp} />;
  if (vue === "bdese") return <BdesePage slug={slug} search={sp} />;
  const { workspace } = await requireWorkspace(slug);
  const base = `/e/${slug}/studio-rh/reporting-social`;
  const report = socialReportOf(await loadPayrollContext(slug), sp);
  const period = new URLSearchParams();
  if (report?.kind === "ready") {
    period.set("mode", report.selection.mode);
    period.set("fin", report.selection.fin);
    period.set("annee", String(report.selection.year));
  } else {
    if (["civil", "glissant"].includes(one(sp.mode))) period.set("mode", one(sp.mode));
    if (isMonth(one(sp.fin))) period.set("fin", one(sp.fin));
    if (/^\d{4}$/.test(one(sp.annee))) period.set("annee", one(sp.annee));
  }
  return (
    <div className="rs-page">
      <PageHead kicker="Studio RH" title={ITEM.label}>
        <p className="desc">{ITEM.summary}</p>
      </PageHead>
      <FamilyTabs label="Entrées Reporting social" testid="rs-tabs" current={vue} tabs={REPORTING_VUES.map((v) => ({ key: v.key, label: v.label, href: `${base}?vue=${v.key}${period.size ? `&${period.toString()}` : ""}`, soon: "soon" in v ? v.soon : undefined }))} />
      <ReportView report={report} slug={slug} workspaceName={workspaceDisplayName(workspace)} />
    </div>
  );
}
