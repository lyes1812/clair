// Top contributeurs : clients qui apportent le plus de CA HT, par catégorie de revenu, N contre N-1 aux mêmes mois.
import { amountOf } from "./parser";
import { attr, classify, REVENUE_CATEGORIES, type RevenueCategory, type SalesRules } from "./revenue";
import type { SalesInvoice } from "./parser";

export type Contributor = {
  customer: string;
  currentCents: number;
  previousCents: number;
  /** Rang N et N-1 (1 = premier) ; null : aucun CA sur l'année. */
  currentRank: number | null;
  previousRank: number | null;
  /** Part du CA de la catégorie sur N ; null si le total N n'est pas positif. */
  share: number | null;
  /** Volume N (colonne de volume des Réglages) ; null : colonne non choisie ou une valeur illisible. */
  currentVolumeCents: number | null;
};
export type ContributorRanking = {
  category: RevenueCategory;
  /** Lignes d'activité regroupées dans la catégorie. */
  lines: string[];
  rows: Contributor[];
  currentTotal: number;
  previousTotal: number;
  /** Clients distincts sur N et N-1. */
  currentCount: number;
  previousCount: number;
};
/** null : mois N ou N-1 non couverts par un fichier de factures (comparaison impossible). */
export type Contributors = { year: number; previousYear: number; rankings: ContributorRanking[] } | { year: number; previousYear: number; rankings: null; reason: string };

/** Clé de rapprochement d'un client : sans casse, sans accents, espaces réduits. */
export const customerKey = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLocaleLowerCase("fr");

const shiftYear = (m: string, d: number) => `${Number(m.slice(0, 4)) + d}${m.slice(4)}`;

function ranks(totals: Map<string, number>) {
  const sorted = [...totals.entries()].filter(([, c]) => c !== 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "fr"));
  return new Map(sorted.map(([customer], i) => [customer, i + 1]));
}

export function buildContributors(input: { invoices: SalesInvoice[]; rules: SalesRules | null; months: string[]; covered: Set<string>; categories: RevenueCategory[]; top: number; offset?: number }): Contributors | null {
  const { invoices, rules, months, covered, categories, top } = input;
  const offset = input.offset ?? -1;
  if (!months.length || !rules?.pilot) return null;
  const year = Number(months[0].slice(0, 4));
  const previous = months.map((m) => shiftYear(m, offset));
  const missing = [...months, ...previous].filter((m) => !covered.has(m));
  if (missing.length) return { year, previousYear: year + offset, rankings: null, reason: `Aucun fichier de factures en vigueur ne couvre ${missing.map((m) => `${m.slice(5, 7)}/${m.slice(0, 4)}`).join(", ")}.` };
  const cur = new Set(months);
  const prev = new Set(previous);
  const rankings = categories.filter((c) => REVENUE_CATEGORIES.some((x) => x.id === c)).map((category): ContributorRanking => {
    const lines = rules.pilot!.lines.filter((l) => l.category === category).map((l) => l.label);
    const n = new Map<string, number>();
    const p = new Map<string, number>();
    const vol = new Map<string, number | null>();
    // Un même client écrit avec une autre casse, des accents ou des espaces différents d'une année à l'autre reste un seul client ;
    // le nom affiché est celui de l'année analysée (sinon de l'année de comparaison).
    const shown = new Map<string, string>();
    for (const inv of invoices) {
      const m = inv.date.slice(0, 7);
      const target = cur.has(m) ? n : prev.has(m) ? p : null;
      if (!target) continue;
      const label = classify(inv, rules);
      if (!label || !lines.includes(label)) continue;
      const key = customerKey(inv.customer);
      if (target === n || !shown.has(key)) shown.set(key, inv.customer);
      target.set(key, (target.get(key) ?? 0) + inv.htCents);
      if (target === n && rules.volumeColumn) {
        const v = amountOf(attr(inv, rules.volumeColumn, rules) ?? "");
        const before = vol.has(key) ? vol.get(key)! : 0;
        vol.set(key, before === null || v === null ? null : before + v);
      }
    }
    const rn = ranks(n);
    const rp = ranks(p);
    const currentTotal = [...n.values()].reduce((a, b) => a + b, 0);
    const previousTotal = [...p.values()].reduce((a, b) => a + b, 0);
    const rows = [...rn.keys()].slice(0, top).map((customer): Contributor => ({
      customer: shown.get(customer) ?? customer, currentCents: n.get(customer) ?? 0, previousCents: p.get(customer) ?? 0,
      currentRank: rn.get(customer) ?? null, previousRank: rp.get(customer) ?? null,
      share: currentTotal > 0 ? (n.get(customer) ?? 0) / currentTotal : null,
      currentVolumeCents: rules.volumeColumn && vol.has(customer) ? vol.get(customer)! : null,
    }));
    return { category, lines, rows, currentTotal, previousTotal, currentCount: rn.size, previousCount: rp.size };
  });
  return { year, previousYear: year + offset, rankings };
}
