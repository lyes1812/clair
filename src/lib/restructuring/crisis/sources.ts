import { addDays, addMonths } from "@/lib/dates";
import type { BankCategoryId, CategorizedFlow } from "@/lib/bank/categories";
import { MATCH_SIMILARITY, normalizeName, similarity, type ClaimsView } from "./claims";
import { MAX_AMOUNT_CENTS, mondayOf, WEEK_COUNT, type FlowCategoryId, type GeneratedFlow, type GeneratedSourceId, type PlanStart } from "./cashplan";
import type { DebtNatureId } from "./model";

// Cap 13, lot L5 : lignes du plan de base calculées depuis le passif, les relevés catégorisés et les encaissements clients
// (cahier des charges, section 7). Fonctions pures : mêmes entrées, mêmes lignes, au centime.

/** Catégorie du plan pour une nature de dette du passif. */
export const PLAN_CATEGORY_OF_NATURE: Record<DebtNatureId, FlowCategoryId> = { suppliers: "suppliers", staff: "payroll", social: "social", tax: "tax", financial: "loans", banks: "loans", partners: "other", other: "other" };
/** Catégorie du plan pour une catégorie bancaire (L4). Les flux internes ne sont jamais projetés. */
export const PLAN_CATEGORY_OF_BANK: Record<Exclude<BankCategoryId, "internal">, FlowCategoryId> = {
  customers: "customers", other_in: "other", payroll: "payroll", social: "social", tax: "tax", suppliers: "suppliers",
  rent: "rent", loans: "loans", bank_fees: "loans", capex: "capex", other_out: "other",
};
export const RECURRENCE_MONTHS = 6;
export const RECURRENCE_MIN_MONTHS = 3;
export const CUSTOMER_WEEKS = 13;

export type SourceNote = { source: GeneratedSourceId; kind: "value" | "nd"; reason: string | null; notes: string[] };
export type GeneratedPlan = { flows: GeneratedFlow[]; notes: SourceNote[]; overdue: { nature: DebtNatureId; cents: number }[] };

const euros = (cents: number) => `${(cents / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const frDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
/** Médiane entière : valeur du milieu, ou arrondi inférieur de la moyenne des deux valeurs du milieu. */
export function medianInt(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : Math.floor((v[mid - 1] + v[mid]) / 2);
}

/** 1) Créances à échoir dans les 13 semaines, à leur échéance ; l'échu est gelé (non réglé dans la base) et totalisé par nature. */
export function claimFlows(claims: ClaimsView, start: PlanStart): { flows: GeneratedFlow[]; note: SourceNote; overdue: GeneratedPlan["overdue"] } {
  if (claims.kind === "nd") return { flows: [], overdue: [], note: { source: "creances", kind: "nd", reason: claims.reason, notes: [] } };
  const flows: GeneratedFlow[] = [];
  const overdue = new Map<DebtNatureId, number>();
  let nd = 0, ndCents = 0, beyond = 0;
  for (const c of claims.claims) {
    if (c.amountCents <= 0) continue;
    if (c.exigibility.kind === "echu") { overdue.set(c.nature, (overdue.get(c.nature) ?? 0) + c.amountCents); continue; }
    if (c.exigibility.kind === "nd") { nd++; ndCents += c.amountCents; continue; }
    if (c.exigibility.kind === "au_dela") { beyond++; continue; }
    if (c.exigibility.kind !== "semaine" || !c.dueDate || c.amountCents > MAX_AMOUNT_CENTS) continue;
    const label = [c.creditor, c.invoice ? `facture ${c.invoice}` : null].filter(Boolean).join(" · ");
    flows.push({
      id: `g-c-${c.key}`, label: label.slice(0, 120), category: PLAN_CATEGORY_OF_NATURE[c.nature], direction: "out", amountCents: c.amountCents,
      date: c.dueDate, recurrence: "once", until: null, source: "creances",
      basis: `Créance ${c.natureLabel.toLowerCase()} à échoir le ${frDate(c.dueDate)} (échéance ${c.dueOrigin === "saisie" ? "saisie" : "lue"}).`,
      claim: { key: c.key, nature: c.nature, rank: c.rank },
    });
  }
  const notes: string[] = [];
  const echu = [...overdue.values()].reduce((a, b) => a + b, 0);
  if (echu > 0) notes.push(`Arriéré échu au ${frDate(claims.asOf)} : ${euros(echu)}, gelé (non réglé dans la base). Le levier « délais URSSAF ou fiscaux » peut le programmer.`);
  if (start.date > claims.asOf) notes.push(`Passif arrêté au ${frDate(claims.asOf)}, plan démarrant au ${frDate(start.date)} : les créances échues entre ces deux dates ne sont pas planifiées.`);
  if (nd) notes.push(`${nd} créance${nd > 1 ? "s" : ""} sans échéance (${euros(ndCents)}) : n.d., non planifiée${nd > 1 ? "s" : ""}. Saisis l’échéance dans le passif.`);
  if (beyond) notes.push(`${beyond} créance${beyond > 1 ? "s" : ""} à échoir au-delà des 13 semaines.`);
  return { flows, note: { source: "creances", kind: "value", reason: null, notes }, overdue: [...overdue.entries()].map(([nature, cents]) => ({ nature, cents })) };
}

const covers = (tier: string, creditor: string) => {
  const a = normalizeName(tier), b = normalizeName(creditor);
  return a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a) || similarity(a, b) >= MATCH_SIMILARITY);
};

/**
 * 2) Flux récurrents : même sens, même catégorie et même tiers sur au moins 3 des 6 mois civils qui précèdent le mois de
 * départ. Montant = médiane des totaux mensuels ; jour = médiane des jours d'opération. Les mois où une créance planifiée
 * du même tiers tombe déjà sont retirés (pas de double compte). Encaissements clients et flux internes exclus.
 */
export function recurrenceFlows(flows: CategorizedFlow[], start: PlanStart, claimLines: GeneratedFlow[]): { flows: GeneratedFlow[]; note: SourceNote } {
  if (!flows.length) return { flows: [], note: { source: "recurrences", kind: "nd", reason: "Aucun relevé bancaire appliqué.", notes: [] } };
  const startMonth = start.date.slice(0, 7);
  const window = Array.from({ length: RECURRENCE_MONTHS }, (_, i) => addMonths(startMonth, i - RECURRENCE_MONTHS));
  const inWindow = flows.filter((f) => window.includes(f.date.slice(0, 7)));
  const notes: string[] = [];
  const firstMonth = flows.reduce((min, f) => (f.date < min ? f.date : min), flows[0].date).slice(0, 7);
  const covered = window.filter((m) => m >= firstMonth).length;
  if (covered < RECURRENCE_MONTHS) notes.push(`Historique bancaire sur ${covered} des ${RECURRENCE_MONTHS} mois analysés (${window[0]} à ${window[RECURRENCE_MONTHS - 1]}) : récurrences moins sûres.`);
  const uncategorized = inWindow.filter((f) => f.category === null);
  if (uncategorized.length) notes.push(`${uncategorized.length} flux à catégoriser sur la période, non analysés : catégorise-les dans Données › Relevés bancaires.`);
  const groups = new Map<string, CategorizedFlow[]>();
  let noTier = 0;
  for (const f of inWindow) {
    if (f.category === null || f.category === "internal" || f.category === "customers") continue;
    if (!f.tier) { noTier++; continue; }
    const key = `${f.direction}|${f.category}|${f.tier}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  if (noTier) notes.push(`${noTier} flux sans tiers identifiable, non regroupés.`);
  const out: GeneratedFlow[] = [];
  for (const [key, items] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const byMonth = new Map<string, number>();
    for (const f of items) byMonth.set(f.date.slice(0, 7), (byMonth.get(f.date.slice(0, 7)) ?? 0) + Math.abs(f.amountCents));
    if (byMonth.size < RECURRENCE_MIN_MONTHS) continue;
    const amount = medianInt([...byMonth.values()]);
    const day = Math.min(28, Math.max(1, medianInt(items.map((f) => Number(f.date.slice(8, 10))))));
    if (amount <= 0 || amount > MAX_AMOUNT_CENTS) continue;
    const [direction, category, tier] = key.split("|") as ["in" | "out", Exclude<BankCategoryId, "internal">, string];
    const exceptMonths = direction === "out" ? [...new Set(claimLines.filter((c) => covers(tier, c.label.split(" · ")[0])).map((c) => c.date.slice(0, 7)))].sort() : [];
    const id = `g-r-${direction}-${category}-${normalizeName(tier).replace(/[^A-Z0-9]+/g, "-").slice(0, 40)}`;
    out.push({
      id, label: `${tier} (récurrent)`.slice(0, 120), category: PLAN_CATEGORY_OF_BANK[category], direction, amountCents: amount,
      // Jour du mois ramené à 28 au plus : une occurrence par mois, sans glissement de fin de mois.
      date: `${startMonth}-${String(day).padStart(2, "0")}`, recurrence: "monthly", until: null, source: "recurrences",
      ...(exceptMonths.length ? { exceptMonths } : {}),
      basis: `Présent ${byMonth.size} mois sur ${RECURRENCE_MONTHS} (${[...byMonth.keys()].sort().join(", ")}) ; médiane des totaux mensuels, le ${day} du mois.${exceptMonths.length ? ` Mois couverts par une créance du même tiers, retirés : ${exceptMonths.join(", ")}.` : ""}`,
    });
  }
  return { flows: out, note: { source: "recurrences", kind: "value", reason: null, notes } };
}

/**
 * 3) Encaissements clients : total des encaissements catégorisés « clients » des 13 semaines qui finissent à la date de départ,
 * divisé par 13 (arrondi inférieur), un encaissement par semaine, le dimanche. n.d. si l'historique ne couvre pas ces 13 semaines.
 */
export function customerFlows(flows: CategorizedFlow[], start: PlanStart): { flows: GeneratedFlow[]; note: SourceNote } {
  const from = addDays(start.date, -7 * CUSTOMER_WEEKS + 1);
  if (!flows.length) return { flows: [], note: { source: "clients", kind: "nd", reason: "Aucun relevé bancaire appliqué.", notes: [] } };
  const first = flows.reduce((min, f) => (f.date < min ? f.date : min), flows[0].date);
  if (first > from) return { flows: [], note: { source: "clients", kind: "nd", reason: `Historique bancaire depuis le ${frDate(first)} : il faut les 13 semaines du ${frDate(from)} au ${frDate(start.date)}.`, notes: [] } };
  const period = flows.filter((f) => f.date >= from && f.date <= start.date && f.direction === "in");
  const total = period.filter((f) => f.category === "customers").reduce((sum, f) => sum + f.amountCents, 0);
  const pending = period.filter((f) => f.category === null);
  const notes = pending.length ? [`${pending.length} encaissement${pending.length > 1 ? "s" : ""} à catégoriser sur la période (${euros(pending.reduce((s, f) => s + f.amountCents, 0))}), non comptés.`] : [];
  const weekly = Math.floor(total / CUSTOMER_WEEKS);
  if (weekly <= 0) return { flows: [], note: { source: "clients", kind: "value", reason: null, notes: [...notes, "Aucun encaissement client catégorisé sur les 13 dernières semaines : aucune ligne."] } };
  const sunday1 = addDays(mondayOf(start.date), 6);
  return {
    flows: [{
      id: "g-clients", label: "Encaissements clients (moyenne hebdomadaire)", category: "customers", direction: "in", amountCents: weekly,
      date: sunday1, recurrence: "weekly", until: addDays(sunday1, 7 * (WEEK_COUNT - 1)), source: "clients",
      basis: `${euros(total)} encaissés du ${frDate(from)} au ${frDate(start.date)}, ÷ ${CUSTOMER_WEEKS} = ${euros(weekly)} par semaine, le dimanche.`,
    }],
    note: { source: "clients", kind: "value", reason: null, notes },
  };
}

export function generatePlanLines(input: { start: PlanStart | null; claims: ClaimsView; flows: CategorizedFlow[] }): GeneratedPlan {
  if (!input.start) return { flows: [], overdue: [], notes: [] };
  const c = claimFlows(input.claims, input.start);
  const r = recurrenceFlows(input.flows, input.start, c.flows);
  const k = customerFlows(input.flows, input.start);
  return { flows: [...c.flows, ...r.flows, ...k.flows], overdue: c.overdue, notes: [c.note, r.note, k.note] };
}
