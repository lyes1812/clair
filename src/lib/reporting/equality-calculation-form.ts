import { isIsoDate } from "@/lib/dates";
import { EQUALITY_AGES, EQUALITY_CSP, parseCalculationInput, type EqualityAgeBand, type EqualityCalculationInput, type EqualityCalculationRegime, type EqualityPayGroup } from "./equality-calculation";
export const CALCULATION_CSP_LABELS: Record<string, string> = Object.freeze(Object.assign(Object.create(null) as Record<string, string>, { ouvriers: "Ouvriers", employes: "Employés", tam: "Techniciens et agents de maîtrise", cadres: "Ingénieurs et cadres" }));
export const CALCULATION_AGE_LABELS: Record<EqualityAgeBand, string> = Object.freeze(Object.assign(Object.create(null) as Record<EqualityAgeBand, string>, { under30: "Moins de 30 ans", "30-39": "30 à 39 ans", "40-49": "40 à 49 ans", "50plus": "50 ans et plus" }));
export const CALCULATION_MOVEMENT_LABELS: Record<string, string> = { women: "Effectif femmes", men: "Effectif hommes", womenIncreased: "Femmes augmentées hors promotions", menIncreased: "Hommes augmentés hors promotions", womenPromoted: "Femmes promues", menPromoted: "Hommes promus" };
export function calculationGroupLabel(label: string): string {
  const separator = label.lastIndexOf(" · ");
  if (separator >= 0) {
    const category = label.slice(0, separator), age = label.slice(separator + 3);
    return `${CALCULATION_CSP_LABELS[category] ?? category} · ${CALCULATION_AGE_LABELS[age as EqualityAgeBand] ?? age}`;
  }
  return CALCULATION_CSP_LABELS[label] ?? label;
}
export function calculationValue(value: string | number | null): string | number | null { return typeof value === "string" && /^-?\d+\.\d+$/.test(value) ? value.replace(".", ",") : value; }
export class EqualityCalculationFormError extends Error {}
const text = (form: FormData, key: string) => typeof form.get(key) === "string" ? String(form.get(key)).trim() : "";
export function calculationCount(value: string): number | null {
  const normalized = value.trim();
  if (!normalized) return null;
  if (!/^\d{1,8}$/.test(normalized)) throw new EqualityCalculationFormError("Un effectif ou un nombre de bénéficiaires doit être un entier positif ou nul, ou rester vide.");
  const number = Number(normalized);
  if (!Number.isSafeInteger(number)) throw new EqualityCalculationFormError("Nombre hors limites.");
  return number;
}
export function calculationCents(value: string): number | null {
  const normalized = value.trim().replace(/[ \u00a0\u202f]/g, "");
  if (!normalized) return null;
  if (!/^\d{1,13}(?:[,.]\d{1,2})?$/.test(normalized)) throw new EqualityCalculationFormError("Rémunération annuelle invalide : montant positif en euros, avec deux décimales au plus.");
  const [whole, fraction = ""] = normalized.replace(",", ".").split(".");
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new EqualityCalculationFormError("Montant hors limites.");
  return Number(cents);
}
export function calculationEuros(cents: number | null): string {
  if (cents === null) return "";
  const value = BigInt(cents);
  return `${value / 100n},${String(value % 100n).padStart(2, "0")}`;
}
export function emptyCspPayGroups(): EqualityPayGroup[] {
  return EQUALITY_CSP.flatMap(category => EQUALITY_AGES.map(ageBand => ({ category, ageBand, women: null, men: null, womenTotalCents: null, menTotalCents: null })));
}
function payGroups(form: FormData, prefix: string, editableCategory = false): EqualityPayGroup[] {
  const count = calculationCount(text(form, `${prefix}-count`));
  if (count === null || count > 200) throw new EqualityCalculationFormError("Grille de rémunération invalide (200 groupes au plus).");
  return Array.from({ length: count }, (_, i) => {
    const group: EqualityPayGroup = { category: text(form, `${prefix}-${i}-category`), ageBand: text(form, `${prefix}-${i}-ageBand`) as EqualityAgeBand, women: calculationCount(text(form, `${prefix}-${i}-women`)), men: calculationCount(text(form, `${prefix}-${i}-men`)), womenTotalCents: calculationCents(text(form, `${prefix}-${i}-womenTotal`)), menTotalCents: calculationCents(text(form, `${prefix}-${i}-menTotal`)) };
    const hasValue = [group.women, group.men, group.womenTotalCents, group.menTotalCents].some(value => value !== null);
    // Une ligne CSP précomposée à l'écran n'est pas un groupe déclaré. Un
    // groupe déjà sauvegardé reste, même lorsque ses valeurs sont inconnues.
    const declared = text(form, `${prefix}-${i}-persisted`) === "1" || editableCategory && group.category !== "";
    return hasValue || declared ? group : null;
  }).filter((group): group is EqualityPayGroup => group !== null);
}

// L'import ne porte que des agrégats préparés. Le nom de société et les dates
// ne sont jamais devinés depuis un fichier ni repris d'un autre onglet.
export function calculationGroupsCsv(input: string, expected: { companyId: string; from: string; to: string }): { groups: EqualityPayGroup[]; fallbackCspGroups: EqualityPayGroup[]; source: string } {
  if (input.length > 500_000) throw new EqualityCalculationFormError("CSV trop volumineux (500 000 caractères au plus).");
  const text = input.replace(/^\uFEFF/, "");
  const separator = text.slice(0, text.indexOf("\n") < 0 ? undefined : text.indexOf("\n")).includes(";") ? ";" : ",";
  const rows: string[][] = []; let row: string[] = [], cell = "", quoted = false, closed = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) { if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (char === '"') { quoted = false; closed = true; } else cell += char; continue; }
    if (closed && char !== separator && char !== "\r" && char !== "\n") throw new EqualityCalculationFormError("CSV invalide après un guillemet fermé.");
    if (char === '"') { if (cell) throw new EqualityCalculationFormError("Guillemet CSV invalide."); quoted = true; }
    else if (char === separator) { row.push(cell); cell = ""; closed = false; }
    else if (char === "\r" || char === "\n") { if (char === "\r" && text[i + 1] === "\n") i++; row.push(cell); if (row.some(value => value.trim())) rows.push(row); row = []; cell = ""; closed = false; }
    else cell += char;
    if (rows.length > 401) throw new EqualityCalculationFormError("400 groupes au plus par CSV, repli compris.");
  }
  if (quoted) throw new EqualityCalculationFormError("Guillemet CSV non fermé.");
  row.push(cell); if (row.some(value => value.trim())) rows.push(row);
  const header = "societe;debut;fin;jeu;categorie;age;effectifF;effectifH;remunerationF;remunerationH;source";
  const declaredHeader = rows[0]?.map(value => value.trim()).join(";");
  const columns = declaredHeader === `${header};conserverVide` ? 12 : declaredHeader === header ? 11 : 0;
  if (!columns || rows.length > 401) throw new EqualityCalculationFormError(`En-tête attendu : ${header} (conserverVide facultatif).`);
  const groups: EqualityPayGroup[] = [], fallbackCspGroups: EqualityPayGroup[] = []; const seen = new Set<string>(), sources = new Set<string>();
  for (const [index, r] of rows.slice(1).entries()) {
    if (r.length !== columns || r[0].trim().toLowerCase() !== expected.companyId.toLowerCase() || r[1].trim() !== expected.from || r[2].trim() !== expected.to) throw new EqualityCalculationFormError(`Ligne ${index + 2} : société, période ou colonnes différentes de la campagne affichée.`);
    const set = r[3].trim(), category = r[4].trim(), ageBand = r[5].trim() as EqualityAgeBand, source = r[10].trim();
    const keepEmpty = columns === 12 ? r[11].trim().toLowerCase() : "";
    if (!["", "oui", "1"].includes(keepEmpty)) throw new EqualityCalculationFormError(`Ligne ${index + 2} : conserverVide doit être vide ou valoir oui.`);
    const group = { category, ageBand, women: calculationCount(r[6]), men: calculationCount(r[7]), womenTotalCents: calculationCents(r[8]), menTotalCents: calculationCents(r[9]) };
    const hasValue = [group.women, group.men, group.womenTotalCents, group.menTotalCents].some(value => value !== null);
    if (!hasValue && !keepEmpty) continue;
    if (!["principal", "repli-csp"].includes(set) || !category || category.length > 120 || !EQUALITY_AGES.includes(ageBand) || !source || source.length > 500 || (set === "repli-csp" && !EQUALITY_CSP.includes(category as typeof EQUALITY_CSP[number]))) throw new EqualityCalculationFormError(`Ligne ${index + 2} : jeu, catégorie, tranche d’âge ou source invalide.`);
    const key = `${set}:${category}:${ageBand}`;
    if (seen.has(key)) throw new EqualityCalculationFormError(`Ligne ${index + 2} : groupe en double.`);
    seen.add(key); sources.add(source);
    (set === "principal" ? groups : fallbackCspGroups).push(group);
  }
  if (!groups.length || groups.length > 200 || fallbackCspGroups.length > 200 || sources.size !== 1) throw new EqualityCalculationFormError("Renseigne une grille principale et une référence documentaire commune à l’import (200 groupes par grille au plus).");
  return { groups, fallbackCspGroups, source: [...sources][0] };
}

export function equalityCalculationFromForm(form: FormData, campaign: { regime: EqualityCalculationRegime; from: string; to: string }, companyId: string): { calculation: EqualityCalculationInput; calculationSource: string; calculationDate: string | null } {
  const grouping = text(form, "grouping") || null;
  const csv = text(form, "groupsCsv");
  if (csv && grouping !== "csp" && grouping !== "coefficient") throw new EqualityCalculationFormError("Choisis une méthode de regroupement avant d’importer les groupes CSV.");
  const cse = text(form, "cseConsulted");
  const input: EqualityCalculationInput = {
    version: 1, regime: campaign.regime, preparedDataConfirmed: form.get("preparedDataConfirmed") === "on",
    population: { women: calculationCount(text(form, "populationWomen")), men: calculationCount(text(form, "populationMen")) },
    pay: { grouping: grouping as "csp" | "coefficient" | null, cseConsulted: cse === "yes" ? true : cse === "no" ? false : null, groups: payGroups(form, "pay", grouping === "coefficient"), fallbackCspGroups: payGroups(form, "fallback") },
    raisesSmall: { periodMonths: (text(form, "raisesPeriod") ? Number(text(form, "raisesPeriod")) : null) as 12 | 24 | 36 | null, womenIncreased: calculationCount(text(form, "raisesWomen")), menIncreased: calculationCount(text(form, "raisesMen")) },
    movementGroups: EQUALITY_CSP.map(category => ({ category, women: calculationCount(text(form, `move-${category}-women`)), men: calculationCount(text(form, `move-${category}-men`)), womenIncreased: calculationCount(text(form, `move-${category}-womenIncreased`)), menIncreased: calculationCount(text(form, `move-${category}-menIncreased`)), womenPromoted: calculationCount(text(form, `move-${category}-womenPromoted`)), menPromoted: calculationCount(text(form, `move-${category}-menPromoted`)) })),
    maternity: { eligibleReturns: calculationCount(text(form, "maternityEligible")), increasedReturns: calculationCount(text(form, "maternityIncreased")) },
    topTen: { women: calculationCount(text(form, "topWomen")), men: calculationCount(text(form, "topMen")), selectionReviewed: form.get("selectionReviewed") === "on" },
  };
  let calculationSource = text(form, "calculationSource");
  if (csv) {
    const imported = calculationGroupsCsv(csv, { companyId, from: campaign.from, to: campaign.to });
    if (calculationSource && calculationSource !== imported.source) throw new EqualityCalculationFormError("La référence du CSV diffère du dossier justificatif saisi. Utilise une référence commune.");
    input.pay.groups = imported.groups; input.pay.fallbackCspGroups = imported.fallbackCspGroups; calculationSource = imported.source;
  }
  const calculationDate = text(form, "calculationDate") || null;
  if (calculationSource.length > 500 || calculationDate && !isIsoDate(calculationDate)) throw new EqualityCalculationFormError("Référence ou date du dossier justificatif invalide.");
  const calculation = parseCalculationInput(input);
  if (!calculation) throw new EqualityCalculationFormError("Vérifie les groupes, les effectifs et les rémunérations. Une case vide reste inconnue ; un zéro doit être explicite.");
  if (calculation.preparedDataConfirmed && (!calculationSource || !calculationDate)) throw new EqualityCalculationFormError("La préparation confirmée exige une référence documentaire et sa date.");
  return { calculation, calculationSource, calculationDate };
}
