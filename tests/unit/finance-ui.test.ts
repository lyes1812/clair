import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { FinanceView } from "@/app/e/[slug]/studio-finance/FinanceView";
import { FinancePlanGrid } from "@/app/e/[slug]/studio-finance/FinancePlanGrid";
import type { FinanceMonth, FinancePlan, FinanceProjectionMonth } from "@/lib/finance/types";
import type { FinanceViewProps } from "@/lib/finance/view-types";

// Petits montants fictifs écrits à la main : aucune source client ni appel externe.
const cell = (cents: number) => ({ cents, reason: null });
const month = (key: string): FinanceMonth => ({ month: key, cells: { revenue: cell(100_000), "other-income": cell(5_000), personnel: cell(40_000), "other-expenses": cell(15_000) }, result: cell(50_000), lineCount: 4 });
const action = async () => undefined;
const plan: FinancePlan = {
  id: "00000000-0000-4000-8000-000000000001", name: "Budget fictif", kind: "budget", year: 2026, currency: "EUR", firstForecastMonth: null,
  cells: { "2026-01": { revenue: 12345, personnel: 0 }, "2026-02": { "other-expenses": -125 } }, personnelSource: "manual", rhScenarioId: null, updatedAt: "2026-01-01T00:00:00.000Z",
};
function props(patch: Partial<FinanceViewProps> = {}): FinanceViewProps {
  return {
    slug: "espace-fictif", workspaceName: "Espace fictif", year: 2026, years: [2025, 2026], from: "2026-01", to: "2026-02", view: "overview", months: ["2026-01", "2026-02"],
    actuals: { months: [month("2026-01"), month("2026-02"), month("2026-03")], accounts: [{ account: "641000", row: "personnel", months: { "2026-01": cell(40_000), "2026-02": cell(40_000), "2026-03": cell(40_000) }, total: cell(120_000), lineCount: 3 }] },
    previous: { months: [month("2025-01"), month("2025-02")], accounts: [] },
    selectedPlan: plan, projection: null, selectedBudget: plan, budgetMonths: null, plans: [plan], mappings: [], revision: 7,
    source: { domain: "accounting", mode: "files", chosen: "fec", reason: "Fichier fictif appliqué.", apiApplied: false, filesApplied: true, appliedAt: null, modeSetAt: null, modeSetBy: null },
    sourceNotice: "Lecture fictive de deux mois ; une lecture ne prouve pas la clôture comptable.", rhOptions: [{ id: "00000000-0000-4000-8000-000000000002", name: "Scénario fictif", firstMonth: "2026-01", lastMonth: "2026-12" }], canEdit: true, canAdmin: true,
    savePlan: action, duplicatePlan: action, saveMappings: action, saveSalesRules: action, revenue: null, ...patch,
  };
}
const html = (patch: Partial<FinanceViewProps> = {}) => renderToStaticMarkup(createElement(FinanceView, props(patch)));
const table = (value: string, testid: string) => value.match(new RegExp(`<table[^>]*data-testid="${testid}"[\\s\\S]*?</table>`))?.[0] ?? "";

describe("présentation Studio Finance — lectures fictives", () => {
  it("conserve année, période, plan et budget entre vues et dans les exports", () => {
    const value = html();
    expect(value).toContain('name="debut"');
    expect(value).toContain('value="2026-01" selected=""');
    expect(value).toContain('value="2026-02" selected=""');
    for (const view of ["overview", "pnl", "mapping", "plans", "variance"]) {
      expect(value).toContain(`vue=${view}&amp;annee=2026&amp;debut=2026-01&amp;fin=2026-02&amp;plan=${plan.id}&amp;budget=${plan.id}`);
    }
    for (const format of ["xlsx", "csv"]) expect(value).toContain(`/studio-finance/export?vue=overview&amp;annee=2026&amp;debut=2026-01&amp;fin=2026-02&amp;plan=${plan.id}&amp;budget=${plan.id}&amp;format=${format}`);
    expect(value).toContain("ne prouve pas la clôture comptable");
  });

  it("les cumuls de période ne prennent pas mars inclus dans le modèle annuel", () => {
    const value = html({ view: "pnl" });
    const accounts = table(value, "finance-accounts-table");
    expect(accounts).toContain('data-money-cents="80000"');
    expect(accounts).not.toContain('data-money-cents="120000"');
    expect(table(value, "finance-pnl-table")).toContain('data-money-cents="200000"');
    expect(table(value, "finance-previous-table")).toContain("Janvier 2025");
  });

  it("un mois n.d. bloque le cumul au lieu d’afficher un total partiel", () => {
    const input = props();
    input.actuals.months[1].cells.revenue = { cents: null, reason: "Débit manquant dans la lecture fictive." };
    const value = html({ actuals: input.actuals, view: "pnl" });
    expect(table(value, "finance-pnl-table")).toContain("Débit manquant dans la lecture fictive.");
    expect(table(value, "finance-pnl-table")).not.toContain('data-money-cents="200000"');
  });

  it("les écarts restent n.d. sans budget explicitement sélectionné", () => {
    const value = html({ view: "variance", selectedBudget: null });
    expect(value).toContain("sélectionne un budget de comparaison");
    expect(value).not.toContain('data-testid="finance-variance-table"');
  });

  it.each(["overview", "variance"] as const)("%s : sans plan, propose la saisie existante sans remplir de budget ni perdre la période", (view) => {
    const value = html({ view, selectedPlan: null, projection: null, selectedBudget: null, budgetMonths: null, plans: [], canEdit: false });
    const target = value.match(/<a href="([^"]+)">Ouvrir Budget et prévision<\/a>/)?.[1];
    expect(target).toBeDefined();
    const url = new URL(target!.replaceAll("&amp;", "&"), "https://clair.invalid");
    expect(url.pathname).toBe("/e/espace-fictif/studio-finance");
    expect([...url.searchParams]).toEqual([["vue", "plans"], ["annee", "2026"], ["debut", "2026-01"], ["fin", "2026-02"]]);
    expect(value).not.toContain('data-testid="finance-variance-table"');
    expect(value).not.toContain('data-testid="finance-plan-save"');
  });

  it("affiche l’écart réel moins budget au centime fourni, sans inverser les charges", () => {
    const first = { ...month("2026-01"), origin: "plan" as const, personnelOrigin: "manual" as const };
    first.cells = { ...first.cells, personnel: cell(35_000) };
    const second = { ...month("2026-02"), origin: "plan" as const, personnelOrigin: "manual" as const };
    second.cells = { ...second.cells, personnel: cell(35_000) };
    const value = html({ view: "variance", budgetMonths: [first, second] });
    expect(table(value, "finance-variance-table")).toContain('data-money-cents="10000"');
    expect(value).toContain("Écart = réel − budget");
  });

  it("les rôles lecteurs n’ont pas de formulaire de plan ni de correspondance", () => {
    const common = { canEdit: false, canAdmin: false };
    expect(html({ ...common, view: "plans" })).not.toContain('data-testid="finance-plan-save"');
    expect(html({ ...common, view: "plans" })).toContain("Lecture seule");
    expect(html({ ...common, view: "mapping" })).not.toContain('name="account"');
    expect(html({ ...common, view: "mapping" })).not.toContain('data-testid="finance-mapping-save"');
  });

  it("transmet les correspondances compte/ligne alignées et garde la révision", () => {
    const value = html({ view: "mapping" });
    expect(value).toContain('name="revision" value="7"');
    expect(value).toContain('name="account" value="641000"');
    expect(value).toMatch(/name="row"[\s\S]*value="personnel" selected=""/);
  });

  it("borne le formulaire de correspondances à 256 sans annoncer la suppression des autres", () => {
    const input = props();
    input.actuals.accounts = Array.from({ length: 257 }, (_, index) => ({ account: `641${String(index).padStart(3, "0")}`, row: "personnel", months: {}, total: cell(0), lineCount: 0 }));
    const value = html({ view: "mapping", actuals: input.actuals });
    expect(value.match(/name="account"/g)).toHaveLength(256);
    expect(value).toContain("autres correspondances sont conservées");
  });
});

describe("saisie financière fictive — euros et douze mois", () => {
  it("nouveau plan : 48 cellules, aucune valeur fabriquée et aucun scénario préchoisi", () => {
    const value = html({ view: "plans", selectedPlan: null });
    expect(value).toContain('name="id" value="new"');
    expect(value.match(/name="cell:2026-\d{2}:[a-z-]+"/g)).toHaveLength(48);
    expect(value).toContain('name="firstForecastMonth" value=""');
    expect(value).toContain('name="rhScenarioId" value=""');
    expect(value).toContain("Vide = non renseigné");
  });

  it("les centimes restent décimaux dans les saisies, y compris négatifs et zéro", () => {
    const value = html({ view: "plans" });
    expect(value).toMatch(/name="cell:2026-01:revenue"[^>]*value="123,45"/);
    expect(value).toMatch(/name="cell:2026-01:personnel"[^>]*value="0"/);
    expect(value).toMatch(/name="cell:2026-02:other-expenses"[^>]*value="-1,25"/);
    expect(value).toMatch(/name="cell:2026-12:revenue"[^>]*value=""/);
  });

  it("prévision RH : mois de bascule et choix explicite du scénario, saisies manuelles préservées", () => {
    const input = props();
    const forecast = { ...plan, kind: "forecast" as const, firstForecastMonth: "2026-10", personnelSource: "rh" as const, rhScenarioId: input.rhOptions[0].id };
    const value = renderToStaticMarkup(createElement(FinancePlanGrid, { plan: forecast, year: 2026, rhOptions: input.rhOptions }));
    expect(value).toMatch(/name="firstForecastMonth"[\s\S]*value="2026-10" selected=""/);
    expect(value).toMatch(/name="rhScenarioId"[\s\S]*value="00000000-0000-4000-8000-000000000002" selected=""/);
    expect(value).toContain("Choisir explicitement un scénario");
    const personnelCell = value.match(/<input[^>]*name="cell:2026-01:personnel"[^>]*>/)?.[0] ?? "";
    expect(personnelCell).toContain('readOnly=""');
    expect(personnelCell).toContain('value="0"');
    expect(value).toContain("saisies manuelles conservées, non utilisées");
  });
});

describe("Finance vers les hypothèses RH explicitement retenues", () => {
  const source = { id: "abcdefab-0000-4000-8000-000000000002", name: "Prévision RH fictive", firstMonth: "2026-01", lastMonth: "2026-12" };
  const rhPlan: FinancePlan = { ...plan, name: "Budget lié au RH", personnelSource: "rh", rhScenarioId: source.id };
  const projection: FinanceProjectionMonth[] = ["2026-01", "2026-02"].map((key) => ({ ...month(key), origin: "plan", personnelOrigin: "rh" }));
  const sourceNote = (value: string) => value.match(/<p[^>]*data-testid="finance-rh-source"[\s\S]*?<\/p>/)?.[0] ?? "";
  const links = (value: string) => [...value.matchAll(/<a[^>]*href="([^"]+)"[^>]*>/g)].map((match) => new URL(match[1].replaceAll("&amp;", "&"), "https://clair.invalid"));

  it.each(["overview", "pnl", "plans"] as const)("%s : ouvre le scénario choisi dans le même espace et expose sa période", (view) => {
    const value = html({ view, selectedPlan: rhPlan, projection, rhOptions: [source], canEdit: false });
    const note = sourceNote(value);
    const target = links(note)[0];
    expect(note).toContain("Budget lié au RH");
    expect(note).toContain("Prévision RH fictive");
    expect(note).toContain("Janvier 2026 à Décembre 2026");
    expect(note).toContain("Le réel comptable reste inchangé");
    expect(links(note)).toHaveLength(1);
    expect(target.pathname).toBe("/e/espace-fictif/studio-rh/hypotheses");
    expect([...target.searchParams]).toEqual([["scenario", source.id]]);
    // Ajouter l’accès à la source ne change ni le réel ni les résultats fournis.
    if (view === "pnl") {
      const baseline = html({ view, selectedPlan: plan, projection });
      expect(table(value, "finance-pnl-table")).toBe(table(baseline, "finance-pnl-table"));
      expect(table(value, "finance-projection-table").match(/data-money-cents="\d+"/g)).toEqual(table(baseline, "finance-projection-table").match(/data-money-cents="\d+"/g));
    }
  });

  it("reconnaît l’identifiant sélectionné sans changer de scénario lorsque sa casse diffère", () => {
    const value = html({ view: "pnl", selectedPlan: { ...rhPlan, rhScenarioId: source.id.toUpperCase() }, projection, rhOptions: [source] });
    expect(links(sourceNote(value))[0].searchParams.get("scenario")).toBe(source.id);
    expect(sourceNote(value)).not.toContain("indisponible");
  });

  it("un scénario indisponible reste n.d. et ne renvoie pas vers un autre scénario disponible", () => {
    const unavailable = projection.map((row) => ({ ...row, cells: { ...row.cells, personnel: { cents: null, reason: "Projection RH indisponible pour ce mois." } } }));
    const replacement = { ...source, id: "99999999-9999-4999-8999-999999999999", name: "Autre scénario fictif" };
    const value = html({ view: "pnl", selectedPlan: rhPlan, projection: unavailable, rhOptions: [replacement] });
    const note = sourceNote(value);
    expect(note).toContain("scénario RH sélectionné indisponible dans cet espace");
    expect(note).toContain("Aucune autre source RH n’est choisie à sa place");
    expect(links(note)[0].pathname).toBe("/e/espace-fictif/studio-rh/hypotheses");
    expect(links(note)[0].search).toBe("");
    expect(note).not.toContain(replacement.name);
    expect(table(value, "finance-projection-table")).toContain("Projection RH indisponible pour ce mois.");
  });

  it("une saisie manuelle ou l’absence de plan ne crée aucun accès présenté comme source RH", () => {
    const manual = projection.map((row) => ({ ...row, personnelOrigin: "manual" as const }));
    expect(sourceNote(html({ view: "pnl", selectedPlan: plan, projection: manual, rhOptions: [source] }))).toBe("");
    expect(sourceNote(html({ selectedPlan: null, projection: null, rhOptions: [source] }))).toBe("");
  });

  it("une période entièrement comptable ne fait pas passer son personnel pour une projection RH", () => {
    const actual: FinanceProjectionMonth[] = projection.map((row) => ({ ...row, origin: "actual", personnelOrigin: "accounting" }));
    actual.push({ ...month("2026-10"), origin: "plan", personnelOrigin: "rh" });
    const forecast = { ...rhPlan, kind: "forecast" as const, firstForecastMonth: "2026-10" };
    for (const view of ["overview", "pnl"] as const) expect(sourceNote(html({ view, selectedPlan: forecast, projection: actual, rhOptions: [source] }))).toBe("");
    // La lecture annuelle du plan contient en revanche octobre, réellement issu du RH.
    expect(sourceNote(html({ view: "plans", selectedPlan: forecast, projection: actual, rhOptions: [source], canEdit: false }))).toContain(source.name);
  });

  it("les écarts ouvrent la source du budget comparé, pas celle d’un autre plan affiché", () => {
    const other = { ...source, id: "99999999-9999-4999-8999-999999999999", name: "Autre prévision RH fictive" };
    const value = html({ view: "variance", selectedPlan: { ...rhPlan, id: "88888888-8888-4888-8888-888888888888", rhScenarioId: other.id }, selectedBudget: rhPlan, budgetMonths: projection, rhOptions: [other, source] });
    const note = sourceNote(value);
    expect(links(note)[0].searchParams.get("scenario")).toBe(source.id);
    expect(note).not.toContain(other.name);
    expect(note).toContain(rhPlan.name);
    expect(table(value, "finance-variance-table")).toContain('data-money-cents="0"');
  });
});

describe("Studio Finance › Chiffre d'affaires — factures fictives", () => {
  it("onglet présent ; sans fichier : n.d. avec le lien vers Données ; avec fichier : tableaux, écart comptable et correspondances", async () => {
    const { parseSalesFile } = await import("@/lib/sales/parser");
    const { buildRevenue } = await import("@/lib/sales/revenue");
    const { SALES_RULES, salesCsv } = await import("@/lib/sales/fixture");
    expect(html()).toContain("vue=revenue&amp;annee=2026");
    const empty = html({ view: "revenue", revenue: { ledger: null, report: null, rules: null, columns: [], values: {} } });
    expect(empty).toContain('data-testid="revenue-nd"');
    expect(empty).toContain("/e/espace-fictif/donnees/sales");
    const { invoices } = await parseSalesFile(new TextEncoder().encode(salesCsv()));
    const months = ["2026-01", "2026-02"];
    const revenue = { tab: "analyses" as const,
      ledger: { filename: "factures.csv", appliedAt: "2026-03-01T00:00:00.000Z", invoiceCount: 6, firstDate: "2026-01-15", lastDate: "2026-02-28", anomalies: [], anomalyCount: 1 },
      report: buildRevenue(invoices, SALES_RULES, months), rules: { value: SALES_RULES, updatedAt: "2026-03-01T00:00:00.000Z" },
      columns: ["type_de_facture", "type_de_collecte", "pays", "somme"], values: { pays: ["FR", "RE", "BE"] },
    };
    const value = html({ view: "revenue", revenue });
    const lines = table(value, "revenue-lines-table");
    expect(lines).toContain("Crédit frais de services");
    expect(lines).toContain("Sans ligne d&#x27;activité");
    expect(table(value, "revenue-geo-table")).toContain("Export");
    // CA facturé 825,00 en janvier, CA comptable fictif 1 000,00 : écart −175,00.
    expect(table(value, "revenue-accounting-table")).toContain('data-money-cents="-17500"');
    // Sans source comptable retenue, le rapprochement n'apparaît pas (pas de bloc entièrement n.d.).
    expect(html({ view: "revenue", revenue, source: { ...props({}).source, chosen: null } })).not.toContain('data-testid="revenue-accounting-table"');
    // Correspondances hors du tableau de bord : lien discret, formulaire sur la page des réglages.
    expect(value).not.toContain('data-testid="sales-rules-save"');
    expect(value).toContain('data-testid="revenue-settings-link"');
    const settings = html({ view: "revenue", revenue, revenueSettings: true });
    expect(settings).toContain('data-testid="sales-rules-save"');
    // Mise en page tableau de bord : barres de répartition, part du top 10, tableaux repliés mais présents.
    expect(value).toContain('data-testid="revenue-geo-share"');
    expect(value).toContain('data-testid="revenue-volume-share"');
    // Analyses sans doublon de la Synthèse : ni top 10 mélangé ni étiquettes KPI.
    expect(value).not.toContain('data-testid="revenue-customers-bars"');
    expect(value).not.toContain('data-testid="revenue-kpi-growth"');
    expect(value).toContain('class="revenue-detail"');
    // Listes de colonnes marquées pour garder la valeur enregistrée après l'envoi (React remet les formulaires à zéro).
    expect(settings).toMatch(/name="volumeColumn"[^>]*data-keep/);
    expect(settings).toMatch(/name="line-0-c0-col"[^>]*data-keep/);
    expect(html({ view: "revenue", revenue, canAdmin: false, revenueSettings: true })).toContain('data-testid="sales-rules-summary"');
    // Taux de commission et portefeuille : sections absentes sans paramétrage, présentes avec leurs données.
    expect(value).not.toContain('data-testid="revenue-rates"');
    const { commissionRates, portfolioRunoff } = await import("@/lib/sales/insights");
    const rates = commissionRates(invoices, SALES_RULES, months);
    const withRates = html({ view: "revenue", revenue: { ...revenue, rates, runoff: null } });
    expect(withRates).toContain('data-testid="revenue-rates-strip"');
    expect(withRates).toContain('data-testid="revenue-rates-chart"');
    expect(withRates).not.toContain('data-testid="revenue-runoff"');
    const ruled = { ...SALES_RULES, runoff: { line: "Crédit frais de gestion", projectColumn: "nom_du_client", scheduleColumn: "type_de_collecte", outstandingColumn: null } };
    expect(portfolioRunoff(invoices, ruled, months)?.projects.unreadable).toBe(1);
    const withRunoff = html({ view: "revenue", revenue: { ...revenue, rates, runoff: portfolioRunoff(invoices, ruled, months) } });
    expect(withRunoff).toContain('data-testid="revenue-runoff-chart"');
    expect(withRunoff).not.toContain('data-testid="revenue-outstanding-chart"');
    expect(html({ view: "revenue", revenue: { ...revenue, rates, runoff: portfolioRunoff(invoices, ruled, months) }, revenueSettings: true })).toContain('name="runoffLine"');
  });

  it("comparaison N / N-1 : écart au centime, mois non couvert n.d., colonnes équivalentes dans le formulaire", async () => {
    const { parseSalesFile } = await import("@/lib/sales/parser");
    const { buildRevenue, compareRevenue, coveredMonths } = await import("@/lib/sales/revenue");
    const { SALES_RULES, priorXlsx, salesCsv } = await import("@/lib/sales/fixture");
    const rules = { ...SALES_RULES, aliases: [{ from: "Encours de projet", to: "somme" }] };
    const cur = await parseSalesFile(new TextEncoder().encode(salesCsv()));
    const prev = await parseSalesFile(await priorXlsx());
    const invoices = [...cur.invoices, ...prev.invoices];
    const months = ["2026-01", "2026-02"];
    const files = [{ filename: "ventes-2025.xlsx", invoiceCount: 4, firstDate: "2025-01-10", lastDate: "2025-03-15" }, { filename: "factures.csv", invoiceCount: 6, firstDate: "2026-01-15", lastDate: "2026-02-28" }];
    const revenue = { tab: "analyses" as const,
      ledger: { filename: "ventes-2025.xlsx + factures.csv", appliedAt: "2026-03-01T00:00:00.000Z", invoiceCount: 10, firstDate: "2025-01-10", lastDate: "2026-02-28", anomalies: [], anomalyCount: 1, files },
      report: buildRevenue(invoices, rules, months), rules: { value: rules, updatedAt: "2026-03-01T00:00:00.000Z" },
      columns: ["type_de_facture", "type_de_collecte", "pays", "somme", "Encours de projet"], values: {},
      comparison: compareRevenue(invoices, rules, months, coveredMonths(files)),
    };
    const value = html({ view: "revenue", revenue });
    const compare = table(value, "revenue-compare-table");
    // Total : 925,00 contre 700,00, écart +225,00 (+32,1 %) ; 2025 complet n.d. (avril à décembre non couverts).
    expect(compare).toContain('data-money-cents="92500"');
    expect(compare).toContain('data-money-cents="70000"');
    expect(compare).toContain('data-money-cents="22500"');
    expect(compare).toContain("+32,1 %");
    expect(compare).toContain("n.d.");
    // Analyses : plus de jauge, d'étiquettes KPI, de courbe ni de pont (ils sont dans la Synthèse).
    for (const id of ["revenue-compare-chart", "revenue-kpi-growth", "revenue-kpi-budget", "revenue-gauge", "revenue-lines-donut", "revenue-compare-bridge", "revenue-compare-cumul"]) expect(value).not.toContain(`data-testid="${id}"`);
    // Source affichée : les factures clients du back-office, pas la source comptable ; plus de bandeau technique des fichiers.
    expect(value).toContain('data-testid="source-badge-sales"');
    expect(value).not.toContain('data-testid="revenue-source"');
    // Mises en service : janvier-février 2026 = 2 dossiers (F-001 prêt, F-003 don) contre 2 en 2025 (P-101, P-103).
    expect(value).toContain('data-testid="revenue-launches-chart"');
    expect(value).toMatch(/data-testid="revenue-launches-total"[\s\S]*?<dd>2<\/dd>/);
    // Synthèse (direction, lecteur), vue exécutive par défaut : 4 vignettes compactes, lignes N-1 et budget de la période,
    // saisonnalité et pont côte à côte, barre d'avancement à la place de la jauge ; aucun réglage.
    const synth = html({ view: "revenue", canAdmin: false, canEdit: false, revenue: { ...revenue, tab: "synthese" as const } });
    expect(synth).toContain('data-testid="revenue-synthesis"');
    expect(synth).toMatch(/data-testid="revenue-kpi-ht"[\s\S]*?<span class="syn-pill up">▲ \+32,1 % vs 2025<\/span>/);
    // Sans réglage d'activités dans l'espace fictif, pas de bloc de cartes d'activité vide.
    expect(synth).not.toContain('data-testid="synthesis-categories"');
    expect(synth).toContain('data-testid="synthesis-seasonality"');
    expect(synth).toContain('data-testid="synthesis-season-mode"');
    // Saisonnalité empilée : pas d'étiquette fixe au sommet des barres (le total reste dans l'infobulle).
    expect(synth).not.toContain("stack-total");
    expect(synth).toContain('data-testid="synthesis-bridge-chart"');
    expect(synth).toContain('data-testid="synthesis-budget-bar"');
    expect(synth).not.toContain('data-testid="synthesis-gauge"');
    // Marges : aucun coût dans les factures, donc n.d. avec la raison, jamais un taux inventé.
    // Taux de marge = commissions des lignes du volume / volume d'affaires : 960,00 € / 12 000,00 € = 8,0 %. Sans réglage d'activités, Crédit et Dons restent n.d.
    expect(synth).toMatch(/data-testid="synthesis-margin-global"><div class="syn-card-head"><dt>Taux de marge global<\/dt>[\s\S]*?<dd class="syn-value">8,0 %<\/dd>[\s\S]*?data-money-cents="96000"[\s\S]*?data-money-cents="1200000"/);
    expect(synth).toMatch(/data-testid="synthesis-margin-credit"><div class="syn-card-head"><dt>[\s\S]*?Marge activité Crédit<\/dt><\/div><dd class="syn-value nd">n\.d\.<\/dd><p class="syn-sub">aucune ligne de cette activité dans le volume · <b>CA Crédit : n\.d\.<\/b>/);
    expect(synth).toContain('aria-current="page" data-testid="synthesis-part-executive"');
    expect(synth).not.toContain('data-testid="synthesis-portfolio"');
    expect(synth).toContain('aria-current="page" data-testid="revenue-tab-synthese"');
    expect(synth).not.toContain('data-testid="revenue-settings-link"');
    expect(synth).toContain('data-testid="synthesis-periods"');
    // Saisonnalité comparée : barres N et N-1 côte à côte.
    const season = html({ view: "revenue", canAdmin: false, canEdit: false, revenue: { ...revenue, tab: "synthese" as const, seasonMode: "comparatif" as const } });
    expect(season).toMatch(/href="[^"]*saison=comparatif[^"]*" aria-current="page"/);
    // Partie « Portefeuille et taux » : mises en service, géographie.
    const folio = html({ view: "revenue", canAdmin: false, canEdit: false, revenue: { ...revenue, tab: "synthese" as const, synthesisPart: "portefeuille" as const } });
    expect(folio).toMatch(/data-testid="synthesis-launches-total">Total <b>2<\/b>/);
    expect(folio).not.toContain('data-testid="revenue-kpi-ht"');
    // Onglets dans l'adresse : onglet=top10 / onglet=portefeuille.
    expect(folio).toMatch(/href="[^"]*onglet=portefeuille[^"]*" aria-current="page" data-testid="synthesis-part-portefeuille"/);
    expect(folio).toMatch(/href="[^"]*onglet=top10[^"]*" data-testid="synthesis-part-clients"/);
    // Charte de l'espace : variables posées sur l'onglet, année en cours / précédente.
    const themed = html({ view: "revenue", revenue: { ...revenue, rules: { ...revenue.rules, value: { ...rules, colors: { series: ["#0000ff"], up: null, down: null, current: "#00aa00", previous: "#ff8800" } } } } });
    expect(themed).toContain('data-testid="revenue-theme-custom"');
    expect(themed).toContain("--year-current:#00aa00");
    expect(themed).toContain("--chart-1:#0000ff");
    // Période au-delà des factures : la vue s'arrête au dernier mois couvert, avec la mention.
    expect(html({ view: "revenue", revenue: { ...revenue, cutAfter: "2026-02" } })).not.toContain('data-testid="revenue-cut"');
    expect(html({ view: "revenue", revenue, revenueSettings: true })).toMatch(/name="alias-0-from"[^>]*data-keep/);
    expect(html({ view: "revenue", revenue, canAdmin: false, revenueSettings: true })).toContain("« Encours de projet » lue comme « somme »");
    // Sans lignes d'activité, le pont est n.d. avec sa raison.
    const noLines = html({ view: "revenue", revenue: { ...revenue, tab: "synthese" as const, comparison: { ...revenue.comparison!, lines: null } } });
    expect(noLines).toContain('data-testid="synthesis-bridge"');
    expect(noLines).not.toContain('data-testid="synthesis-bridge-chart"');
  });
});

describe("Studio Finance › Chiffre d'affaires — tableau de bord de pilotage (factures fictives)", () => {
  it("six cartes, quatre graphiques, n.d. explicites, démo signalée, réglages par ligne", async () => {
    const { parseSalesFile } = await import("@/lib/sales/parser");
    const { coveredMonths } = await import("@/lib/sales/revenue");
    const { DEMO_PILOT_RULES, SALES_RULES, salesCsv } = await import("@/lib/sales/fixture");
    const { buildPilot } = await import("@/lib/sales/pilot");
    const { invoices } = await parseSalesFile(new TextEncoder().encode(salesCsv()));
    const months = ["2026-01", "2026-02"];
    const pilot = buildPilot({ invoices, rules: DEMO_PILOT_RULES, months, covered: coveredMonths([{ firstDate: "2026-01-15", lastDate: "2026-02-28" }]), activity: "all", budget: null, runoff: null });
    const base = { ledger: null, report: null, rules: null, columns: [], values: {} };
    const value = html({ view: "revenue", revenue: { ...base, pilot, demo: true } });
    for (const id of ["pilot-ca", "pilot-budget", "pilot-released", "pilot-rate", "pilot-potential", "pilot-forecast", "pilot-chart-revenue", "pilot-chart-categories", "pilot-status", "pilot-heatmap", "pilot-demo", "revenue-subtabs", "finance-activity"]) expect(value).toContain(`data-testid="${id}"`);
    // CA 925,00 € ; débloqué 12 000,00 € ; taux 8,00 % dons et crédit ; catégories réconciliées.
    expect(value).toMatch(/data-testid="pilot-ca"[\s\S]*?data-money-cents="92500"/);
    expect(value).toMatch(/data-testid="pilot-released"[\s\S]*?data-money-cents="1200000"/);
    expect(table(value, "pilot-categories-table")).toContain("réconcilié");
    expect(value).toMatch(/data-testid="pilot-budget"[\s\S]*?Aucun budget : saisis le budget de CA par catégorie/);
    // Sans fichier et sans démo : n.d. avec le lien vers la démo.
    expect(html({ view: "revenue", revenue: base })).toContain('data-testid="pilot-demo-link"');
    // Réglages : catégorie et activité proposées d'après le libellé, tant que rien n'est enregistré.
    const settings = html({ view: "revenue", revenueSettings: true, revenue: { ...base, ledger: { filename: "f.csv", appliedAt: null, invoiceCount: 6, firstDate: null, lastDate: null, anomalies: [], anomalyCount: 0 }, rules: { value: SALES_RULES, updatedAt: "2026-01-01T00:00:00.000Z" }, columns: ["type_de_facture"] } });
    expect(settings).toContain('data-testid="sales-pilot-suggested"');
    expect(settings).toMatch(/name="line-3-category"[\s\S]*?value="divers" selected=""/);
    expect(settings).toContain('name="releasedAtInvoice"');
    // Charte de l'espace : les séries colorent les catégories dans l'ordre Dons, Crédit, Gestion, Partenariats, Divers.
    const colors = { series: ["#00b077", "#638dff", "#003f2c", "#b3e7d6", "#ff6c4a"], up: null, down: null, current: "#00b077", previous: "#ff9f1c" };
    const themed = html({ view: "revenue", revenue: { ...base, pilot, rules: { value: { ...SALES_RULES, colors }, updatedAt: "2026-01-01T00:00:00.000Z" } } });
    expect(themed).toMatch(/data-testid="pilot-board"[^>]*|style="[^"]*--cat-dons:#00b077[^"]*--cat-divers:#ff6c4a/);
    expect(themed).toContain("--cat-gestion:#003f2c");
    expect(themed).toContain("--year-previous:#ff9f1c");
  });
});
