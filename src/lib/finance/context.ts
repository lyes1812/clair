import { buildContributors } from "@/lib/sales/contributors";
import { project } from "@/lib/budget/engine";
import { getScenario, listScenarios } from "@/lib/budget/store";
import { loadCompta } from "@/lib/payroll/context";
import { hasAtLeast } from "@/lib/roles";
import { resolveSource } from "@/lib/sources";
import { requireWorkspace, workspaceDisplayName } from "@/lib/workspace";
import { buildActuals } from "./actuals";
import { buildFinanceProjection } from "./plans";
import { getFinanceSettings } from "./store";
import type { FinancePlan, FinanceRhMonth } from "./types";
import { FINANCE_VIEWS, type FinanceRevenue, type FinanceViewId } from "./view-types";
import { buildRevenue, compareRevenue, coveredMonths, distinctValues } from "@/lib/sales/revenue";
import { commissionRates, portfolioRunoff } from "@/lib/sales/insights";
import { getSalesRules } from "@/lib/sales/rules-store";
import { readSalesInvoices } from "@/lib/sales/store";
import { buildPilot, parseActivity } from "@/lib/sales/pilot";
import { DEMO_PILOT_RULES, salesCsv } from "@/lib/sales/fixture";
import { parseSalesFile } from "@/lib/sales/parser";

export const yearMonths = (year: number) => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
export type FinanceQuery = Record<string, string | undefined>;

// Pas de « dernier scénario » implicite : seules les versions explicitement choisies sont lues.
export async function loadFinanceContext(slug: string, query: FinanceQuery) {
  const { workspace } = await requireWorkspace(slug);
  const [source, accounting, settings, scenarios] = await Promise.all([
    resolveSource(workspace.id, "accounting"), loadCompta(workspace.id), getFinanceSettings(workspace.id), listScenarios(workspace.id),
  ]);
  const isRevenue = query.vue === "revenue";
  const [sales, salesRules] = isRevenue ? await Promise.all([readSalesInvoices(workspace.id), getSalesRules(workspace.id)]) : [null, null];
  const salesYears = sales ? sales.invoices.map((i) => Number(i.date.slice(0, 4))) : [];
  const years = [...new Set([...accounting.months, ...Object.keys(accounting.nd)].map((m) => Number(m.slice(0, 4)))
    .concat(settings.plans.map((p) => p.year)).concat(salesYears).filter((y) => Number.isInteger(y) && y >= 2000 && y <= 2100))].sort((a, b) => b - a);
  const requestedYear = Number(query.annee);
  const year = Number.isInteger(requestedYear) && requestedYear >= 2000 && requestedYear <= 2100 ? requestedYear : years[0] ?? new Date().getFullYear();
  if (!years.includes(year)) years.push(year);
  years.sort((a, b) => b - a);
  const months = yearMonths(year);
  const knownMonths = (isRevenue && sales ? [...new Set(sales.invoices.map((i) => i.date.slice(0, 7)))] : accounting.months).filter((m) => m.startsWith(`${year}-`)).sort();
  const validMonth = (s: string | undefined): s is string => Boolean(s && months.includes(s));
  const from = validMonth(query.debut) ? query.debut : months[0];
  const requestedTo = validMonth(query.fin) ? query.fin : knownMonths.at(-1) ?? months[11];
  const to = requestedTo >= from ? requestedTo : from;
  const view: FinanceViewId = FINANCE_VIEWS.some((v) => v.id === query.vue) ? query.vue as FinanceViewId : "overview";
  const plans = settings.plans.filter((p) => p.year === year);
  const selectedPlan = plans.find((p) => p.id === query.plan) ?? null;
  const selectedBudget = plans.find((p) => p.id === query.budget && p.kind === "budget") ?? null;
  // Onglet CA : année de comparaison choisie (antérieure à l'année analysée), N-1 par défaut ; budget « ca » = budget des Réglages.
  const compareYear = /^\d{4}$/.test(query.comparaison ?? "") && Number(query.comparaison) < year ? Number(query.comparaison) : year - 1;
  const offset = compareYear - year;
  const rulesBudget = query.budget === undefined || query.budget === "ca";
  // Si la source retenue change pendant la lecture, on n'attribue pas ses lignes à une autre source.
  const compta = accounting.source === source.chosen ? accounting : { ...accounting, lines: [], months: [], error: true };
  const actuals = buildActuals(compta, months, settings.mappings);
  const previous = buildActuals(compta, yearMonths(year - 1), settings.mappings);
  const rhCache = new Map<string, Promise<FinanceRhMonth[]>>();
  const rhFor = (plan: FinancePlan) => {
    if (plan.personnelSource !== "rh" || !plan.rhScenarioId) return Promise.resolve([]);
    const id = plan.rhScenarioId;
    if (!rhCache.has(id)) rhCache.set(id, (async () => {
      try {
        const full = await getScenario(workspace.id, id);
        if (!full) return [];
        const result = project(full.base, full.scenario.firstMonth, full.scenario.lastMonth, full.hypotheses, full.scenario.conventions);
        if (result.kind !== "value") return [];
        return result.months.map((m) => ({ month: m.month, cell: m.kind === "value" ? { cents: m.cost, reason: null } : { cents: null, reason: "Projection RH non calculable pour ce mois." } }));
      } catch { return []; }
    })());
    return rhCache.get(id)!;
  };
  const projection = selectedPlan ? buildFinanceProjection(actuals, selectedPlan, await rhFor(selectedPlan)) : null;
  const budgetMonths = selectedBudget ? buildFinanceProjection(actuals, selectedBudget, await rhFor(selectedBudget)) : null;
  const shownMonths = months.filter((m) => m >= from && m <= to);
  let revenue: FinanceRevenue | null = null;
  if (isRevenue) {
    const columns = sales?.summary.profile?.attributes ?? [];
    const values: Record<string, string[]> = {};
    if (sales) for (const c of columns) {
      const d = distinctValues(sales.invoices, c, 51);
      if (d.length <= 50) values[c] = d.map((x) => x.value);
    }
    const s = sales?.summary;
    // À dates constantes : la période s'arrête au dernier mois couvert par un fichier de factures (ex. novembre quand les
    // factures vont jusqu'au 27/11) ; les mois suivants ne sont ni zéro ni n.d. en bloc, ils sont simplement hors période.
    const covered = coveredMonths(sales?.files.filter((f) => !f.summary.complement).map((f) => f.summary) ?? []);
    const lastCovered = shownMonths.filter((m) => covered.has(m)).pop();
    const salesMonths = lastCovered ? shownMonths.filter((m) => m <= lastCovered) : shownMonths;
    const cutAfter = lastCovered && salesMonths.length < shownMonths.length ? lastCovered : null;
    const activity = parseActivity(query.activite);
    const runoff = sales ? portfolioRunoff(sales.invoices, salesRules?.value ?? null, salesMonths) : null;
    const budgetByMonth = budgetMonths ? Object.fromEntries(budgetMonths.map((b) => [b.month, b.cells.revenue])) : null;
    let pilot = sales ? buildPilot({ invoices: sales.invoices, rules: salesRules?.value ?? null, months: salesMonths, covered, activity, budget: budgetByMonth, runoff, offset, rulesBudget }) : null;
    // Mode démo, clairement signalé : seulement quand l'espace n'a aucun fichier de factures en vigueur.
    let demo = false;
    if (!sales && query.demo === "1") {
      const fixture = await parseSalesFile(new TextEncoder().encode(salesCsv()));
      const demoCovered = coveredMonths([{ firstDate: "2026-01-01", lastDate: "2026-02-28" }]);
      pilot = buildPilot({ invoices: fixture.invoices, rules: DEMO_PILOT_RULES, months: ["2026-01", "2026-02"], covered: demoCovered, activity, budget: null, runoff: null });
      demo = true;
    }
    revenue = {
      pilot, demo, activity, // Page d'arrivée du CA : la synthèse (vue exécutive) dès qu'un fichier de factures est appliqué ; sinon le tableau de bord, qui propose la démo.
      tab: query.ca === "analyses" ? "analyses" : query.ca === "synthese" ? "synthese" : query.ca === "pilotage" || query.demo === "1" || !sales ? "pilotage" : "synthese",
      synthesisPart: query.onglet === "top10" || query.partie === "clients" ? "clients" : query.onglet === "portefeuille" || query.partie === "portefeuille" ? "portefeuille" : "executive",
      seasonMode: query.saison === "comparatif" ? "comparatif" : "empile",
      compareMode: query.comparer === "n1" ? "n1" : query.comparer === "budget" ? "budget" : "tous",
      topView: query.top === "pareto" ? "pareto" : "tableaux",
      paretoCat: query.pareto === "dons" ? "dons" : "credit",
      salesYears: sales ? [...new Set(sales.invoices.map((i) => Number(i.date.slice(0, 4))))].sort((x, y) => x - y) : [], compareYear, rulesBudget,
      contributors: sales ? buildContributors({ invoices: sales.invoices, rules: salesRules?.value ?? null, months: salesMonths, covered, categories: ["credit", "dons", "partenariats"], top: 10, offset }) : null,
      cutAfter,
      ledger: sales && s ? { filename: sales.filename, appliedAt: sales.appliedAt?.toISOString() ?? null, invoiceCount: sales.invoices.length, firstDate: s.firstDate, lastDate: s.lastDate, anomalies: s.anomalies, anomalyCount: s.anomalyCount,
        files: sales.files.map((f) => ({ filename: f.filename, invoiceCount: f.invoiceCount, firstDate: f.summary.firstDate, lastDate: f.summary.lastDate })) } : null,
      comparison: sales ? compareRevenue(sales.invoices, salesRules?.value ?? null, salesMonths, covered, offset) : null,
      report: sales ? buildRevenue(sales.invoices, salesRules?.value ?? null, salesMonths) : null,
      rules: salesRules ? { value: salesRules.value, updatedAt: salesRules.updatedAt.toISOString() } : null,
      columns, values,
      rates: sales ? commissionRates(sales.invoices, salesRules?.value ?? null, salesMonths) : null,
      runoff,
    };
  }
  return {
    revenue,
    revenueSettings: isRevenue && query.reglages === "1",
    slug, workspaceName: workspaceDisplayName(workspace), workspaceId: workspace.id,
    year, years, from, to, view, months: months.filter((m) => m >= from && m <= to), actuals, previous, selectedPlan, projection, selectedBudget, budgetMonths,
    plans, mappings: settings.mappings, revision: settings.revision, source,
    sourceNotice: "Écritures de la lecture appliquée dans Données ; la couverture d’un mois ne certifie pas sa clôture comptable. Les axes par service ne sont pas disponibles dans cette lecture.",
    rhOptions: scenarios.map(({ scenario: s }) => ({ id: s.id, name: s.name, firstMonth: s.firstMonth, lastMonth: s.lastMonth })),
    canEdit: hasAtLeast(workspace.role, "editor"), canAdmin: hasAtLeast(workspace.role, "admin"),
  };
}
