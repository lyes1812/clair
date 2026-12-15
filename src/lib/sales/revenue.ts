import type { FinanceCell } from "@/lib/finance/types";
import { normalizeLabel } from "@/lib/bank/model";
import { amountOf, type SalesInvoice } from "./parser";

// Chiffre d'affaires facturé, calculé à partir des factures clients en vigueur et des règles de l'espace.
// Aucune règle par défaut : sans règle, la ventilation est n.d. ; une facture qu'aucune règle ne classe reste « sans ligne
// d'activité », jamais rangée ailleurs. Tous les montants sont en centimes entiers ; une somme hors des entiers sûrs est n.d.

export const SALES_RULES_KEY = "finance.sales.rules";
export const MAX_RULE_LINES = 20;
export const MAX_CONDITIONS = 3;

export type SalesCondition = { column: string; value: string };
export type SalesLineRule = { label: string; when: SalesCondition[]; volume: boolean };
export type SalesRules = {
  version: 1;
  /** Lignes d'activité, dans l'ordre d'application : la première dont toutes les conditions sont vraies classe la facture. */
  lines: SalesLineRule[];
  /** Colonne du fichier qui porte le volume d'affaires de la facture (null : volume non suivi). */
  volumeColumn: string | null;
  /** Colonne du fichier qui porte le pays, et valeurs comptées en France (les autres sont l'export). */
  geoColumn: string | null;
  domestic: string[];
  /** Portefeuille en remboursement (frais de gestion par échéance) : ligne d'activité et colonnes lues. null : non suivi. */
  runoff: RunoffRules | null;
  /** Intitulés équivalents d'un fichier à l'autre : la colonne `from` d'un fichier est lue comme la colonne `to`. */
  aliases?: ColumnAlias[];
  /** Clients équivalents (même client sous deux noms, par exemple « AMARENCO FRANCE » et « AMARENCO ») : `from` est compté comme `to`.
   *  La casse, les accents et les espaces sont déjà ignorés. Absent : aucune équivalence. */
  customerAliases?: CustomerAlias[];
  /** Couleurs des graphiques de l'onglet Chiffre d'affaires (charte de l'espace). Absent : charte bleue de Clair. */
  colors?: ChartColors;
  /** Tableau de bord de pilotage : catégorie de revenu et activité de chaque ligne, et moment de facturation des collectes.
   *  Absent : non paramétré (tout le CA est « Non ventilé », aucune activité rattachée, déblocages n.d.). */
  pilot?: PilotRules;
  /** Budget de CA mensuel par catégorie de revenu (tableau de bord), en centimes ; absent : budget du Studio Finance. */
  budget?: RevenueBudget;
};
/** Catégories de revenu du tableau de bord ; une ligne sans catégorie reste « Non ventilé ». */
export const REVENUE_CATEGORIES = [
  { id: "dons", label: "Dons" },
  { id: "credit", label: "Crédit" },
  { id: "gestion", label: "Gestion" },
  { id: "partenariats", label: "Partenariats" },
  { id: "divers", label: "Divers" },
  { id: "transactions", label: "Transactions" },
] as const;
export type RevenueCategory = typeof REVENUE_CATEGORIES[number]["id"];
/** Activité sous-jacente (filtre du tableau de bord), distincte de la nature du revenu. */
export const ACTIVITIES = [{ id: "dons", label: "Dons" }, { id: "credit", label: "Crédit" }] as const;
export type Activity = typeof ACTIVITIES[number]["id"];
export type PilotLine = { label: string; category: RevenueCategory | null; activity: Activity | null };
export type PilotRules = {
  lines: PilotLine[];
  /** Les factures des lignes comptées dans le volume sont émises au déblocage des fonds : leur volume = financement débloqué. */
  releasedAtInvoice: boolean;
};
const isCategory = (v: unknown): v is RevenueCategory => REVENUE_CATEGORIES.some((c) => c.id === v);
const isActivity = (v: unknown): v is Activity => ACTIVITIES.some((a) => a.id === v);
/** Proposition affichée dans le formulaire tant que rien n'est enregistré (jamais appliquée sans enregistrement). */
export function suggestPilotLine(label: string): PilotLine {
  const k = normalizeLabel(label).toLowerCase();
  if (/\bdons?\b|donation/.test(k)) return { label, category: "dons", activity: "dons" };
  if (/gestion|debit ?term|echeance/.test(k)) return { label, category: "gestion", activity: "credit" };
  if (/credit|pret|lending/.test(k)) return { label, category: "credit", activity: "credit" };
  if (/sponsor|partenaria|mecenat/.test(k)) return { label, category: "partenariats", activity: null };
  if (/transaction|contribution/.test(k)) return { label, category: "transactions", activity: null };
  if (/penalit|divers/.test(k)) return { label, category: "divers", activity: null };
  return { label, category: null, activity: null };
}
/** Budget de CA : 12 montants mensuels par catégorie budgétée, pour une année. Une catégorie absente n'est pas budgétée. */
export type RevenueBudget = { year: number; categories: Partial<Record<RevenueCategory, Record<string, number>>> };
const BUDGET_MAX_CENTS = 1_000_000_000_00;
/** Douze montants séparés par « ; », une tabulation ou un retour à la ligne (copie d'une ligne Excel) ; virgule ou point décimal,
 *  espaces de milliers admis. unit = 1000 pour des k€. Renvoie les centimes, ou un message d'erreur. */
export function parseBudgetRow(raw: string, unit: 1 | 1000): number[] | string {
  const parts = raw.split(/[;\t\n]+/).map((x) => x.replace(/[\s\u00a0\u202f€]/g, "")).filter(Boolean);
  if (parts.length !== 12) return `${parts.length} montant(s) lu(s), 12 attendus (un par mois).`;
  const out: number[] = [];
  for (const p of parts) {
    const t = p.includes(",") ? p.replace(/\./g, "").replace(",", ".") : p;
    if (!/^-?\d+(\.\d+)?$/.test(t)) return `« ${p.slice(0, 20)} » n'est pas un montant.`;
    const cents = Math.round(Number(t) * unit * 100);
    if (!Number.isSafeInteger(cents) || Math.abs(cents) > BUDGET_MAX_CENTS) return `« ${p.slice(0, 20)} » est hors limites.`;
    out.push(cents);
  }
  return out;
}

/** Séries dans l'ordre (#RRGGBB), puis couleurs de hausse et de baisse ; null = couleur de Clair gardée. */
export type ChartColors = { series: string[]; up: string | null; down: string | null; current?: string | null; previous?: string | null };
export const MAX_SERIES_COLORS = 6;
const HEX = /^#[0-9a-f]{6}$/;
/** « #RRGGBB » ou « RRGGBB », casse indifférente → « #rrggbb » ; toute autre forme → null. */
export function hexColor(v: string): string | null {
  const h = v.trim().toLowerCase().replace(/^(?!#)/, "#");
  return HEX.test(h) ? h : null;
}
export type ColumnAlias = { from: string; to: string };
export const MAX_ALIASES = 6;
export const MAX_CUSTOMER_ALIASES = 60;
export type CustomerAlias = { from: string; to: string };
export type RunoffRules = {
  /** Libellé de la ligne d'activité facturée à chaque échéance. */
  line: string;
  /** Colonne identifiant le projet (ou le contrat) remboursé. */
  projectColumn: string;
  /** Colonne de l'échéance, sous la forme « rang / nombre total » (ex. 39/60). */
  scheduleColumn: string;
  /** Colonne du capital restant dû (null : encours non suivi). */
  outstandingColumn: string | null;
};

const text = (v: unknown, max = 120) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Validation stricte des règles enregistrées : toute forme inattendue est refusée (null), rien n'est complété. */
export function parseSalesRules(value: unknown): SalesRules | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.version !== 1 || !Array.isArray(v.lines) || !Array.isArray(v.domestic)) return null;
  if (v.lines.length > MAX_RULE_LINES) return null;
  const lines: SalesLineRule[] = [];
  for (const raw of v.lines) {
    if (!raw || typeof raw !== "object") return null;
    const l = raw as Record<string, unknown>;
    const label = text(l.label, 80);
    if (!label || !Array.isArray(l.when) || l.when.length === 0 || l.when.length > MAX_CONDITIONS || typeof l.volume !== "boolean") return null;
    const when: SalesCondition[] = [];
    for (const c of l.when) {
      if (!c || typeof c !== "object") return null;
      const column = text((c as Record<string, unknown>).column, 200);
      const val = (c as Record<string, unknown>).value;
      if (!column || typeof val !== "string") return null;
      when.push({ column, value: val.trim().slice(0, 200) });
    }
    lines.push({ label, when, volume: l.volume });
  }
  if (new Set(lines.map((l) => l.label)).size !== lines.length) return null;
  const col = (x: unknown) => (x === null ? null : text(x, 200) || null);
  if (v.volumeColumn !== null && typeof v.volumeColumn !== "string") return null;
  if (v.geoColumn !== null && typeof v.geoColumn !== "string") return null;
  const domestic = v.domestic.map((d) => text(d, 40)).filter(Boolean);
  // Champ ajouté après coup : absent des règles enregistrées avant lui = non suivi ; présent, il doit être complet.
  let runoff: RunoffRules | null = null;
  if (v.runoff !== undefined && v.runoff !== null) {
    if (typeof v.runoff !== "object") return null;
    const r = v.runoff as Record<string, unknown>;
    const line = text(r.line, 80);
    const projectColumn = text(r.projectColumn, 200);
    const scheduleColumn = text(r.scheduleColumn, 200);
    if (!line || !projectColumn || !scheduleColumn || !lines.some((l) => l.label === line)) return null;
    if (r.outstandingColumn !== null && typeof r.outstandingColumn !== "string") return null;
    runoff = { line, projectColumn, scheduleColumn, outstandingColumn: col(r.outstandingColumn) };
  }
  // Champ ajouté après coup, comme le portefeuille : absent = aucun intitulé équivalent.
  const aliases: ColumnAlias[] = [];
  if (v.aliases !== undefined) {
    if (!Array.isArray(v.aliases) || v.aliases.length > MAX_ALIASES) return null;
    for (const a of v.aliases) {
      if (!a || typeof a !== "object") return null;
      const from = text((a as Record<string, unknown>).from, 200);
      const to = text((a as Record<string, unknown>).to, 200);
      if (!from || !to || sameColumn(from, to)) return null;
      aliases.push({ from, to });
    }
  }
  const customerAliases: CustomerAlias[] = [];
  if (v.customerAliases !== undefined) {
    if (!Array.isArray(v.customerAliases) || v.customerAliases.length > MAX_CUSTOMER_ALIASES) return null;
    for (const a of v.customerAliases) {
      if (!a || typeof a !== "object") return null;
      const from = text((a as Record<string, unknown>).from, 200);
      const to = text((a as Record<string, unknown>).to, 200);
      if (!from || !to || customerKey(from) === customerKey(to)) return null;
      customerAliases.push({ from, to });
    }
  }
  // Champ ajouté après coup : absent = charte de Clair ; présent, chaque couleur doit être un #RRGGBB.
  let colors: ChartColors | null = null;
  if (v.colors !== undefined) {
    const c = v.colors as Record<string, unknown> | null;
    if (!c || typeof c !== "object" || !Array.isArray(c.series) || c.series.length > MAX_SERIES_COLORS) return null;
    const one = (x: unknown) => (typeof x === "string" && HEX.test(x) ? x : undefined);
    const series = c.series.map(one);
    if (series.some((x) => x === undefined)) return null;
    const up = c.up === null ? null : one(c.up);
    const down = c.down === null ? null : one(c.down);
    const current = c.current === undefined || c.current === null ? null : one(c.current);
    const previous = c.previous === undefined || c.previous === null ? null : one(c.previous);
    if (up === undefined || down === undefined || current === undefined || previous === undefined) return null;
    colors = { series: series as string[], up, down, ...(current ? { current } : {}), ...(previous ? { previous } : {}) };
  }
  // Champ ajouté après coup : absent = tableau de bord non paramétré ; présent, chaque ligne doit exister dans les règles.
  let pilot: PilotRules | null = null;
  if (v.pilot !== undefined) {
    const pr = v.pilot as Record<string, unknown> | null;
    if (!pr || typeof pr !== "object" || !Array.isArray(pr.lines) || typeof pr.releasedAtInvoice !== "boolean") return null;
    const pl: PilotLine[] = [];
    for (const raw of pr.lines) {
      if (!raw || typeof raw !== "object") return null;
      const x = raw as Record<string, unknown>;
      const label = text(x.label, 80);
      if (!lines.some((l) => l.label === label) || pl.some((y) => y.label === label)) return null;
      if (x.category !== null && !isCategory(x.category)) return null;
      if (x.activity !== null && !isActivity(x.activity)) return null;
      pl.push({ label, category: x.category as RevenueCategory | null, activity: x.activity as Activity | null });
    }
    pilot = { lines: pl, releasedAtInvoice: pr.releasedAtInvoice };
  }
  // Champ ajouté après coup : absent = budget du Studio Finance ; présent, douze mois en centimes entiers par catégorie budgétée.
  let budget: RevenueBudget | null = null;
  if (v.budget !== undefined) {
    const b = v.budget as Record<string, unknown> | null;
    if (!b || typeof b !== "object" || typeof b.year !== "number" || !Number.isInteger(b.year) || b.year < 2000 || b.year > 2100 || !b.categories || typeof b.categories !== "object") return null;
    const cats: RevenueBudget["categories"] = {};
    for (const [k, m] of Object.entries(b.categories as Record<string, unknown>)) {
      if (!isCategory(k) || !m || typeof m !== "object") return null;
      const entries = Object.entries(m as Record<string, unknown>);
      if (entries.length !== 12 || entries.some(([month, c]) => !month.startsWith(`${b.year}-`) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || typeof c !== "number" || !Number.isSafeInteger(c))) return null;
      cats[k as RevenueCategory] = Object.fromEntries(entries) as Record<string, number>;
    }
    budget = { year: b.year, categories: cats };
  }
  return { version: 1, lines, volumeColumn: col(v.volumeColumn), geoColumn: col(v.geoColumn), domestic, runoff, ...(aliases.length ? { aliases } : {}), ...(customerAliases.length ? { customerAliases } : {}), ...(colors ? { colors } : {}), ...(pilot ? { pilot } : {}), ...(budget ? { budget } : {}) };
}

// Les intitulés de colonnes et les valeurs se comparent sans tenir compte des majuscules, des accents ni de la ponctuation
// (« Echeance » = « échéance », « fr » = « FR ») : deux exports du même logiciel à des dates différentes varient sur ces points.
const columnKey = (c: string) => normalizeLabel(c);
export const sameColumn = (a: string, b: string) => columnKey(a) === columnKey(b);
export const valueKey = (v: string) => v.trim().normalize("NFC").toLocaleUpperCase("fr");

const attributeIndex = new WeakMap<SalesInvoice, Map<string, string>>();
/**
 * Valeur de la colonne `column` sur une facture : colonne du même intitulé (casse et accents ignorés), sinon colonne déclarée
 * équivalente dans les règles. undefined : la facture vient d'un fichier sans cette colonne.
 */
export function attr(inv: SalesInvoice, column: string, rules?: Pick<SalesRules, "aliases"> | null): string | undefined {
  let index = attributeIndex.get(inv);
  if (!index) {
    index = new Map();
    for (const [k, v] of Object.entries(inv.attributes)) if (!index.has(columnKey(k))) index.set(columnKey(k), v);
    attributeIndex.set(inv, index);
  }
  const direct = index.get(columnKey(column));
  if (direct !== undefined) return direct;
  for (const a of rules?.aliases ?? []) {
    if (!sameColumn(a.to, column)) continue;
    const v = index.get(columnKey(a.from));
    if (v !== undefined) return v;
  }
  return undefined;
}

export function classify(invoice: SalesInvoice, rules: SalesRules): string | null {
  for (const line of rules.lines) {
    if (line.when.every((c) => valueKey(attr(invoice, c.column, rules) ?? "") === valueKey(c.value))) return line.label;
  }
  return null;
}

const nd = (reason: string): FinanceCell => ({ cents: null, reason });
const value = (cents: number): FinanceCell => (Number.isSafeInteger(cents) ? { cents, reason: null } : nd("Somme hors des limites des centimes entiers sûrs."));

/** Somme de montants ; un seul montant inconnu rend la somme n.d. (avec la raison, et le nombre de factures concernées). */
class Acc {
  cents = 0;
  missing = 0;
  missingReason = "";
  add(cents: number | null, reason = "") { if (cents === null) { this.missing++; this.missingReason ||= reason; } else this.cents += cents; }
  cell(): FinanceCell { return this.missing ? nd(`${this.missingReason} (${this.missing} facture(s))`) : value(this.cents); }
}

export type RevenueRow = { key: string; label: string; months: Record<string, FinanceCell>; total: FinanceCell; count: number };
export type RevenueReport = {
  months: string[];
  invoiceCount: number;
  ht: RevenueRow;
  vat: RevenueRow;
  ttc: RevenueRow;
  /** null : aucune règle de ligne d'activité enregistrée. */
  lines: RevenueRow[] | null;
  unclassified: RevenueRow | null;
  /** Volume d'affaires (lignes marquées « volume ») et montants de la même colonne hors volume (les autres lignes). */
  volume: { column: string; rows: RevenueRow[]; total: RevenueRow; outside: RevenueRow[] } | null;
  geo: { column: string; domestic: RevenueRow; export: RevenueRow; unknown: RevenueRow; exportByValue: { value: string; total: FinanceCell; count: number }[] } | null;
  customers: { customer: string; total: FinanceCell; count: number; share: number | null }[];
  /** Clients distincts facturés sur la période, et par mois (pour le CA moyen par client). */
  customerCount: number;
  customersByMonth: Record<string, number>;
  /** Dossiers mis en service : factures des lignes d'activité comptées dans le volume (une facture = un dossier mis en ligne).
   *  null : aucune ligne d'activité marquée « dans le volume ». */
  launches: Launches | null;
};
export type Launches = { lines: { label: string; total: number }[]; total: number; byMonth: Record<string, number> };

function rowOf(key: string, label: string, months: string[], pick: (inv: SalesInvoice) => boolean, invoices: SalesInvoice[], amount: (inv: SalesInvoice) => [number | null, string]): RevenueRow {
  const acc = new Map(months.map((m) => [m, new Acc()]));
  const all = new Acc();
  let count = 0;
  for (const inv of invoices) {
    if (!pick(inv)) continue;
    const a = acc.get(inv.date.slice(0, 7));
    if (!a) continue;
    const [cents, reason] = amount(inv);
    a.add(cents, reason);
    all.add(cents, reason);
    count++;
  }
  const cells = Object.fromEntries(months.map((m) => [m, acc.get(m)!.cell()]));
  return { key, label, months: cells, total: all.cell(), count };
}

const ht = (inv: SalesInvoice): [number, string] => [inv.htCents, ""];

export function buildRevenue(invoices: SalesInvoice[], rules: SalesRules | null, months: string[]): RevenueReport {
  const inPeriod = invoices.filter((inv) => months.includes(inv.date.slice(0, 7)));
  const all = () => true;
  const report: RevenueReport = {
    months,
    invoiceCount: inPeriod.length,
    ht: rowOf("ht", "Chiffre d'affaires HT", months, all, inPeriod, ht),
    vat: rowOf("vat", "TVA facturée", months, all, inPeriod, (inv) => [inv.vatCents, "TVA absente du fichier"]),
    ttc: rowOf("ttc", "Total TTC", months, all, inPeriod, (inv) => [inv.ttcCents, "TTC absent du fichier"]),
    lines: null,
    unclassified: null,
    volume: null,
    geo: null,
    customers: [],
    customerCount: new Set(inPeriod.map((inv) => inv.customer)).size,
    customersByMonth: Object.fromEntries(months.map((m) => [m, new Set(inPeriod.filter((inv) => inv.date.startsWith(m)).map((inv) => inv.customer)).size])),
    launches: null,
  };
  if (rules && rules.lines.length) {
    const labelOf = new Map(inPeriod.map((inv) => [inv, classify(inv, rules)]));
    report.lines = rules.lines.map((l, i) => rowOf(`line-${i}`, l.label, months, (inv) => labelOf.get(inv) === l.label, inPeriod, ht));
    report.unclassified = rowOf("unclassified", "Sans ligne d'activité", months, (inv) => labelOf.get(inv) === null, inPeriod, ht);
    const launchLines = rules.lines.filter((l) => l.volume);
    if (launchLines.length) {
      const launched = inPeriod.filter((inv) => launchLines.some((l) => l.label === labelOf.get(inv)));
      report.launches = {
        lines: launchLines.map((l) => ({ label: l.label, total: launched.filter((inv) => labelOf.get(inv) === l.label).length })),
        total: launched.length,
        byMonth: Object.fromEntries(months.map((m) => [m, launched.filter((inv) => inv.date.startsWith(m)).length])),
      };
    }
    if (rules.volumeColumn) {
      const column = rules.volumeColumn;
      const volumeAmount = (inv: SalesInvoice): [number | null, string] => {
        const raw = attr(inv, column, rules);
        if (raw === undefined) return [null, `Colonne « ${column} » absente du fichier`];
        if (raw.trim() === "") return [null, `« ${column} » vide`];
        const cents = amountOf(raw);
        return cents === null ? [null, `« ${column} » illisible`] : [cents, ""];
      };
      const volumeLines = rules.lines.filter((l) => l.volume);
      const rows = volumeLines.map((l) => rowOf(`volume-${l.label}`, l.label, months, (inv) => labelOf.get(inv) === l.label, inPeriod, volumeAmount));
      const total = rowOf("volume-total", "Volume d'affaires", months, (inv) => volumeLines.some((l) => l.label === labelOf.get(inv)), inPeriod, volumeAmount);
      const outside = rules.lines.filter((l) => !l.volume).map((l) => rowOf(`outside-${l.label}`, l.label, months, (inv) => labelOf.get(inv) === l.label, inPeriod, volumeAmount));
      report.volume = { column, rows, total, outside };
    }
  }
  if (rules?.geoColumn) {
    const column = rules.geoColumn;
    const domestic = new Set(rules.domestic.map(valueKey));
    const geoOf = (inv: SalesInvoice) => valueKey(attr(inv, column, rules) ?? "");
    const exportValues = new Map<string, Acc & { count?: number }>();
    for (const inv of inPeriod) {
      const g = geoOf(inv);
      if (!g || domestic.has(g)) continue;
      const acc = exportValues.get(g) ?? Object.assign(new Acc(), { count: 0 });
      acc.add(inv.htCents);
      acc.count = (acc.count ?? 0) + 1;
      exportValues.set(g, acc);
    }
    report.geo = {
      column,
      domestic: rowOf("geo-domestic", "France", months, (inv) => domestic.has(geoOf(inv)), inPeriod, ht),
      export: rowOf("geo-export", "Export", months, (inv) => geoOf(inv) !== "" && !domestic.has(geoOf(inv)), inPeriod, ht),
      unknown: rowOf("geo-unknown", "Pays non renseigné", months, (inv) => geoOf(inv) === "", inPeriod, ht),
      exportByValue: [...exportValues.entries()].map(([v, a]) => ({ value: v, total: a.cell(), count: a.count ?? 0 })).sort((a, b) => (b.total.cents ?? 0) - (a.total.cents ?? 0)),
    };
  }
  const byCustomer = new Map<string, { cents: number; count: number }>();
  const customerOf = customerResolver(rules);
  for (const inv of inPeriod) {
    const name = customerOf(inv.customer);
    const c = byCustomer.get(name) ?? { cents: 0, count: 0 };
    c.cents += inv.htCents;
    c.count++;
    byCustomer.set(name, c);
  }
  const totalHt = report.ht.total.cents;
  report.customers = [...byCustomer.entries()]
    .sort((a, b) => b[1].cents - a[1].cents || a[0].localeCompare(b[0], "fr"))
    .slice(0, 10)
    .map(([customer, c]) => ({ customer, total: value(c.cents), count: c.count, share: totalHt ? c.cents / totalHt : null }));
  return report;
}

/** Clé de rapprochement d'un client : sans casse, sans accents, espaces réduits. */
export const customerKey = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLocaleLowerCase("fr");

/** Nom retenu d'un client d'après les clients équivalents des réglages (sinon le nom lu). */
export function customerResolver(rules: Pick<SalesRules, "customerAliases"> | null | undefined): (name: string) => string {
  const map = new Map((rules?.customerAliases ?? []).map((a) => [customerKey(a.from), a.to]));
  return (name) => map.get(customerKey(name)) ?? name;
}

/** Valeurs distinctes d'une colonne (pour proposer les conditions des règles), les plus fréquentes d'abord. */
export function distinctValues(invoices: SalesInvoice[], column: string, limit = 50): { value: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const inv of invoices) {
    const v = (attr(inv, column) ?? "").trim();
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts.entries()].map(([v, count]) => ({ value: v, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)).slice(0, limit);
}

export class SalesRulesError extends Error {
  constructor(message: string) { super(message); this.name = "SalesRulesError"; }
}

/** Lit le formulaire des correspondances. Une ligne sans libellé ni condition est ignorée ; tout le reste est vérifié. */
export function salesRulesFromForm(form: FormData, columns: string[]): SalesRules {
  const known = { has: (c: string) => columns.some((k) => sameColumn(k, c)) };
  const str = (name: string) => String(form.get(name) ?? "").trim();
  const lines: SalesLineRule[] = [];
  for (let i = 0; i < MAX_RULE_LINES; i++) {
    const label = str(`line-${i}-label`).slice(0, 80);
    const when: SalesCondition[] = [];
    for (let j = 0; j < MAX_CONDITIONS; j++) {
      const column = str(`line-${i}-c${j}-col`);
      if (!column) continue;
      if (!known.has(column)) throw new SalesRulesError(`Ligne ${i + 1} : colonne « ${column} » absente du fichier en vigueur.`);
      when.push({ column, value: str(`line-${i}-c${j}-val`).slice(0, 200) });
    }
    if (!label && !when.length) continue;
    if (!label) throw new SalesRulesError(`Ligne ${i + 1} : libellé manquant.`);
    if (!when.length) throw new SalesRulesError(`« ${label} » : au moins une condition est nécessaire (aucune ligne par défaut).`);
    if (lines.some((l) => l.label === label)) throw new SalesRulesError(`« ${label} » est saisi deux fois.`);
    lines.push({ label, when, volume: form.get(`line-${i}-volume`) === "on" });
  }
  const pick = (name: string) => {
    const v = str(name);
    if (!v) return null;
    if (!known.has(v)) throw new SalesRulesError(`Colonne « ${v} » absente du fichier en vigueur.`);
    return v;
  };
  const volumeColumn = pick("volumeColumn");
  const geoColumn = pick("geoColumn");
  const domestic = [...new Set(str("domestic").split(/[,;\s]+/).map((d) => d.trim()).filter(Boolean))].slice(0, 50);
  if (geoColumn && !domestic.length) throw new SalesRulesError("Indique les valeurs comptées en France (par exemple FR).");
  if (volumeColumn && !lines.some((l) => l.volume)) throw new SalesRulesError("Coche au moins une ligne d'activité comptée dans le volume d'affaires.");
  let runoff: RunoffRules | null = null;
  const runoffLine = str("runoffLine");
  const projectColumn = pick("runoffProject");
  const scheduleColumn = pick("runoffSchedule");
  const outstandingColumn = pick("runoffOutstanding");
  if (runoffLine || projectColumn || scheduleColumn || outstandingColumn) {
    if (!runoffLine || !lines.some((l) => l.label === runoffLine)) throw new SalesRulesError("Portefeuille en remboursement : choisis la ligne d'activité facturée à chaque échéance.");
    if (!projectColumn || !scheduleColumn) throw new SalesRulesError("Portefeuille en remboursement : la colonne du projet et celle de l'échéance sont nécessaires.");
    runoff = { line: runoffLine, projectColumn, scheduleColumn, outstandingColumn };
  }
  const aliases: ColumnAlias[] = [];
  for (let i = 0; i < MAX_ALIASES; i++) {
    const from = str(`alias-${i}-from`);
    const to = str(`alias-${i}-to`);
    if (!from && !to) continue;
    if (!from || !to) throw new SalesRulesError(`Colonnes équivalentes, ligne ${i + 1} : choisis les deux colonnes.`);
    if (!known.has(from) || !known.has(to)) throw new SalesRulesError(`Colonnes équivalentes, ligne ${i + 1} : colonne absente des fichiers en vigueur.`);
    if (sameColumn(from, to)) throw new SalesRulesError(`Colonnes équivalentes, ligne ${i + 1} : une colonne ne peut pas être équivalente à elle-même.`);
    if (aliases.some((a) => sameColumn(a.from, from))) throw new SalesRulesError(`« ${from} » est déclarée deux fois comme colonne équivalente.`);
    aliases.push({ from, to });
  }
  // Clients équivalents : une ligne « nom lu = nom retenu ».
  const customerAliases: CustomerAlias[] = [];
  const rawCustomers = str("customerAliases").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (rawCustomers.length > MAX_CUSTOMER_ALIASES) throw new SalesRulesError(`Clients équivalents : ${MAX_CUSTOMER_ALIASES} lignes au plus.`);
  rawCustomers.forEach((l, i) => {
    const parts = l.split("=").map((x) => x.trim());
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw new SalesRulesError(`Clients équivalents, ligne ${i + 1} : écris « nom lu = nom retenu ».`);
    if (customerKey(parts[0]) === customerKey(parts[1])) throw new SalesRulesError(`Clients équivalents, ligne ${i + 1} : les deux noms sont déjà identiques (casse et accents ignorés).`);
    if (customerAliases.some((a) => customerKey(a.from) === customerKey(parts[0]))) throw new SalesRulesError(`Clients équivalents : « ${parts[0]} » est déclaré deux fois.`);
    customerAliases.push({ from: parts[0].slice(0, 200), to: parts[1].slice(0, 200) });
  });
  const colorOf = (name: string, label: string) => {
    const raw = str(name);
    if (!raw) return null;
    const h = hexColor(raw);
    if (!h) throw new SalesRulesError(`${label} : « ${raw.slice(0, 20)} » n'est pas une couleur #RRGGBB.`);
    return h;
  };
  const rawSeries = str("colorSeries").split(/[,;\s]+/).filter(Boolean);
  if (rawSeries.length > MAX_SERIES_COLORS) throw new SalesRulesError(`Couleurs des séries : ${MAX_SERIES_COLORS} au plus.`);
  const series = rawSeries.map((c) => {
    const h = hexColor(c);
    if (!h) throw new SalesRulesError(`Couleurs des séries : « ${c.slice(0, 20)} » n'est pas une couleur #RRGGBB.`);
    return h;
  });
  const up = colorOf("colorUp", "Couleur de hausse");
  const down = colorOf("colorDown", "Couleur de baisse");
  const current = colorOf("colorCurrent", "Couleur de l'année en cours");
  const previous = colorOf("colorPrevious", "Couleur de l'année précédente");
  const colors = series.length || up || down || current || previous ? { series, up, down, ...(current ? { current } : {}), ...(previous ? { previous } : {}) } : null;
  // Tableau de bord : catégorie et activité lues sur la même ligne du formulaire que la ligne d'activité.
  const pilotLines: PilotLine[] = [];
  for (let i = 0; i < MAX_RULE_LINES; i++) {
    const label = str(`line-${i}-label`).slice(0, 80);
    if (!label || !lines.some((l) => l.label === label)) continue;
    const category = str(`line-${i}-category`);
    const activity = str(`line-${i}-activity`);
    if (category && !isCategory(category)) throw new SalesRulesError(`« ${label} » : catégorie de revenu inconnue.`);
    if (activity && !isActivity(activity)) throw new SalesRulesError(`« ${label} » : activité inconnue.`);
    pilotLines.push({ label, category: (category || null) as RevenueCategory | null, activity: (activity || null) as Activity | null });
  }
  const releasedAtInvoice = form.get("releasedAtInvoice") === "on";
  const pilot = pilotLines.some((l) => l.category || l.activity) || releasedAtInvoice ? { lines: pilotLines, releasedAtInvoice } : null;
  // Budget de CA par catégorie : une ligne collée par catégorie (12 mois), en euros ou en k€.
  let budget: RevenueBudget | null = null;
  const unit = str("budgetUnit") === "k" ? 1000 : 1;
  const cats: RevenueBudget["categories"] = {};
  for (const c of REVENUE_CATEGORIES) {
    const raw = str(`budget-${c.id}`);
    if (!raw) continue;
    const r = parseBudgetRow(raw, unit);
    if (typeof r === "string") throw new SalesRulesError(`Budget ${c.label} : ${r}`);
    cats[c.id] = Object.fromEntries(r.map((cents, i) => [`${str("budgetYear")}-${String(i + 1).padStart(2, "0")}`, cents]));
  }
  if (Object.keys(cats).length) {
    const year = Number(str("budgetYear"));
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new SalesRulesError("Budget : année invalide.");
    budget = { year, categories: cats };
  }
  return { version: 1, lines, volumeColumn, geoColumn, domestic: geoColumn ? domestic : [], runoff, ...(aliases.length ? { aliases } : {}), ...(customerAliases.length ? { customerAliases } : {}), ...(colors ? { colors } : {}), ...(pilot ? { pilot } : {}), ...(budget ? { budget } : {}) };
}

// ——— Comparaison avec l'exercice précédent (N / N-1) ———
// Les mêmes mois de l'année précédente, lus dans les fichiers en vigueur avec les mêmes règles. Un mois qu'aucun fichier ne
// couvre (hors de la période du premier au dernier mois facturé de chaque fichier) est n.d., jamais zéro.

/** Mois couverts par les fichiers en vigueur : du mois de la première facture au mois de la dernière, fichier par fichier. */
export function coveredMonths(files: { firstDate: string | null; lastDate: string | null }[]): Set<string> {
  const out = new Set<string>();
  for (const f of files) {
    if (!f.firstDate || !f.lastDate) continue;
    let [y, m] = [Number(f.firstDate.slice(0, 4)), Number(f.firstDate.slice(5, 7))];
    const end = f.lastDate.slice(0, 7);
    for (let guard = 0; guard < 1200; guard++) {
      const key = `${y}-${String(m).padStart(2, "0")}`;
      out.add(key);
      if (key >= end) break;
      if (++m > 12) { m = 1; y++; }
    }
  }
  return out;
}

export type CompareRow = {
  key: string;
  label: string;
  /** Par mois de l'année affichée (clé = mois N) : montant N et montant du même mois N-1. */
  current: Record<string, FinanceCell>;
  previous: Record<string, FinanceCell>;
  currentTotal: FinanceCell;
  previousTotal: FinanceCell;
  /** Écart N − N-1 sur les mêmes mois ; part de l'écart dans N-1 (null : N-1 n.d., nul ou négatif). */
  gap: FinanceCell;
  gapShare: number | null;
  /** Exercice N-1 complet (douze mois), pour mémoire. */
  previousFullYear: FinanceCell;
};
export type LaunchLine = { label: string; current: Record<string, number | null>; previous: Record<string, number | null>; currentTotal: number | null; previousTotal: number | null; volume: CompareRow | null };
export type RevenueComparison = {
  year: number;
  previousYear: number;
  months: string[];
  total: CompareRow;
  lines: CompareRow[] | null;
  volume: CompareRow | null;
  /** Clients distincts facturés sur les mêmes mois ; null si un mois de la période n'est couvert par aucun fichier. */
  customers: { current: number | null; previous: number | null };
  /** Dossiers mis en service par mois, N et N-1 (null : mois non couvert) ; null si aucune ligne n'est comptée dans le volume. */
  launches: { current: Record<string, number | null>; previous: Record<string, number | null>; currentTotal: number | null; previousTotal: number | null;
    /** Par ligne comptée dans le volume (ex. crédit, dons) : dossiers N et N-1 par mois, et volume collecté (null : volume non suivi). */
    lines?: LaunchLine[] } | null;
  /** Mois de la période sans fichier en vigueur, N puis N-1. */
  uncovered: { current: string[]; previous: string[]; previousFullYear: string[] };
};

const shiftYear = (m: string, delta: number) => `${Number(m.slice(0, 4)) + delta}${m.slice(4)}`;
const sumCells = (cells: FinanceCell[]): FinanceCell => {
  const missing = cells.find((c) => c.cents === null);
  if (missing) return nd(missing.reason ?? "Montant non renseigné.");
  return value(cells.reduce((t, c) => t + c.cents!, 0));
};

export function compareRevenue(invoices: SalesInvoice[], rules: SalesRules | null, months: string[], covered: Set<string>, offset = -1): RevenueComparison | null {
  if (!months.length) return null;
  const year = Number(months[0].slice(0, 4));
  const previousMonths = months.map((m) => shiftYear(m, offset));
  const fullPrevious = Array.from({ length: 12 }, (_, i) => `${year + offset}-${String(i + 1).padStart(2, "0")}`);
  const cur = buildRevenue(invoices, rules, months);
  const prev = buildRevenue(invoices, rules, [...new Set([...previousMonths, ...fullPrevious])]);
  const outside = (m: string) => nd(`Aucun fichier de factures en vigueur ne couvre ${m.slice(5, 7)}/${m.slice(0, 4)}.`);
  const row = (key: string, label: string, c: RevenueRow | undefined, p: RevenueRow | undefined, absent: string): CompareRow => {
    const cell = (r: RevenueRow | undefined, m: string) => (!covered.has(m) ? outside(m) : r ? r.months[m] : nd(absent));
    const current = Object.fromEntries(months.map((m) => [m, cell(c, m)]));
    const previous = Object.fromEntries(months.map((m) => [m, cell(p, shiftYear(m, offset))]));
    const currentTotal = sumCells(months.map((m) => current[m]));
    const previousTotal = sumCells(months.map((m) => previous[m]));
    const gap = currentTotal.cents === null || previousTotal.cents === null
      ? nd(currentTotal.cents === null ? `${year} : ${currentTotal.reason}` : `${year + offset} : ${previousTotal.reason}`)
      : value(currentTotal.cents - previousTotal.cents);
    const gapShare = gap.cents !== null && previousTotal.cents !== null && previousTotal.cents > 0 ? gap.cents / previousTotal.cents : null;
    return { key, label, current, previous, currentTotal, previousTotal, gap, gapShare, previousFullYear: sumCells(fullPrevious.map((m) => cell(p, m))) };
  };
  let lines: CompareRow[] | null = null;
  if (cur.lines && prev.lines) {
    lines = cur.lines.map((l, i) => row(l.key, l.label, l, prev.lines![i], "Ligne absente"));
    if ((cur.unclassified?.count ?? 0) + (prev.unclassified?.count ?? 0) > 0) lines.push(row("unclassified", "Sans ligne d'activité", cur.unclassified ?? undefined, prev.unclassified ?? undefined, "Aucune facture"));
  }
  const volume = cur.volume && prev.volume ? row("volume", "Volume d'affaires", cur.volume.total, prev.volume.total, "Volume non suivi") : null;
  return {
    year, previousYear: year + offset, months,
    total: row("ht", "Chiffre d'affaires HT", cur.ht, prev.ht, "Aucune facture"),
    lines, volume,
    customers: {
      current: months.every((m) => covered.has(m)) ? cur.customerCount : null,
      previous: previousMonths.every((m) => covered.has(m)) ? new Set(invoices.filter((inv) => previousMonths.includes(inv.date.slice(0, 7))).map((inv) => inv.customer)).size : null,
    },
    launches: cur.launches && prev.launches ? (() => {
      const current = Object.fromEntries(months.map((m) => [m, covered.has(m) ? cur.launches!.byMonth[m] : null]));
      const previous = Object.fromEntries(months.map((m) => { const pm = shiftYear(m, offset); return [m, covered.has(pm) ? prev.launches!.byMonth[pm] : null]; }));
      const total = (r: Record<string, number | null>) => (Object.values(r).some((v) => v === null) ? null : Object.values(r).reduce<number>((t, v) => t + v!, 0));
      const count = (_rep: RevenueReport, label: string, m: string) => invoices.filter((inv) => inv.date.startsWith(m) && classify(inv, rules!) === label).length;
      const lines: LaunchLine[] = cur.launches!.lines.map((l) => {
        const lc = Object.fromEntries(months.map((m) => [m, covered.has(m) ? count(cur, l.label, m) : null]));
        const lp = Object.fromEntries(months.map((m) => { const pm = shiftYear(m, offset); return [m, covered.has(pm) ? count(prev, l.label, pm) : null]; }));
        const vc = cur.volume?.rows.find((r) => r.label === l.label);
        const vp = prev.volume?.rows.find((r) => r.label === l.label);
        return { label: l.label, current: lc, previous: lp, currentTotal: total(lc), previousTotal: total(lp), volume: cur.volume && prev.volume ? row(`volume-${l.label}`, l.label, vc, vp, "Volume non suivi") : null };
      });
      return { current, previous, currentTotal: total(current), previousTotal: total(previous), lines };
    })() : null,
    uncovered: { current: months.filter((m) => !covered.has(m)), previous: previousMonths.filter((m) => !covered.has(m)), previousFullYear: fullPrevious.filter((m) => !covered.has(m)) },
  };
}
