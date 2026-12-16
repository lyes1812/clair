import { contractNatureLabel } from "@/lib/dsn/labels";
import { payrollBook } from "@/lib/rh/payroll-book";
import { workspaceDisplayName } from "@/lib/workspace";
import { loadSalaryAnalysis, type SalaryAnalysisSearch } from "./salary-analysis-data";

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

// Le chargeur commun vérifie la source retenue, la même lecture RH/journal et la
// clôture explicite PayFit. Il renvoie toutes les familles, sans calcul salarial.
export async function loadPayrollBook(slug: string, search: SalaryAnalysisSearch) {
  const data = await loadSalaryAnalysis(slug, search);
  const workspace = data.ctx.collab.workspace;
  const contracts = data.ctx.collab.data?.contracts ?? [];
  const natureLabels = new Map(contracts.flatMap(contract => contract.nature ? [[contract.nature, contractNatureLabel(contract.nature)] as const] : []));
  const model = payrollBook({ payroll: data.payroll, role: workspace.role, contracts, natureLabels,
    rubricKey: one(search.rubrique), nature: one(search.nature), q: one(search.q), page: one(search.page) });
  return { ctx: data.ctx, model, months: data.closedMonths, notices: data.notices,
    companyId: workspace.company?.id ?? null, workspaceName: workspaceDisplayName(workspace) };
}
export type PayrollBookData = Awaited<ReturnType<typeof loadPayrollBook>>;
