import "@/styles/pyramid.css";
import { FamilyTabs } from "@/components/FamilyTabs";
import { companyAddress } from "@/lib/company-routing";
import { demographyIdentity } from "@/lib/rh/demography-store";
import { personLabel } from "@/lib/rh/view";
import { KpiHeader } from "./components";
import { loadPyramid, type PyramidSearch } from "./pyramid-data";
import { PyramidForms } from "./PyramidForms";
import { PyramidView } from "./PyramidView";
import { KPI_VUES } from "./tabs";
export async function PyramidPage({ slug, search }: { slug: string; search: PyramidSearch }) {
  const data = await loadPyramid(slug, search);
  const { ctx } = data;
  const rh = ctx.collab.data;
  const company = ctx.collab.workspace.company;
  const entries = data.demography?.entries ?? [];
  return <KpiHeader ctx={ctx} closedMonth={data.month || null} bare>
    <FamilyTabs label="Entrées KPI RH" testid="kpi-tabs" current="pyramide" tabs={KPI_VUES.map(v => ({ key: v.key, label: v.label, href: companyAddress(v.key === "suivi" ? `/e/${slug}/studio-rh/kpi` : `/e/${slug}/studio-rh/kpi?vue=${v.key}`, company?.id), soon: "soon" in v ? v.soon : false }))} />
    <PyramidView slug={slug} data={data} />
    {data.editable && rh && ctx.collab.chosen && company && data.demography && <PyramidForms key={`${company.id}:${rh.build.id}`} slug={slug} companyId={company.id} buildId={rh.build.id} revision={data.demography.revision} people={rh.persons.map(p => {
      const e = entries.find(e => e.source === ctx.collab.chosen && e.personKey === p.personKey && e.identity === demographyIdentity(p));
      return { key: p.personKey, label: personLabel(p) ?? "Collaborateur sans nom", birthDate: e?.birthDate ?? "", sourceLabel: e?.sourceLabel ?? "" };
    })} templateHref={companyAddress(`/e/${slug}/studio-rh/kpi/pyramid-export?format=modele`, company.id)} />}
  </KpiHeader>;
}
