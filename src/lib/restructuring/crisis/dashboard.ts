import type { FecCheck } from "@/lib/fec/controls";
import { formatEuros } from "@/lib/money";
import { cashToOverdue, normalizeName, type Claim, type ClaimsView } from "./claims";
import { WEEK_COUNT, type PlanValue, type ScenarioPlan } from "./cashplan";
import { DEBT_NATURES, type CrisisPosition, type DebtNatureId, type RankId } from "./model";

// Cap 13, lot L6 — tableau de bord de crise (cahier des charges, sections 6 et 9) : rupture et point bas par scénario,
// actif disponible rapporté au passif exigible échu, dix premiers créanciers, alertes de contrôle. Fonctions pures :
// elles relisent les calculs des autres vues, sans en refaire aucun.

export const TOP_CREDITORS = 10;

export type ScenarioRow = {
  /** null = plan de base. */
  id: string | null;
  name: string;
  rupture: { week: number; from: string; to: string; cents: number } | null;
  lowPoint: { week: number; to: string; cents: number };
  endCents: number;
  /** Montants que les mesures font sortir de l'horizon (toujours dus). 0 pour le plan de base. */
  beyondCents: number;
  /** Mesures non appliquées, avec leur raison dans la vue Trésorerie. */
  inapplicable: number;
  closings: number[];
};

/** Plan de base puis chaque scénario, dans l'ordre de saisie. Un scénario non calculable est omis (sa raison est rendue à part). */
export function scenarioRows(base: PlanValue, scenarios: ScenarioPlan[]): { rows: ScenarioRow[]; unavailable: string[] } {
  const row = (id: string | null, name: string, plan: PlanValue, beyondCents: number, inapplicable: number): ScenarioRow => ({
    id, name, beyondCents, inapplicable,
    rupture: plan.rupture ? { week: plan.rupture.week, from: plan.rupture.from, to: plan.rupture.to, cents: plan.rupture.cents } : null,
    lowPoint: { week: plan.lowPoint.week, to: plan.weeks[plan.lowPoint.week - 1].to, cents: plan.lowPoint.cents },
    endCents: plan.weeks[WEEK_COUNT - 1].closing,
    closings: plan.weeks.map((w) => w.closing),
  });
  const rows = [row(null, "Plan de base", base, 0, 0)];
  const unavailable: string[] = [];
  for (const sp of scenarios) {
    if (sp.kind === "nd") { unavailable.push(sp.reason); continue; }
    rows.push(row(sp.scenario.id, sp.scenario.name, sp.plan, sp.beyondCents, sp.outcomes.filter((o) => o.inapplicable).length));
  }
  return { rows, unavailable };
}

export type AvailableAssets =
  | { kind: "nd"; reason: string }
  | {
    kind: "value"; asOf: string;
    /** Soldes débiteurs des comptes de trésorerie (51 hors 519, 53, 54). */
    availableCents: number;
    /** Découverts tirés à la date d'arrêté : disponibilités − soldes nets. */
    drawnCents: number;
    /** Découvert autorisé saisi ; null = non saisi, et alors aucune autorisation non tirée n'est comptée. */
    overdraftCents: number | null;
    /** Autorisation non tirée = découvert autorisé − découverts tirés, jamais négative ; null si le découvert n'est pas saisi. */
    undrawnCents: number | null;
    totalCents: number;
  };

/**
 * Actif disponible (section 6) : soldes bancaires à la date d'arrêté du FEC, plus les autorisations de découvert saisies
 * et non tirées. Même date que le passif exigible.
 */
export function availableAssets(position: CrisisPosition, overdraftCents: number | null): AvailableAssets {
  if (position.kind === "nd") return { kind: "nd", reason: position.reason };
  const available = position.cash.available.cents;
  const net = position.cash.net.cents;
  if (available === null) return { kind: "nd", reason: position.cash.available.reason ?? "Disponibilités non calculables." };
  if (net === null) return { kind: "nd", reason: position.cash.net.reason ?? "Soldes bancaires nets non calculables : découverts tirés inconnus." };
  const drawnCents = Math.max(0, available - net);
  const undrawnCents = overdraftCents === null ? null : Math.max(0, overdraftCents - drawnCents);
  return { kind: "value", asOf: position.asOf, availableCents: available, drawnCents, overdraftCents, undrawnCents, totalCents: available + (undrawnCents ?? 0) };
}

export type CrisisRatio =
  | { kind: "nd"; reason: string }
  | { kind: "value"; hundredths: number; assetsCents: number; echuCents: number };

/** Actif disponible / passif exigible échu, en centièmes arrondis au plus proche. Un indicateur, jamais une qualification. */
export function crisisRatio(assets: AvailableAssets, claims: ClaimsView): CrisisRatio {
  if (assets.kind === "nd") return { kind: "nd", reason: `Actif disponible n.d. : ${assets.reason}` };
  if (claims.kind === "nd") return { kind: "nd", reason: `Passif exigible n.d. : ${claims.reason}` };
  const r = cashToOverdue(assets.totalCents, claims.totals.echuCents);
  return r.kind === "nd" ? r : { kind: "value", hundredths: r.hundredths, assetsCents: assets.totalCents, echuCents: claims.totals.echuCents };
}

export type TopCreditor = {
  creditor: string; nature: DebtNatureId; natureLabel: string;
  /** Rang commun aux créances du créancier ; "mixte" si elles diffèrent ; null si aucun rang n'est saisi. */
  rank: RankId | "mixte" | null;
  count: number; echuCents: number; aEchoirCents: number; ndCents: number; totalCents: number;
};

/**
 * Dix premiers créanciers du passif exigible (hors charges à payer et factures payées depuis), créances regroupées par
 * nature et par créancier (compte auxiliaire, sinon nom normalisé). Classement : montant dû décroissant, puis nom.
 */
export function topCreditors(claims: Claim[], limit = TOP_CREDITORS): { top: TopCreditor[]; count: number; totalCents: number; topCents: number } {
  const groups = new Map<string, TopCreditor & { ranks: Set<RankId | null> }>();
  for (const c of claims) {
    const e = c.exigibility.kind;
    if (e === "non_exigible" || e === "payee" || c.amountCents <= 0) continue;
    const key = `${c.nature}|${c.auxiliary ?? normalizeName(c.creditor)}`;
    const g = groups.get(key) ?? { creditor: c.creditor, nature: c.nature, natureLabel: c.natureLabel, rank: null, count: 0, echuCents: 0, aEchoirCents: 0, ndCents: 0, totalCents: 0, ranks: new Set() };
    g.count++;
    g.totalCents += c.amountCents;
    if (e === "echu") g.echuCents += c.amountCents;
    else if (e === "semaine" || e === "au_dela") g.aEchoirCents += c.amountCents;
    else g.ndCents += c.amountCents;
    g.ranks.add(c.rank);
    groups.set(key, g);
  }
  const all = [...groups.values()].map(({ ranks, ...g }) => ({ ...g, rank: ranks.size > 1 ? "mixte" as const : [...ranks][0] ?? null }))
    .sort((a, b) => b.totalCents - a.totalCents || a.creditor.localeCompare(b.creditor, "fr"));
  const top = all.slice(0, limit);
  return { top, count: all.length, totalCents: all.reduce((t, g) => t + g.totalCents, 0), topCents: top.reduce((t, g) => t + g.totalCents, 0) };
}

export type AlertLevel = "fort" | "avertissement" | "information";
export type DashboardAlert = { level: AlertLevel; source: string; text: string; target: "fec" | "bank" | "categories" | "aged" | "crisis" | "cash" };
export type AlertInput = {
  fecChecks: FecCheck[] | null;
  fecReason: string | null;
  bankAccounts: { masked: string; warnings: string[]; gaps: { after: string; before: string; businessDays: number }[] }[];
  claims: ClaimsView;
  uncategorized: number | null;
  toReview: number | null;
  plan: { startBelowFloor: boolean; overdraftSaisi: boolean } | null;
};
const LEVEL_ORDER: Record<AlertLevel, number> = { fort: 0, avertissement: 1, information: 2 };
const frDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** Alertes de contrôle des sources du dossier, avertissements forts d'abord. Rien n'est masqué ni résolu ici. */
export function dashboardAlerts(input: AlertInput): DashboardAlert[] {
  const out: DashboardAlert[] = [];
  if (input.fecChecks) {
    for (const c of input.fecChecks) {
      if (c.status === "ok" || c.code === "F09") continue;
      if (c.status === "nd") { out.push({ level: "information", source: `${c.code.startsWith("P") ? "Pennylane" : "FEC"} ${c.code}`, text: `${c.label} : contrôle n.d. — ${c.detail}`, target: "fec" }); continue; }
      out.push({ level: c.severity === "strong" || c.severity === "blocking" ? "fort" : c.severity === "warning" ? "avertissement" : "information", source: `${c.code.startsWith("P") ? "Pennylane" : "FEC"} ${c.code}`, text: c.detail, target: "fec" });
    }
  } else if (input.fecReason) out.push({ level: "information", source: "FEC", text: input.fecReason, target: "fec" });
  for (const a of input.bankAccounts) {
    for (const w of a.warnings) out.push({ level: "avertissement", source: `Relevés ${a.masked}`, text: w, target: "bank" });
    for (const g of a.gaps) out.push({ level: "avertissement", source: `Relevés ${a.masked}`, text: `Trou de ${g.businessDays} jours ouvrés entre le ${frDate(g.after)} et le ${frDate(g.before)}.`, target: "bank" });
  }
  if (input.uncategorized) out.push({ level: "avertissement", source: "Catégories bancaires", text: `${input.uncategorized} flux à catégoriser : ils n’alimentent ni les récurrences ni les encaissements clients.`, target: "categories" });
  if (input.toReview) out.push({ level: "information", source: "Catégories bancaires", text: `${input.toReview} flux à revoir (catégorie proposée avec une confiance faible).`, target: "categories" });
  const claims = input.claims;
  if (claims.kind === "value") {
    if (claims.control.kind === "value" && claims.control.gapCents !== 0) out.push({ level: claims.control.strong ? "fort" : "avertissement", source: "Balance âgée", text: `Écart balance âgée ↔ comptes fournisseurs du FEC : ${formatEuros(claims.control.gapCents)}.`, target: "aged" });
    const nd = claims.claims.filter((c) => c.exigibility.kind === "nd");
    if (nd.length) out.push({ level: "avertissement", source: "Passif", text: `${nd.length} créance${nd.length > 1 ? "s" : ""} sans échéance (${formatEuros(nd.reduce((t, c) => t + c.amountCents, 0))}) : ni échue ni planifiée.`, target: "crisis" });
    if (claims.unranked) out.push({ level: "avertissement", source: "Passif", text: `${claims.unranked} créance${claims.unranked > 1 ? "s" : ""} sans rang : hors de la répartition par rang et du moratoire des chirographaires.`, target: "crisis" });
    for (const w of claims.warnings) out.push({ level: "information", source: "Passif", text: w, target: "crisis" });
  }
  if (input.plan?.startBelowFloor) out.push({ level: "fort", source: "Trésorerie", text: "Le solde de départ est déjà sous le seuil de rupture, avant tout flux.", target: "cash" });
  if (input.plan && !input.plan.overdraftSaisi) out.push({ level: "information", source: "Trésorerie", text: "Découvert autorisé non saisi : la rupture se mesure par rapport à zéro et aucune autorisation non tirée n’est comptée dans l’actif disponible.", target: "cash" });
  return out.map((a, i) => ({ a, i })).sort((x, y) => LEVEL_ORDER[x.a.level] - LEVEL_ORDER[y.a.level] || x.i - y.i).map(({ a }) => a);
}

export const natureLabelOf = (id: DebtNatureId) => DEBT_NATURES.find((n) => n.id === id)!.label;
