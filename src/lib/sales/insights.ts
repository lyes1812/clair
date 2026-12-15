import { amountOf, type SalesInvoice } from "./parser";
import { attr, classify, type SalesRules } from "./revenue";

// Analyses de l'onglet Chiffre d'affaires, calculées sur les factures en vigueur et les règles de l'espace :
// - taux de commission : CA HT ÷ volume d'affaires, par ligne comptée dans le volume ;
// - portefeuille en remboursement : encours (capital restant dû) et extinction des frais facturés à chaque échéance.
// Aucune valeur n'est inventée : une facture dont le volume ou l'échéance est illisible est exclue ET comptée ; un mois sans
// facture est n.d. La projection d'extinction suit une seule règle, écrite dans l'écran : dernier frais facturé × échéances
// restantes, au rythme observé entre les deux dernières échéances du projet.

const BPS = 10_000;
const monthOf = (date: string) => date.slice(0, 7);
const monthIndex = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const monthKey = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo));
}

export type RatePoint = { number: string; month: string; bps: number; feesCents: number; volumeCents: number };
export type RateLine = {
  label: string;
  /** Taux du mois en points de base (CA HT du mois ÷ volume du mois) ; null : aucune facture lisible ce mois-là. */
  months: Record<string, number | null>;
  /** Taux pondéré de la période : somme des CA ÷ somme des volumes. */
  weightedBps: number | null;
  medianBps: number | null;
  q1Bps: number | null;
  q3Bps: number | null;
  feesCents: number;
  volumeCents: number;
  points: RatePoint[];
  /** Factures de la ligne exclues du taux : volume vide, illisible, nul ou négatif. */
  excluded: number;
};

export function commissionRates(invoices: SalesInvoice[], rules: SalesRules | null, months: string[]): RateLine[] | null {
  if (!rules?.volumeColumn) return null;
  const column = rules.volumeColumn;
  const lines = rules.lines.filter((l) => l.volume);
  if (!lines.length) return null;
  const inPeriod = invoices.filter((inv) => months.includes(monthOf(inv.date)));
  return lines.map((line) => {
    const points: RatePoint[] = [];
    let excluded = 0;
    for (const inv of inPeriod) {
      if (classify(inv, rules) !== line.label) continue;
      const volume = amountOf(attr(inv, column, rules) ?? "");
      if (volume === null || volume <= 0) { excluded++; continue; }
      points.push({ number: inv.number, month: monthOf(inv.date), bps: Math.round((inv.htCents * BPS) / volume), feesCents: inv.htCents, volumeCents: volume });
    }
    const byMonth = Object.fromEntries(months.map((m) => {
      const pts = points.filter((pt) => pt.month === m);
      const vol = pts.reduce((a, pt) => a + pt.volumeCents, 0);
      return [m, pts.length && vol > 0 ? Math.round((pts.reduce((a, pt) => a + pt.feesCents, 0) * BPS) / vol) : null];
    }));
    const feesCents = points.reduce((a, pt) => a + pt.feesCents, 0);
    const volumeCents = points.reduce((a, pt) => a + pt.volumeCents, 0);
    const sorted = points.map((pt) => pt.bps).sort((a, b) => a - b);
    return {
      label: line.label,
      months: byMonth,
      weightedBps: volumeCents > 0 ? Math.round((feesCents * BPS) / volumeCents) : null,
      medianBps: sorted.length ? quantile(sorted, 0.5) : null,
      q1Bps: sorted.length ? quantile(sorted, 0.25) : null,
      q3Bps: sorted.length ? quantile(sorted, 0.75) : null,
      feesCents,
      volumeCents,
      points,
      excluded,
    };
  });
}

export type Runoff = {
  line: string;
  /** Frais facturés par mois de la période (réel). */
  actual: Record<string, number | null>;
  /** Capital restant dû porté par les factures du mois (null : colonne non suivie, ou valeur manquante). */
  outstanding: Record<string, number | null> | null;
  outstandingReason: Record<string, string | null> | null;
  /** Mois projetés (douze mois après le dernier mois de la période) et frais attendus du portefeuille actuel. */
  horizon: string[];
  projected: Record<string, number>;
  projectedHorizonCents: number;
  /** Tous les frais restant à facturer jusqu'à la dernière échéance du portefeuille actuel. */
  remainingCents: number;
  /** Dernier mois où une échéance du portefeuille actuel est attendue (null : aucun projet projeté). */
  lastMonth: string | null;
  /** Projets projetés dont la dernière échéance tombe dans l'horizon : ils s'éteignent dans les douze mois. */
  endingInHorizon: number;
  /** Projets : projetés ; terminés (dernière échéance facturée) ; en retard (échéance attendue non facturée) ; rythme inconnu (une seule échéance lue ou écart irrégulier) ; échéance illisible. */
  projects: { total: number; projected: number; finished: number; stale: number; unknownCadence: number; unreadable: number };
  /** Frais restant à facturer des projets au rythme illisible : connus (dernier frais × échéances restantes) mais non datés. */
  undatedCents: number;
};

const SCHEDULE = /^\s*(\d+)\s*\/\s*(\d+)\s*$/;

export function portfolioRunoff(invoices: SalesInvoice[], rules: SalesRules | null, months: string[], horizonMonths = 12): Runoff | null {
  const r = rules?.runoff;
  if (!rules || !r) return null;
  // La période s'arrête au dernier mois facturé de la ligne : un mois choisi mais pas encore facturé ne met pas tous les
  // projets « en retard ».
  const billed = invoices.filter((inv) => months.includes(monthOf(inv.date)) && classify(inv, rules) === r.line).map((inv) => monthOf(inv.date)).sort();
  if (!billed.length) return null;
  months = months.filter((m) => m <= billed[billed.length - 1]);
  const inPeriod = invoices.filter((inv) => months.includes(monthOf(inv.date)) && classify(inv, rules) === r.line);
  const actual: Record<string, number | null> = Object.fromEntries(months.map((m) => [m, null]));
  for (const inv of inPeriod) actual[monthOf(inv.date)] = (actual[monthOf(inv.date)] ?? 0) + inv.htCents;

  let outstanding: Record<string, number | null> | null = null;
  let outstandingReason: Record<string, string | null> | null = null;
  if (r.outstandingColumn) {
    const col = r.outstandingColumn;
    outstanding = {};
    outstandingReason = {};
    for (const m of months) {
      const of = inPeriod.filter((inv) => monthOf(inv.date) === m);
      const missing = of.filter((inv) => amountOf(attr(inv, col, rules) ?? "") === null).length;
      if (!of.length) { outstanding[m] = null; outstandingReason[m] = "Aucune échéance facturée ce mois-là."; continue; }
      if (missing) { outstanding[m] = null; outstandingReason[m] = `« ${col} » vide ou illisible (${missing} facture(s)).`; continue; }
      outstanding[m] = of.reduce((a, inv) => a + (amountOf(attr(inv, col, rules) ?? "") ?? 0), 0);
      outstandingReason[m] = null;
    }
  }

  const last = monthIndex(months[months.length - 1]);
  const horizon = Array.from({ length: horizonMonths }, (_, i) => monthKey(last + 1 + i));
  const projected: Record<string, number> = Object.fromEntries(horizon.map((m) => [m, 0]));
  const byProject = new Map<string, { inv: SalesInvoice; rank: number; total: number }[]>();
  let unreadable = 0;
  const unreadableProjects = new Set<string>();
  for (const inv of inPeriod) {
    const project = (attr(inv, r.projectColumn, rules) ?? "").trim();
    const m = SCHEDULE.exec(attr(inv, r.scheduleColumn, rules) ?? "");
    if (!project || !m || Number(m[2]) < Number(m[1]) || Number(m[2]) === 0) { unreadableProjects.add(project || `(sans projet) ${inv.number}`); continue; }
    const list = byProject.get(project) ?? [];
    list.push({ inv, rank: Number(m[1]), total: Number(m[2]) });
    byProject.set(project, list);
  }
  for (const p of unreadableProjects) if (!byProject.has(p)) unreadable++;
  let projectedCount = 0, finished = 0, stale = 0, unknownCadence = 0, remainingCents = 0, undatedCents = 0;
  let lastDue: number | null = null;
  let endingInHorizon = 0;
  const horizonEnd = last + horizonMonths;
  for (const list of byProject.values()) {
    list.sort((a, b) => a.inv.date.localeCompare(b.inv.date) || a.rank - b.rank);
    const end = list[list.length - 1];
    const left = end.total - end.rank;
    if (left <= 0) { finished++; continue; }
    const endMonth = monthIndex(monthOf(end.inv.date));
    // Rythme : écart en mois entre la dernière échéance et la plus récente des précédentes qui donne un nombre entier de mois par
    // échéance (deux échéances facturées le même mois, en rattrapage, ne disent rien du rythme).
    let cadence = 0;
    for (const prev of [...list].reverse()) {
      if (prev.rank >= end.rank) continue;
      const gap = endMonth - monthIndex(monthOf(prev.inv.date));
      const steps = end.rank - prev.rank;
      if (gap > 0 && gap % steps === 0) { cadence = gap / steps; break; }
    }
    if (!cadence) { unknownCadence++; undatedCents += left * end.inv.htCents; continue; }
    // Échéance attendue avant la fin de la période et non facturée : retard, arrêt ou remboursement anticipé, non projeté.
    if (endMonth + cadence <= last) { stale++; continue; }
    projectedCount++;
    if (endMonth + left * cadence <= horizonEnd) endingInHorizon++;
    for (let j = 1; j <= left; j++) {
      const due = endMonth + j * cadence;
      const key = monthKey(due);
      if (key in projected) projected[key] += end.inv.htCents;
      remainingCents += end.inv.htCents;
      lastDue = lastDue === null ? due : Math.max(lastDue, due);
    }
  }
  return {
    line: r.line,
    actual,
    outstanding,
    outstandingReason,
    horizon,
    projected,
    projectedHorizonCents: horizon.reduce((a, m) => a + projected[m], 0),
    remainingCents,
    lastMonth: lastDue === null ? null : monthKey(lastDue),
    endingInHorizon,
    projects: { total: byProject.size + unreadable, projected: projectedCount, finished, stale, unknownCadence, unreadable },
    undatedCents,
  };
}
