import type { FinanceCell } from "@/lib/finance/types";
import type { SalesInvoice } from "./parser";
import { amountOf } from "./parser";
import { attr, buildRevenue, classify, compareRevenue, REVENUE_CATEGORIES, type Activity, type CompareRow, type PilotLine, type RevenueCategory, type RevenueRow, type SalesRules } from "./revenue";
import { commissionRates, type Runoff } from "./insights";

// Tableau de bord de pilotage du chiffre d'affaires (six cartes, quatre graphiques), calculé sur les factures en vigueur et les
// réglages de l'espace. Ce que les factures ne disent pas (budget absent, dossiers en attente, financeurs FCT) reste n.d. avec
// sa raison : rien n'est déduit ni réparti par défaut.
// - Activité (dons / crédit) et nature du revenu (Dons, Crédit, Gestion, Partenariats, Divers, Transactions) sont deux axes distincts, tous
//   deux saisis ligne par ligne dans les réglages. Une ligne sans catégorie est « Non ventilé » ; une ligne sans activité est
//   exclue d'un filtre d'activité et comptée à part.
// - Financement débloqué : seulement si l'espace déclare que les factures des lignes comptées dans le volume sont émises au
//   déblocage. Débloqué = volume de la facture ; net versé au porteur = volume − frais TTC de la même facture.
// - Taux effectif : somme des frais HT ÷ somme des volumes, sur les mêmes factures (pas une moyenne de taux).
// - Prévision : frais de gestion déjà échéancés (dernier frais facturé × échéances restantes, au rythme observé du projet).

export type ActivityFilter = "all" | Activity;
export const parseActivity = (v: string | undefined): ActivityFilter => (v === "dons" || v === "credit" ? v : "all");

const nd = (reason: string): FinanceCell => ({ cents: null, reason });
const val = (cents: number): FinanceCell => (Number.isSafeInteger(cents) ? { cents, reason: null } : nd("Somme hors des limites des centimes entiers sûrs."));
function sumCells(cells: FinanceCell[]): FinanceCell {
  const missing = cells.find((c) => c.cents === null);
  return missing ? nd(missing.reason ?? "Montant non renseigné.") : val(cells.reduce((t, c) => t + c.cents!, 0));
}
const monthOf = (d: string) => d.slice(0, 7);

export function pilotLine(rules: SalesRules | null, label: string): PilotLine | null {
  return rules?.pilot?.lines.find((l) => l.label === label) ?? null;
}

/** Factures retenues par le filtre d'activité ; les autres (ligne sans activité, facture sans ligne) sont comptées à part. */
export function filterByActivity(invoices: SalesInvoice[], rules: SalesRules | null, activity: ActivityFilter) {
  if (activity === "all") return { kept: invoices, left: [] as SalesInvoice[] };
  const kept: SalesInvoice[] = [];
  const left: SalesInvoice[] = [];
  for (const inv of invoices) {
    const line = rules ? classify(inv, rules) : null;
    const a = line ? pilotLine(rules, line)?.activity ?? null : null;
    if (a === activity) kept.push(inv);
    else if (a === null) left.push(inv);
  }
  return { kept, left };
}

export type RateResult = { bps: number | null; feesCents: number; volumeCents: number; invoices: number; excluded: number; lines: string[]; reason: string | null };
export type Released = {
  total: FinanceCell;
  net: FinanceCell;
  months: Record<string, FinanceCell>;
  byActivity: { activity: Activity; gross: FinanceCell; net: FinanceCell; count: number }[];
  count: number;
} | { reason: string };
export type CategoryRow = { id: RevenueCategory | "non-ventile"; label: string; months: Record<string, FinanceCell>; total: FinanceCell; count: number };
export type Forecast = { line: string; months: string[]; values: Record<string, number>; total: number; undatedCents: number; unknownCadence: number } | { reason: string };

export type PilotDashboard = {
  configured: boolean;
  activity: ActivityFilter;
  months: string[];
  /** Date de la dernière facture de la période (date d'arrêté). */
  asOf: string | null;
  /** Factures hors filtre faute d'activité rattachée (null : filtre « toutes »). */
  unattached: { count: number; cents: number } | null;
  ca: CompareRow & { previousYear: number; year: number };
  /** categories : catégories budgétées retenues (budget des Réglages du CA) ; absent : budget du Studio Finance (CA total). */
  budget: { total: FinanceCell; months: Record<string, FinanceCell>; gap: FinanceCell; gapShare: number | null; categories?: RevenueCategory[] } | { reason: string };
  released: Released;
  rates: Record<Activity, RateResult>;
  categories: CategoryRow[];
  /** Somme des catégories = CA HT total (au centime) ; null si un montant est n.d. */
  reconciled: boolean | null;
  forecast: Forecast;
};

export type PilotInput = {
  invoices: SalesInvoice[];
  rules: SalesRules | null;
  months: string[];
  covered: Set<string>;
  activity: ActivityFilter;
  /** Ligne Chiffre d'affaires du budget choisi, par mois (null : aucun budget choisi). */
  budget: Record<string, FinanceCell> | null;
  /** Portefeuille en remboursement calculé sur toutes les factures de la période (null : non paramétré). */
  runoff: Runoff | null;
  horizon?: number;
  /** Année de comparaison, en écart à l'année analysée (−1 par défaut). */
  offset?: number;
  /** false : le budget de CA des Réglages est ignoré (budget choisi dans les filtres, ou aucun). */
  rulesBudget?: boolean;
};

export function buildPilot(input: PilotInput): PilotDashboard | null {
  const { rules, months, covered, activity } = input;
  if (!months.length) return null;
  const inPeriod = input.invoices.filter((inv) => months.includes(monthOf(inv.date)));
  const { kept, left } = filterByActivity(input.invoices, rules, activity);
  const leftInPeriod = left.filter((inv) => months.includes(monthOf(inv.date)));
  const comparison = compareRevenue(kept, rules, months, covered, input.offset ?? -1)!;
  const asOf = inPeriod.reduce<string | null>((a, inv) => (a === null || inv.date > a ? inv.date : a), null);

  // Carte 2 : budget sur les mêmes mois ; le budget n'est saisi que pour le CA total.
  let budget: PilotDashboard["budget"];
  const year = months.length ? Number(months[0].slice(0, 4)) : null;
  const rb = input.rulesBudget !== false && rules?.budget && rules.budget.year === year ? rules.budget : null;
  if (rb) {
    // Budget par catégorie (Réglages du CA) : sous un filtre d'activité, seules les catégories dont les lignes relèvent de cette
    // activité sont retenues (Crédit = frais de services + frais de gestion, Dons = Dons).
    const ids = (Object.keys(rb.categories) as RevenueCategory[]).filter((c) => activity === "all" || (rules?.pilot?.lines ?? []).some((l) => l.category === c && l.activity === activity));
    if (!ids.length) budget = { reason: "Aucune catégorie budgétée pour cette activité." };
    else {
      const bm = Object.fromEntries(months.map((m) => [m, val(ids.reduce((t, c) => t + (rb.categories[c]![m] ?? 0), 0))]));
      const total = sumCells(months.map((m) => bm[m]));
      const actual = comparison.total.currentTotal;
      const gap = actual.cents === null || total.cents === null ? nd(actual.reason ?? "CA n.d.") : val(actual.cents - total.cents);
      budget = { total, months: bm, gap, gapShare: gap.cents !== null && total.cents ? gap.cents / total.cents : null, categories: ids };
    }
  } else if (!input.budget) budget = { reason: "Aucun budget : saisis le budget de CA par catégorie dans les Réglages du chiffre d'affaires, ou choisis un budget dans les filtres." };
  else if (activity !== "all") budget = { reason: "Le budget n'est pas ventilé par activité : l'écart se lit sur toutes les activités." };
  else {
    const bm = Object.fromEntries(months.map((m) => [m, input.budget![m] ?? nd("Mois absent du budget.")]));
    const total = sumCells(months.map((m) => bm[m]));
    const actual = comparison.total.currentTotal;
    const gap = actual.cents === null || total.cents === null ? nd(actual.cents === null ? actual.reason ?? "CA n.d." : total.reason ?? "Budget n.d.") : val(actual.cents - total.cents);
    budget = { total, months: bm, gap, gapShare: gap.cents !== null && total.cents ? gap.cents / total.cents : null };
  }

  // Carte 3 : financement débloqué.
  let released: Released;
  const pilot = rules?.pilot ?? null;
  if (!rules || !pilot) released = { reason: "Réglages du tableau de bord non enregistrés (activité de chaque ligne, moment de facturation)." };
  else if (!rules.volumeColumn) released = { reason: "Aucune colonne de volume d'affaires choisie dans les réglages." };
  else if (!pilot.releasedAtInvoice) released = { reason: "Les réglages ne disent pas que les factures de collecte sont émises au déblocage : le montant débloqué n'est pas lisible dans les factures." };
  else {
    const column = rules.volumeColumn;
    const eligible = rules.lines.filter((l) => l.volume && pilotLine(rules, l.label)?.activity && (activity === "all" || pilotLine(rules, l.label)!.activity === activity));
    if (!eligible.length) released = { reason: "Aucune ligne comptée dans le volume n'est rattachée à une activité dans les réglages." };
    else {
      type Acc = { gross: number; net: number; grossMissing: string | null; netMissing: string | null; count: number };
      const fresh = (): Acc => ({ gross: 0, net: 0, grossMissing: null, netMissing: null, count: 0 });
      const byMonth = new Map(months.map((m) => [m, fresh()]));
      const byAct = new Map<Activity, Acc>();
      const all = fresh();
      for (const inv of inPeriod) {
        const line = classify(inv, rules);
        const rule = eligible.find((l) => l.label === line);
        if (!rule) continue;
        const act = pilotLine(rules, rule.label)!.activity!;
        const raw = attr(inv, column, rules);
        const vol = raw === undefined || raw.trim() === "" ? null : amountOf(raw);
        const accs = [all, byMonth.get(monthOf(inv.date))!, byAct.get(act) ?? (byAct.set(act, fresh()), byAct.get(act)!)];
        for (const a of accs) {
          a.count++;
          if (vol === null) { a.grossMissing ??= `« ${column} » vide ou illisible (facture ${inv.number})`; a.netMissing ??= a.grossMissing; continue; }
          a.gross += vol;
          if (inv.ttcCents === null) a.netMissing ??= `TTC absent (facture ${inv.number})`;
          else a.net += vol - inv.ttcCents;
        }
      }
      const cell = (a: Acc, k: "gross" | "net") => { const miss = k === "gross" ? a.grossMissing : a.netMissing; return miss ? nd(miss) : val(a[k]); };
      released = {
        total: cell(all, "gross"), net: cell(all, "net"), count: all.count,
        months: Object.fromEntries(months.map((m) => [m, cell(byMonth.get(m)!, "gross")])),
        byActivity: (["dons", "credit"] as Activity[]).filter((a) => activity === "all" || a === activity).map((a) => { const x = byAct.get(a) ?? fresh(); return { activity: a, gross: cell(x, "gross"), net: cell(x, "net"), count: x.count }; }),
      };
    }
  }

  // Carte 4 : taux effectif par activité, sur les factures dont le volume est lisible et positif (mêmes factures au numérateur
  // et au dénominateur).
  const rateLines = commissionRates(input.invoices, rules, months) ?? [];
  const rateOf = (a: Activity): RateResult => {
    if (!pilot) return { bps: null, feesCents: 0, volumeCents: 0, invoices: 0, excluded: 0, lines: [], reason: "Réglages du tableau de bord non enregistrés." };
    const ls = rateLines.filter((l) => pilotLine(rules, l.label)?.activity === a);
    if (!rules?.volumeColumn) return { bps: null, feesCents: 0, volumeCents: 0, invoices: 0, excluded: 0, lines: [], reason: "Aucune colonne de volume d'affaires choisie." };
    if (!ls.length) return { bps: null, feesCents: 0, volumeCents: 0, invoices: 0, excluded: 0, lines: [], reason: "Aucune ligne comptée dans le volume n'est rattachée à cette activité." };
    const fees = ls.reduce((t, l) => t + l.feesCents, 0);
    const volume = ls.reduce((t, l) => t + l.volumeCents, 0);
    return { bps: volume > 0 ? Math.round((fees * 10_000) / volume) : null, feesCents: fees, volumeCents: volume, invoices: ls.reduce((t, l) => t + l.points.length, 0), excluded: ls.reduce((t, l) => t + l.excluded, 0), lines: ls.map((l) => l.label), reason: volume > 0 ? null : "Non calculable : volume éligible nul sur la période." };
  };

  // Graphique 4 : CA par catégorie de revenu, réconcilié avec le CA total.
  const rep = buildRevenue(kept, rules, months);
  const rowsOf = (pick: (r: RevenueRow, label: string | null) => boolean): RevenueRow[] => [
    ...(rep.lines ?? []).filter((r) => pick(r, r.label)),
    ...(rep.unclassified && pick(rep.unclassified, null) ? [rep.unclassified] : []),
  ];
  const catOf = (label: string | null) => (label ? pilotLine(rules, label)?.category ?? null : null);
  const merge = (id: CategoryRow["id"], label: string, rows: RevenueRow[]): CategoryRow => ({
    id, label,
    months: Object.fromEntries(months.map((m) => [m, sumCells(rows.map((r) => r.months[m]))])),
    total: sumCells(rows.map((r) => r.total)),
    count: rows.reduce((t, r) => t + r.count, 0),
  });
  const categories: CategoryRow[] = rep.lines
    ? [...REVENUE_CATEGORIES.filter((c) => rules?.pilot?.lines.some((l) => l.category === c.id)).map((c) => merge(c.id, c.label, rowsOf((r, l) => l !== null && catOf(l) === c.id))), merge("non-ventile", "Non ventilé", rowsOf((r, l) => l === null || catOf(l) === null))]
    : [{ id: "non-ventile", label: "Non ventilé", months: rep.ht.months, total: rep.ht.total, count: rep.ht.count }];
  const catTotal = sumCells(categories.map((c) => c.total));
  const reconciled = catTotal.cents === null || rep.ht.total.cents === null ? null : catTotal.cents === rep.ht.total.cents;

  // Carte 6 : prévision sur dossiers identifiés (frais de gestion échéancés).
  let forecast: Forecast;
  const o = input.runoff;
  const runoffActivity = o ? pilotLine(rules, o.line)?.activity ?? null : null;
  if (!o) forecast = { reason: "Portefeuille en remboursement non paramétré : aucun revenu contractuel daté." };
  else if (activity !== "all" && runoffActivity !== activity) forecast = { reason: activity === "dons" ? "Aucun revenu contractuel daté pour les dons : les collectes en attente demandent l'export des dossiers." : `« ${o.line} » n'est pas rattachée à l'activité crédit dans les réglages.` };
  else {
    const fm = o.horizon.slice(0, input.horizon ?? 3);
    forecast = { line: o.line, months: fm, values: Object.fromEntries(fm.map((m) => [m, o.projected[m] ?? 0])), total: fm.reduce((t, m) => t + (o.projected[m] ?? 0), 0), undatedCents: o.undatedCents, unknownCadence: o.projects.unknownCadence };
  }

  return {
    configured: Boolean(pilot),
    activity, months, asOf,
    unattached: activity === "all" ? null : { count: leftInPeriod.length, cents: leftInPeriod.reduce((t, inv) => t + inv.htCents, 0) },
    ca: { ...comparison.total, year: comparison.year, previousYear: comparison.previousYear },
    budget, released,
    rates: { dons: rateOf("dons"), credit: rateOf("credit") },
    categories, reconciled, forecast,
  };
}
