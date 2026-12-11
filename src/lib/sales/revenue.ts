import type { FinanceCell } from "@/lib/finance/types";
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
};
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
  return { version: 1, lines, volumeColumn: col(v.volumeColumn), geoColumn: col(v.geoColumn), domestic, runoff };
}

export function classify(invoice: SalesInvoice, rules: SalesRules): string | null {
  for (const line of rules.lines) {
    if (line.when.every((c) => (invoice.attributes[c.column] ?? "").trim() === c.value)) return line.label;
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
};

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
  };
  if (rules && rules.lines.length) {
    const labelOf = new Map(inPeriod.map((inv) => [inv, classify(inv, rules)]));
    report.lines = rules.lines.map((l, i) => rowOf(`line-${i}`, l.label, months, (inv) => labelOf.get(inv) === l.label, inPeriod, ht));
    report.unclassified = rowOf("unclassified", "Sans ligne d'activité", months, (inv) => labelOf.get(inv) === null, inPeriod, ht);
    if (rules.volumeColumn) {
      const column = rules.volumeColumn;
      const volumeAmount = (inv: SalesInvoice): [number | null, string] => {
        const raw = inv.attributes[column];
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
    const domestic = new Set(rules.domestic);
    const geoOf = (inv: SalesInvoice) => (inv.attributes[column] ?? "").trim();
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
  for (const inv of inPeriod) {
    const c = byCustomer.get(inv.customer) ?? { cents: 0, count: 0 };
    c.cents += inv.htCents;
    c.count++;
    byCustomer.set(inv.customer, c);
  }
  const totalHt = report.ht.total.cents;
  report.customers = [...byCustomer.entries()]
    .sort((a, b) => b[1].cents - a[1].cents || a[0].localeCompare(b[0], "fr"))
    .slice(0, 10)
    .map(([customer, c]) => ({ customer, total: value(c.cents), count: c.count, share: totalHt ? c.cents / totalHt : null }));
  return report;
}

/** Valeurs distinctes d'une colonne (pour proposer les conditions des règles), les plus fréquentes d'abord. */
export function distinctValues(invoices: SalesInvoice[], column: string, limit = 50): { value: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const inv of invoices) {
    const v = (inv.attributes[column] ?? "").trim();
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts.entries()].map(([v, count]) => ({ value: v, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)).slice(0, limit);
}

export class SalesRulesError extends Error {
  constructor(message: string) { super(message); this.name = "SalesRulesError"; }
}

/** Lit le formulaire des correspondances. Une ligne sans libellé ni condition est ignorée ; tout le reste est vérifié. */
export function salesRulesFromForm(form: FormData, columns: string[]): SalesRules {
  const known = new Set(columns);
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
  return { version: 1, lines, volumeColumn, geoColumn, domestic: geoColumn ? domestic : [], runoff };
}
