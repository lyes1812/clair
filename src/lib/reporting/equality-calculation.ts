import { z } from "zod";

/** Méthode Index actuelle, annexes I/II et aide officielle Égapro (21/11/2026).
 * Les montants sont des sommes de rémunérations ANNUELLES reconstituées en ETP,
 * préparées selon les exclusions réglementaires. Aucun brut PayFit n'est converti ici.
 */
export const EQUALITY_CALCULATION_SOURCE = "https://egapro.travail.gouv.fr/aide-index";
export const EQUALITY_CALCULATION_REGIMES = ["50-250", "over-250"] as const;
export type EqualityCalculationRegime = typeof EQUALITY_CALCULATION_REGIMES[number];
export const EQUALITY_CSP = ["ouvriers", "employes", "tam", "cadres"] as const;
export type EqualityCsp = typeof EQUALITY_CSP[number];
export const EQUALITY_AGES = ["under30", "30-39", "40-49", "50plus"] as const;
export type EqualityAgeBand = typeof EQUALITY_AGES[number];
export type EqualityPayGroup = {
  category: string; ageBand: EqualityAgeBand;
  women: number | null; men: number | null;
  womenTotalCents: number | null; menTotalCents: number | null;
};
export type EqualityMovementGroup = {
  category: EqualityCsp; women: number | null; men: number | null;
  womenIncreased: number | null; menIncreased: number | null;
  womenPromoted: number | null; menPromoted: number | null;
};
export type EqualityCalculationInput = {
  version: 1; regime: EqualityCalculationRegime;
  preparedDataConfirmed: boolean;
  population: { women: number | null; men: number | null };
  pay: { grouping: "csp" | "coefficient" | null; cseConsulted: boolean | null; groups: EqualityPayGroup[]; fallbackCspGroups: EqualityPayGroup[] };
  raisesSmall: { periodMonths: 12 | 24 | 36 | null; womenIncreased: number | null; menIncreased: number | null };
  movementGroups: EqualityMovementGroup[];
  maternity: { eligibleReturns: number | null; increasedReturns: number | null };
  topTen: { women: number | null; men: number | null; selectionReviewed: boolean };
};
export type EqualityCalculationStatus = "value" | "not-calculable" | "blocked";
export type EqualityCalculationMetric = { key: string; label: string; value: string | number | null; unit?: string };
export type EqualityGroupTrace = {
  key: string; label: string; included: boolean; reason: string | null;
  women: number | null; men: number | null;
  rawGap: string | null; adjustedGap: string | null;
  weightNumerator: number | null; weightDenominator: number | null;
};
export type EqualityIndicatorCalculation = {
  id: "pay" | "raises" | "promotions" | "maternity" | "top-ten";
  label: string; status: EqualityCalculationStatus; points: number | null; maximum: number;
  value: string | null; unit: string; reason: string | null;
  catchUpApplied: boolean; metrics: EqualityCalculationMetric[]; groups: EqualityGroupTrace[];
};
export type EqualityCalculationResult = {
  status: EqualityCalculationStatus; score: number | null; points: number | null;
  calculableMaximum: number | null; reason: string | null;
  indicators: EqualityIndicatorCalculation[]; warnings: string[]; source: string;
};

const integer = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const nullableInteger = integer.nullable();
const sexCounts = z.object({ women: nullableInteger, men: nullableInteger }).strict();
const payGroupSchema = z.object({ category: z.string().trim().min(1).max(80), ageBand: z.enum(EQUALITY_AGES), women: nullableInteger, men: nullableInteger, womenTotalCents: nullableInteger, menTotalCents: nullableInteger }).strict();
const movementGroupSchema = z.object({ category: z.enum(EQUALITY_CSP), women: nullableInteger, men: nullableInteger, womenIncreased: nullableInteger, menIncreased: nullableInteger, womenPromoted: nullableInteger, menPromoted: nullableInteger }).strict();
const calculationSchema = z.object({
  version: z.literal(1), regime: z.enum(EQUALITY_CALCULATION_REGIMES), preparedDataConfirmed: z.boolean(), population: sexCounts,
  pay: z.object({ grouping: z.enum(["csp", "coefficient"]).nullable(), cseConsulted: z.boolean().nullable(), groups: z.array(payGroupSchema).max(256), fallbackCspGroups: z.array(payGroupSchema).max(256) }).strict(),
  raisesSmall: z.object({ periodMonths: z.union([z.literal(12), z.literal(24), z.literal(36)]).nullable(), womenIncreased: nullableInteger, menIncreased: nullableInteger }).strict(),
  movementGroups: z.array(movementGroupSchema).max(4),
  maternity: z.object({ eligibleReturns: nullableInteger, increasedReturns: nullableInteger }).strict(),
  topTen: z.object({ women: nullableInteger, men: nullableInteger, selectionReviewed: z.boolean() }).strict(),
}).strict();

const greater = (n: number | null, maximum: number | null) => n !== null && maximum !== null && n > maximum;
export function parseCalculationInput(value: unknown): EqualityCalculationInput | null {
  const parsed = calculationSchema.safeParse(value);
  if (!parsed.success) return null;
  const input = parsed.data;
  const { women, men } = input.population;
  if (women !== null && men !== null && BigInt(women) + BigInt(men) > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  for (const [groups, csp] of [[input.pay.groups, input.pay.grouping === "csp"], [input.pay.fallbackCspGroups, true]] as const) {
    const seen = new Set<string>();
    for (const group of groups) {
      const key = `${group.category}\u0000${group.ageBand}`;
      if (seen.has(key) || csp && !(EQUALITY_CSP as readonly string[]).includes(group.category)) return null;
      seen.add(key);
      if (group.women === 0 && group.womenTotalCents !== null && group.womenTotalCents !== 0 || group.men === 0 && group.menTotalCents !== null && group.menTotalCents !== 0) return null;
    }
  }
  const seenMovements = new Set<string>();
  for (const group of input.movementGroups) {
    if (seenMovements.has(group.category)) return null;
    seenMovements.add(group.category);
    if (greater(group.womenIncreased, group.women) || greater(group.womenPromoted, group.women) || greater(group.menIncreased, group.men) || greater(group.menPromoted, group.men)) return null;
  }
  if (greater(input.raisesSmall.womenIncreased, women) || greater(input.raisesSmall.menIncreased, men)) return null;
  // Les retours maternité ont leur propre population : une absence de plus de
  // six mois exclut des autres indicateurs, mais pas nécessairement de celui-ci.
  if (greater(input.maternity.increasedReturns, input.maternity.eligibleReturns)) return null;
  if (greater(input.topTen.women, women) || greater(input.topTen.men, men) || input.topTen.women !== null && input.topTen.women > 10 || input.topTen.men !== null && input.topTen.men > 10) return null;
  if (input.topTen.women !== null && input.topTen.men !== null && input.topTen.women + input.topTen.men > 10) return null;
  return input;
}

export function emptyCalculationInput(regime: EqualityCalculationRegime): EqualityCalculationInput {
  return { version: 1, regime, preparedDataConfirmed: false, population: { women: null, men: null },
    pay: { grouping: null, cseConsulted: null, groups: [], fallbackCspGroups: [] },
    raisesSmall: { periodMonths: null, womenIncreased: null, menIncreased: null }, movementGroups: [],
    maternity: { eligibleReturns: null, increasedReturns: null }, topTen: { women: null, men: null, selectionReviewed: false } };
}

// Fractions réduites : aucun écart intermédiaire n'est arrondi avant pondération.
// Les seuls nombres retournés sont des comptes/points entiers ; les écarts sont
// des chaînes décimales exactes après l'arrondi réglementaire à une décimale.
type Rational = { n: bigint; d: bigint };
const absolute = (n: bigint) => n < 0n ? -n : n;
function gcd(a: bigint, b: bigint): bigint { let x = absolute(a), y = absolute(b); while (y) { const r = x % y; x = y; y = r; } return x || 1n; }
function fraction(n: bigint, d = 1n): Rational {
  if (d === 0n) throw new Error("Dénominateur nul");
  const sign = d < 0n ? -1n : 1n, div = gcd(n, d);
  return { n: n / div * sign, d: absolute(d) / div };
}
const add = (a: Rational, b: Rational) => fraction(a.n * b.d + b.n * a.d, a.d * b.d);
const multiply = (a: Rational, b: Rational) => fraction(a.n * b.n, a.d * b.d);
const absFraction = (a: Rational) => ({ n: absolute(a.n), d: a.d });
const signOf = (a: Rational) => a.n === 0n ? 0 : a.n > 0n ? 1 : -1;
function rounded(a: Rational, scale: bigint): bigint {
  const q = (absolute(a.n) * scale * 2n + a.d) / (a.d * 2n);
  return a.n < 0n ? -q : q;
}
function decimal(a: Rational): string {
  const q = rounded(a, 10n), positive = absolute(q);
  return `${q < 0n ? "-" : ""}${positive / 10n}.${positive % 10n}`;
}
const exactFraction = (a: Rational) => `${a.n}/${a.d}`;
const metric = (key: string, label: string, value: string | number | null, unit?: string): EqualityCalculationMetric => ({ key, label, value, ...(unit ? { unit } : {}) });
const LABELS = { pay: "Écart de rémunération", raises: "Écart de taux d’augmentations", promotions: "Écart de taux de promotions", maternity: "Augmentations au retour de congé maternité", "top-ten": "Sexe sous-représenté parmi les dix plus hautes rémunérations" } as const;
function result(id: EqualityIndicatorCalculation["id"], maximum: number, status: EqualityCalculationStatus, reason: string | null = null): EqualityIndicatorCalculation {
  return { id, label: LABELS[id], maximum, status, points: null, value: null, unit: id === "pay" ? "%" : "points de %", reason, catchUpApplied: false, metrics: [], groups: [] };
}
function population(input: EqualityCalculationInput): { women: number; men: number; total: number } | null {
  const { women, men } = input.population;
  return women === null || men === null ? null : { women, men, total: women + men };
}
const groupingTotal = (groups: readonly { women: number | null; men: number | null }[], sex: "women" | "men") => groups.reduce((total, group) => total + BigInt(group[sex] ?? 0), 0n);
function groupCoverage(groups: readonly { women: number | null; men: number | null }[], pop: NonNullable<ReturnType<typeof population>>): string | null {
  if (groups.some(group => group.women === null || group.men === null)) return "Effectifs de groupe incomplets : les valeurs absentes ne sont pas assimilées à zéro.";
  if (groupingTotal(groups, "women") !== BigInt(pop.women) || groupingTotal(groups, "men") !== BigInt(pop.men)) return "Les groupes doivent couvrir exactement toute la population annuelle éligible, pour chaque sexe.";
  return null;
}
const PAY_POINTS = [40, 39, 38, 37, 36, 35, 34, 33, 31, 29, 27, 25, 23, 21, 19, 17, 14, 11, 8, 5, 2, 0];
const payPoints = (gapTenths: bigint) => gapTenths === 0n ? 40 : gapTenths > 200n ? 0 : PAY_POINTS[Number((gapTenths + 9n) / 10n)];
const ratePoints = (gapTenths: bigint, maximum: 15 | 20 | 35) => gapTenths <= 20n ? maximum : gapTenths <= 50n ? maximum === 35 ? 25 : 10 : gapTenths <= 100n ? maximum === 35 ? 15 : 5 : 0;

function payIndicator(input: EqualityCalculationInput): { indicator: EqualityIndicatorCalculation; gap: Rational | null } {
  const indicator = result("pay", 40, "blocked"), pop = population(input);
  const done = (status: EqualityCalculationStatus, reason: string | null, gap: Rational | null = null) => { indicator.status = status; indicator.reason = reason; return { indicator, gap }; };
  if (!pop) return done("blocked", "Renseigne les effectifs annuels éligibles de femmes et d’hommes.");
  if (!pop.total) return done("not-calculable", "Aucun salarié dans la population annuelle éligible.");
  if (!input.pay.grouping) return done("blocked", "Choisis explicitement la méthode de regroupement des postes équivalents.");
  if (input.pay.grouping === "coefficient" && input.pay.cseConsulted !== true) return done("blocked", "La consultation du CSE sur la méthode de regroupement par niveau ou coefficient doit être documentée.");
  let groups = input.pay.groups, grouping = input.pay.grouping;
  const initialCoverage = groupCoverage(groups, pop);
  if (initialCoverage) return done("blocked", initialCoverage);
  let kept = groups.filter(group => group.women! >= 3 && group.men! >= 3);
  let retained = kept.reduce((n, group) => n + group.women! + group.men!, 0);
  if (BigInt(retained) * 5n < BigInt(pop.total) * 2n && grouping === "coefficient") {
    groups = input.pay.fallbackCspGroups; grouping = "csp";
    const fallbackCoverage = groupCoverage(groups, pop);
    if (fallbackCoverage) return done("blocked", "Le regroupement par coefficient ne couvre pas 40 % de l’effectif : renseigne le repli obligatoire par catégories socioprofessionnelles. " + fallbackCoverage);
    kept = groups.filter(group => group.women! >= 3 && group.men! >= 3);
    retained = kept.reduce((n, group) => n + group.women! + group.men!, 0);
    indicator.metrics.push(metric("fallback-csp", "Méthode retenue après repli", "Catégories socioprofessionnelles"));
  }
  indicator.metrics.push(metric("retained", "Effectif retenu", retained, "salariés"), metric("population", "Population annuelle éligible", pop.total, "salariés"), metric("threshold", "Seuil de pertinence par groupe", grouping === "csp" ? 5 : 2, "points de %"));
  const threshold = grouping === "csp" ? 5n : 2n;
  const enoughCoverage = BigInt(retained) * 5n >= BigInt(pop.total) * 2n;
  let gap = fraction(0n);
  for (const group of groups) {
    const included = group.women! >= 3 && group.men! >= 3;
    const trace: EqualityGroupTrace = { key: `${group.category}:${group.ageBand}`, label: `${group.category} · ${group.ageBand}`, women: group.women, men: group.men, included,
      reason: included ? null : "Moins de trois femmes ou de trois hommes.", rawGap: null, adjustedGap: null, weightNumerator: included ? group.women! + group.men! : null, weightDenominator: included ? retained : null };
    indicator.groups.push(trace);
    if (!included || !enoughCoverage) continue;
    if (group.womenTotalCents === null || group.menTotalCents === null) return done("blocked", "Rémunérations annuelles ETP manquantes pour un groupe retenu.");
    if (group.menTotalCents === 0) return done("blocked", "La rémunération moyenne des hommes est nulle dans un groupe retenu : l’écart ne peut pas être divisé par zéro.");
    const raw = fraction((BigInt(group.menTotalCents) * BigInt(group.women!) - BigInt(group.womenTotalCents) * BigInt(group.men!)) * 100n, BigInt(group.menTotalCents) * BigInt(group.women!));
    const magnitude = absolute(raw.n) > threshold * raw.d ? fraction(absolute(raw.n) - threshold * raw.d, raw.d) : fraction(0n);
    const adjusted = raw.n < 0n ? fraction(-magnitude.n, magnitude.d) : magnitude;
    trace.rawGap = decimal(raw); trace.adjustedGap = decimal(adjusted);
    if (retained) gap = add(gap, multiply(adjusted, fraction(BigInt(group.women! + group.men!), BigInt(retained))));
  }
  if (!enoughCoverage) return done("not-calculable", "Les groupes comprenant au moins trois femmes et trois hommes couvrent moins de 40 % de la population annuelle éligible.");
  const final = absFraction(gap);
  indicator.points = payPoints(rounded(final, 10n)); indicator.value = decimal(final);
  indicator.metrics.push(metric("signed-gap", "Écart signé pondéré H − F", decimal(gap), "%"), metric("exact-gap", "Fraction signée exacte avant arrondi", exactFraction(gap), "%"));
  return done("value", null, gap);
}

function applyCatchUp(indicator: EqualityIndicatorCalculation, signedGap: Rational, pay: ReturnType<typeof payIndicator>) {
  if (indicator.points === indicator.maximum) return indicator;
  if (pay.indicator.status === "blocked") {
    indicator.metrics.push(metric("points-before-catch-up", "Points hors éventuelle mesure de rattrapage", indicator.points));
    indicator.status = "blocked"; indicator.points = null; indicator.reason = "Le rattrapage ne peut pas être vérifié tant que l’indicateur d’écart de rémunération reste incomplet.";
    return indicator;
  }
  if (pay.indicator.status === "value" && pay.indicator.points! < 40 && pay.gap && signOf(pay.gap) * signOf(signedGap) < 0) {
    indicator.metrics.push(metric("points-before-catch-up", "Points avant mesure de rattrapage", indicator.points));
    indicator.points = indicator.maximum; indicator.catchUpApplied = true;
  }
  return indicator;
}

function smallRaises(input: EqualityCalculationInput, pay: ReturnType<typeof payIndicator>): EqualityIndicatorCalculation {
  const indicator = result("raises", 35, "blocked"), pop = population(input);
  if (!pop) { indicator.reason = "Renseigne les effectifs annuels éligibles de femmes et d’hommes."; return indicator; }
  if (pop.women < 5 || pop.men < 5) { indicator.status = "not-calculable"; indicator.reason = "La population annuelle éligible ne comprend pas au moins cinq femmes et cinq hommes."; return indicator; }
  const raises = input.raisesSmall;
  if (raises.periodMonths === null) { indicator.reason = "Choisis une période de 12, 24 ou 36 mois pour les augmentations."; return indicator; }
  if (raises.womenIncreased === null || raises.menIncreased === null) { indicator.reason = "Renseigne le nombre de femmes et d’hommes augmentés au moins une fois sur la période choisie."; return indicator; }
  if (!raises.womenIncreased && !raises.menIncreased) { indicator.status = "not-calculable"; indicator.reason = "Aucune augmentation individuelle sur la période de référence choisie."; return indicator; }
  const gap = fraction((BigInt(raises.menIncreased) * BigInt(pop.women) - BigInt(raises.womenIncreased) * BigInt(pop.men)) * 100n, BigInt(pop.men) * BigInt(pop.women));
  const equivalent = multiply(absFraction(gap), fraction(BigInt(Math.min(pop.women, pop.men)), 100n));
  indicator.status = "value"; indicator.value = decimal(absFraction(gap));
  indicator.points = Math.max(ratePoints(rounded(absFraction(gap), 10n), 35), ratePoints(rounded(equivalent, 10n), 35));
  indicator.metrics.push(metric("period", "Fenêtre des bénéficiaires uniques", raises.periodMonths, "mois"), metric("women-raised", "Femmes augmentées", raises.womenIncreased), metric("men-raised", "Hommes augmentés", raises.menIncreased),
    metric("equivalent-count", "Écart en nombre équivalent de salariés", decimal(equivalent), "salariés"), metric("signed-gap", "Écart signé H − F", decimal(gap), "points de %"), metric("denominator", "Dénominateurs", "Population annuelle, même pour une fenêtre de 24 ou 36 mois"));
  return applyCatchUp(indicator, gap, pay);
}

function largeMovement(input: EqualityCalculationInput, id: "raises" | "promotions", pay: ReturnType<typeof payIndicator>): EqualityIndicatorCalculation {
  const maximum = id === "raises" ? 20 : 15, indicator = result(id, maximum, "blocked"), pop = population(input);
  if (!pop) { indicator.reason = "Renseigne les effectifs annuels éligibles de femmes et d’hommes."; return indicator; }
  if (!pop.total) { indicator.status = "not-calculable"; indicator.reason = "Aucun salarié dans la population annuelle éligible."; return indicator; }
  const groups = input.movementGroups, coverage = groupCoverage(groups, pop);
  if (coverage) { indicator.reason = coverage; return indicator; }
  const kept = groups.filter(group => group.women! >= 10 && group.men! >= 10), retained = kept.reduce((sum, group) => sum + group.women! + group.men!, 0);
  for (const group of groups) indicator.groups.push({ key: group.category, label: group.category, women: group.women, men: group.men, included: kept.includes(group), reason: kept.includes(group) ? null : "Moins de dix femmes ou de dix hommes.", rawGap: null, adjustedGap: null, weightNumerator: kept.includes(group) ? group.women! + group.men! : null, weightDenominator: kept.includes(group) ? retained : null });
  indicator.metrics.push(metric("retained", "Effectif des CSP retenues", retained, "salariés"), metric("population", "Population annuelle éligible", pop.total, "salariés"));
  if (BigInt(retained) * 5n < BigInt(pop.total) * 2n) { indicator.status = "not-calculable"; indicator.reason = "Les CSP comprenant au moins dix femmes et dix hommes couvrent moins de 40 % de la population annuelle éligible."; return indicator; }
  const womenKey = id === "raises" ? "womenIncreased" : "womenPromoted", menKey = id === "raises" ? "menIncreased" : "menPromoted";
  const eventKnownSomewhere = groups.some(group => (group[womenKey] ?? 0) > 0 || (group[menKey] ?? 0) > 0);
  const allEventsKnown = groups.every(group => group[womenKey] !== null && group[menKey] !== null);
  if (!eventKnownSomewhere && !allEventsKnown) { indicator.reason = "Le nombre de bénéficiaires manque : l’absence d’augmentation ou de promotion n’est pas établie."; return indicator; }
  if (!eventKnownSomewhere) { indicator.status = "not-calculable"; indicator.reason = id === "raises" ? "Aucune augmentation individuelle hors promotion dans la population annuelle éligible." : "Aucune promotion dans la population annuelle éligible."; return indicator; }
  if (kept.some(group => group[womenKey] === null || group[menKey] === null)) { indicator.reason = "Bénéficiaires manquants dans une CSP retenue."; return indicator; }
  let gap = fraction(0n);
  for (const group of kept) {
    const raw = fraction((BigInt(group[menKey]!) * BigInt(group.women!) - BigInt(group[womenKey]!) * BigInt(group.men!)) * 100n, BigInt(group.men!) * BigInt(group.women!));
    gap = add(gap, multiply(raw, fraction(BigInt(group.women! + group.men!), BigInt(retained))));
    indicator.groups.find(trace => trace.key === group.category)!.rawGap = decimal(raw);
  }
  indicator.status = "value"; indicator.value = decimal(absFraction(gap)); indicator.points = ratePoints(rounded(absFraction(gap), 10n), maximum);
  indicator.metrics.push(metric("signed-gap", "Écart signé pondéré H − F", decimal(gap), "points de %"), metric("exact-gap", "Fraction signée exacte avant arrondi", exactFraction(gap), "points de %"));
  return applyCatchUp(indicator, gap, pay);
}

function maternityIndicator(input: EqualityCalculationInput): EqualityIndicatorCalculation {
  const indicator = result("maternity", 15, "blocked"); indicator.unit = "retours éligibles augmentés";
  const { eligibleReturns, increasedReturns } = input.maternity;
  if (eligibleReturns === null) { indicator.reason = "Renseigne le nombre de retours éligibles : retours pendant la période et augmentations intervenues pendant le congé."; return indicator; }
  if (!eligibleReturns) { indicator.status = "not-calculable"; indicator.reason = "Aucun retour maternité ou adoption éligible à cet indicateur sur la période."; return indicator; }
  if (increasedReturns === null) { indicator.reason = "Renseigne le nombre de retours éligibles ayant bénéficié de l’augmentation requise."; return indicator; }
  indicator.status = "value"; indicator.value = `${increasedReturns}/${eligibleReturns}`; indicator.points = increasedReturns === eligibleReturns ? 15 : 0;
  indicator.metrics.push(metric("eligible-returns", "Retours éligibles", eligibleReturns), metric("increased-returns", "Retours augmentés", increasedReturns), metric("comparison", "Condition exacte", "15 points uniquement si tous les retours éligibles ont bénéficié de l’augmentation ; aucun arrondi du taux."));
  return indicator;
}
function topTenIndicator(input: EqualityCalculationInput): EqualityIndicatorCalculation {
  const indicator = result("top-ten", 10, "blocked"); indicator.unit = "salariés du sexe sous-représenté";
  const { women, men, selectionReviewed } = input.topTen;
  if (!selectionReviewed) { indicator.reason = "La sélection des dix plus hautes rémunérations, y compris les éventuels ex æquo, doit être vérifiée et documentée."; return indicator; }
  if (women === null || men === null || women + men !== 10) { indicator.reason = "Le précomptage doit porter sur exactement dix salariés, femmes et hommes renseignés."; return indicator; }
  const least = Math.min(women, men);
  indicator.status = "value"; indicator.value = String(least); indicator.points = least >= 4 ? 10 : least >= 2 ? 5 : 0;
  indicator.metrics.push(metric("women", "Femmes dans le top 10", women), metric("men", "Hommes dans le top 10", men));
  return indicator;
}

export function equalityNormalizedScore(points: number, calculableMaximum: number): number | null {
  if (!Number.isSafeInteger(points) || !Number.isSafeInteger(calculableMaximum) || points < 0 || points > calculableMaximum || calculableMaximum < 75 || calculableMaximum > 100) return null;
  return Number(rounded(fraction(BigInt(points) * 100n, BigInt(calculableMaximum)), 1n));
}

export function computeEqualityIndex(raw: EqualityCalculationInput): EqualityCalculationResult {
  const input = parseCalculationInput(raw);
  const regime = input?.regime ?? (raw?.regime === "over-250" ? "over-250" : "50-250");
  const definitions: [EqualityIndicatorCalculation["id"], number][] = [["pay", 40], ["raises", regime === "50-250" ? 35 : 20], ...(regime === "over-250" ? [["promotions", 15] as ["promotions", number]] : []), ["maternity", 15], ["top-ten", 10]];
  if (!input || !input.preparedDataConfirmed) {
    const reason = !input ? "Données de calcul invalides ou incohérentes : vérifie les effectifs, catégories, montants et doublons." : "Confirme la préparation réglementaire des données : population éligible, rémunérations annuelles ETP, exclusions et période de référence.";
    return { status: "blocked", score: null, points: null, calculableMaximum: null, reason, indicators: definitions.map(([id, maximum]) => result(id, maximum, "blocked", reason)), warnings: [], source: EQUALITY_CALCULATION_SOURCE };
  }
  const pay = payIndicator(input);
  const indicators = [pay.indicator, input.regime === "50-250" ? smallRaises(input, pay) : largeMovement(input, "raises", pay), ...(input.regime === "over-250" ? [largeMovement(input, "promotions", pay)] : []), maternityIndicator(input), topTenIndicator(input)];
  if (indicators.some(indicator => indicator.status === "blocked")) return { status: "blocked", score: null, points: null, calculableMaximum: null, reason: "Des données ou contrôles restent à compléter ; l’Index global n’est pas calculé.", indicators, warnings: [], source: EQUALITY_CALCULATION_SOURCE };
  const calculable = indicators.filter(indicator => indicator.status === "value"), calculableMaximum = calculable.reduce((sum, indicator) => sum + indicator.maximum, 0), points = calculable.reduce((sum, indicator) => sum + indicator.points!, 0);
  if (calculableMaximum < 75) return { status: "not-calculable", score: null, points, calculableMaximum, reason: "Le maximum des indicateurs calculables est inférieur à 75 points ; aucun Index global n’est calculable.", indicators, warnings: [], source: EQUALITY_CALCULATION_SOURCE };
  return { status: "value", score: equalityNormalizedScore(points, calculableMaximum), points, calculableMaximum, reason: null, indicators, warnings: [], source: EQUALITY_CALCULATION_SOURCE };
}
