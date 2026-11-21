import "@/styles/payroll-book.css";
import { FamilyTabs } from "@/components/FamilyTabs";
import { companyAddress } from "@/lib/company-routing";
import { KpiHeader } from "./components";
import { loadPayrollBook } from "./payroll-book-data";
import { PayrollBookView } from "./PayrollBookView";
import { KPI_VUES } from "./tabs";

export async function PayrollBookPage({ slug, search }: { slug: string; search: Record<string, string | string[] | undefined> }) {
  const data = await loadPayrollBook(slug, search);
  return <KpiHeader ctx={data.ctx} closedMonth={data.months.at(-1) ?? null}>
    <FamilyTabs label="Entrées KPI RH" testid="kpi-tabs" current="livre" tabs={KPI_VUES.map(view => ({ key: view.key, label: view.label,
      href: companyAddress(`/e/${slug}/studio-rh/kpi?vue=${view.key}`, data.companyId), soon: view.key === "livre" ? false : "soon" in view ? view.soon : false }))} />
    <PayrollBookView slug={slug} {...data} />
  </KpiHeader>;
}
