import { activeSync } from "@/lib/connectors/sync";
import { monthBounds } from "@/lib/connectors/months";
import { settingValue } from "@/lib/croisee/settings-format";
import { safeSum, type ComplementTable } from "@/lib/croisee/complements-model";
import type { ExportCell } from "@/lib/export/xlsx";
import type { RhPayslipField, RhPayslipScan } from "@/lib/payroll/rh-payslips";
import type { CounterObservation, PrintedCounters, SeniorityDurationObservation } from "@/lib/payroll/rh-payslip-supplements";
import { loadRhPayslipScan } from "@/lib/payroll/rh-payslips-store";
import type { CounterUnitsDocument } from "@/lib/payroll/counter-unit-settings";
import { loadCounterUnits } from "@/lib/payroll/counter-unit-settings-store";
import { COUNTER_TOTAL_UNIT_LABELS, counterUnitProvenance, resolveCounterForMonth } from "@/lib/payroll/counter-unit-resolution";
import type { CroiseeContext } from "./context";

const nd = (reason: string): ExportCell => ({ nd: reason });
const column = (label: string, kind: ComplementTable["columns"][number]["kind"] = "text") => ({ label, kind });
const SOURCE = "Bulletins PayFit de la société sélectionnée, lecture auxiliaire liée à la paie active";
const unavailable = (reason: string): ComplementTable[] => [{ id: "payslip-complements", title: "Données complémentaires des bulletins PayFit", columns: [column("Observation")], rows: [], reason, source: SOURCE, definition: "Aucun remplacement de la paie, aucune ancienne lecture substituée, aucune valeur absente assimilée à zéro." }];

type NumericField = Exclude<RhPayslipField, "seniorityDate">;
type RecordRow = RhPayslipScan["records"][number];
type Input = { scan: RhPayslipScan; chapter: string; months: string[]; canEdit: boolean; threshold: number | null; counterUnits?: CounterUnitsDocument | null; counterUnitsError?: string | null };
type DayBasis = "jours-ouvres" | "jours-ouvrables" | "jours-non-precises";
const BALANCES: readonly NumericField[] = ["cpNBalanceDays4", "cpN1BalanceDays4", "rttBalanceDays4"];
const dayBasis = (record: RecordRow, field: NumericField): DayBasis => record.fields[field]?.dayBasis ?? "jours-non-precises";
const DAY_LABELS: Record<DayBasis, string> = { "jours-ouvres": "Jours ouvrés", "jours-ouvrables": "Jours ouvrables", "jours-non-precises": "Convention de jours non précisée" };
type CounterKey = keyof PrintedCounters;
const COUNTER_KEYS: Record<string, CounterKey> = { cpNBalanceDays4: "cpN", cpN1BalanceDays4: "cpN1", rttBalanceDays4: "rtt" };
const COUNTER_LABELS: Record<CounterKey, string> = { cpN: "Congés payés N", cpN1: "Congés payés N−1", rtt: "RTT" };
// Un compteur peut être porté au niveau de la personne et répété sur ses deux
// contrats. Sans preuve du périmètre du compteur, aucun des deux n'est retenu.
// La copie garde le scan inchangé et couvre tous les mois avant confidentialité.
function uniquePersonStocks(scan: RhPayslipScan): RhPayslipScan {
  const counts = new Map<string, number>();
  for (const record of scan.records) { const key = `${record.month}|${record.collaboratorId}`; counts.set(key, (counts.get(key) ?? 0) + 1); }
  return { ...scan, records: scan.records.map(record => {
    const duplicated = counts.get(`${record.month}|${record.collaboratorId}`)! > 1;
    if (!duplicated && record.counters === undefined) return record;
    const fields = { ...record.fields };
    // La lecture précise du compteur prévaut sur son ancien champ en jours.
    // Une unité inconnue ne conserve jamais une ancienne valeur qualifiée jours.
    for (const field of BALANCES) {
      const found = record.counters?.[COUNTER_KEYS[field]];
      if (!found) continue;
      fields[field] = found.status === "value" && found.unit === "days" && found.dayBasis
        ? { status: "value", value: found.value4, code: "explicit-value", page: found.page, line: found.line, dayBasis: found.dayBasis }
        : { status: found.status === "missing" ? "missing" : "review", value: null, code: found.status === "missing" ? "not-present" : found.status === "review" ? found.code : "unit-unconfirmed", page: found.page, line: found.line };
    }
    if (!duplicated) return { ...record, fields };
    for (const field of BALANCES) fields[field] = { ...fields[field], status: "review", value: null, code: "multiple-payslips" };
    const counters = record.counters && Object.fromEntries(Object.entries(record.counters).map(([key, value]) => [key, { ...value, status: "review", value4: null, code: "multiple-payslips" }])) as PrintedCounters | undefined;
    const seniorityDuration = record.seniorityDuration && { ...record.seniorityDuration, status: "review" as const, years: null, months: null, days: null, code: "multiple-payslips" as const };
    return { ...record, fields, ...(counters ? { counters } : {}), ...(seniorityDuration ? { seniorityDuration } : {}) };
  }) };
}
const numericValue = (record: RecordRow, field: NumericField): number | null => {
  const found = record.fields[field];
  return record.pdfHash && found?.status === "value" && typeof found.value === "number" && Number.isSafeInteger(found.value) ? found.value : null;
};
const coverage = (records: RecordRow[], field: NumericField) => {
  const values = records.flatMap(record => { const value = numericValue(record, field); return value === null ? [] : [value]; });
  return { available: records.length, read: records.filter(record => record.pdfHash !== null).length, known: values.length, sum: values.length ? safeSum(values) : null };
};
// Vérification avant tout filtre temporel : les sommes de deux périodes ne
// doivent pas permettre de retrouver un petit groupe de bulletins renseignés,
// illisibles ou sans ce champ. Les identifiants ne quittent pas ce calcul.
function privacyReason(scan: RhPayslipScan, field: NumericField, canEdit: boolean, threshold: number | null): string | null {
  if (canEdit) return null;
  if (threshold === null) return "Seuil de confidentialité non défini.";
  for (const month of new Set(scan.records.map(record => record.month))) {
    const records = scan.records.filter(record => record.month === month);
    const groups = [
      records.filter(record => numericValue(record, field) !== null),
      records.filter(record => numericValue(record, field) === null),
      records.filter(record => record.pdfHash !== null),
      records.filter(record => record.pdfHash === null),
    ];
    if (BALANCES.includes(field)) for (const basis of Object.keys(DAY_LABELS) as DayBasis[]) {
      const byBasis = records.filter(record => dayBasis(record, field) === basis);
      groups.push(byBasis, byBasis.filter(record => numericValue(record, field) !== null), byBasis.filter(record => numericValue(record, field) === null));
    }
    if (groups.some(group => { const count = new Set(group.map(record => record.collaboratorId)).size; return count > 0 && count < threshold; }))
      return "Indicateur masqué sur toutes les périodes pour empêcher de déduire un petit groupe depuis les valeurs ou leur couverture.";
  }
  return null;
}
const supported = (scan: RhPayslipScan, month: string) => scan.closedMonths.includes(month) && !scan.unavailableMonths.includes(month) && month >= scan.from && month <= scan.to;
const incomplete = "Sommes des seules valeurs explicites lues : elles ne constituent pas un total complet de la société. Un champ absent ou ambigu reste non renseigné ; aucun montant n’est ajouté à la masse salariale.";
const knownCounter = (record: RecordRow, key: CounterKey): CounterObservation | null => {
  const found = record.counters?.[key];
  return record.pdfHash && found?.status === "value" && found.value4 !== null && Number.isSafeInteger(found.value4) ? found : null;
};
const knownDuration = (record: RecordRow): SeniorityDurationObservation | null => {
  const found = record.seniorityDuration;
  return record.pdfHash && found?.status === "value" && [found.years, found.months, found.days].some(value => value !== null) ? found : null;
};
const people = (records: RecordRow[]) => new Set(records.map(record => record.collaboratorId)).size;
type Supplement = CounterKey | "duration";
function supplementKey(record: RecordRow, key: Supplement): string {
  if (key === "duration") {
    const found = knownDuration(record);
    return found ? JSON.stringify([found.years, found.months, found.days]) : record.seniorityDuration === undefined ? "not-read" : "not-available";
  }
  const found = knownCounter(record, key);
  return found ? JSON.stringify([found.value4, found.unit, found.dayBasis ?? null]) : record.counters === undefined ? "not-read" : "not-available";
}
// Toute répartition publiée est contrôlée avant les filtres, y compris les
// groupes non lus/manquants et les différentes précisions ou unités imprimées.
function printedPrivacyReason(scan: RhPayslipScan, key: Supplement, canEdit: boolean, threshold: number | null): string | null {
  if (canEdit) return null;
  if (threshold === null) return "Seuil de confidentialité non défini.";
  for (const month of new Set(scan.records.map(record => record.month))) {
    const records = scan.records.filter(record => record.month === month);
    const grouped = new Map<string, RecordRow[]>();
    for (const record of records) { const group = supplementKey(record, key); grouped.set(group, [...grouped.get(group) ?? [], record]); }
    const groups = [...grouped.values(), records.filter(record => record.pdfHash !== null), records.filter(record => record.pdfHash === null)];
    if (groups.some(group => people(group) > 0 && people(group) < threshold)) return "Répartition masquée sur toutes les périodes pour empêcher de déduire une valeur ou un petit groupe depuis les durées, compteurs et leur couverture.";
  }
  return null;
}
const durationLabel = (value: SeniorityDurationObservation) => [value.years === null ? null : `${value.years} an${value.years > 1 ? "s" : ""}`, value.months === null ? null : `${value.months} mois`, value.days === null ? null : `${value.days} jour${value.days > 1 ? "s" : ""}`].filter(value => value !== null).join(" · ");
const counterUnit = (value: CounterObservation) => value.unit === "hours" ? "Heures" : value.unit === "unknown" ? "Unité non précisée" : value.dayBasis === "jours-ouvres" ? "Jours ouvrés" : value.dayBasis === "jours-ouvrables" ? "Jours ouvrables" : "Jours · décompte non précisé";

const BALANCE_FIELDS: Record<CounterKey, NumericField> = { cpN: "cpNBalanceDays4", cpN1: "cpN1BalanceDays4", rtt: "rttBalanceDays4" };
function stockObservation(record: RecordRow, key: CounterKey): CounterObservation | null {
  if (!record.pdfHash) return null;
  if (record.counters !== undefined) return record.counters[key];
  const field = BALANCE_FIELDS[key], found = record.fields[field];
  const value = numericValue(record, field);
  // Une ancienne valeur explicitement lue en jours est utilisable ; un ancien
  // champ n.d. n'autorise aucune récupération du nombre par confirmation.
  return value === null ? null : { status: "value", code: "explicit-value", value4: value, unit: "days", dayBasis: found.dayBasis ?? "jours-non-precises", page: found.page, line: found.line };
}
function resolvedPrivacyReason(scan: RhPayslipScan, key: CounterKey, document: CounterUnitsDocument | null | undefined, canEdit: boolean, threshold: number | null): string | null {
  if (canEdit) return null;
  if (threshold === null) return "Seuil de confidentialité non défini.";
  for (const month of new Set(scan.records.map(record => record.month))) {
    const records = scan.records.filter(record => record.month === month);
    const groups = new Map<string, RecordRow[]>();
    for (const record of records) {
      const resolved = resolveCounterForMonth(key, month, stockObservation(record, key), document);
      const group = `${resolved.status}:${resolved.unit ?? "unknown"}:${resolved.source ?? "none"}`;
      groups.set(group, [...groups.get(group) ?? [], record]);
    }
    if ([...groups.values()].some(group => people(group) > 0 && people(group) < threshold)) return "Compteur masqué sur toutes les périodes pour empêcher de déduire un petit groupe depuis les unités confirmées, les conflits ou la couverture.";
  }
  return null;
}

/** Modèle agrégé partagé par l’écran et les exports ; aucun nom ni texte PDF. */
export function buildCroiseePayslipTables(input: Input): ComplementTable[] {
  const { chapter, months, canEdit, threshold } = input;
  const scan = uniquePersonStocks(input.scan);
  const readDate = (scan.finishedAt ?? scan.startedAt).slice(0, 10);
  const source = `${SOURCE} ; bulletins ${scan.from} → ${scan.to} ; lecture ${readDate}`;
  const common = { source, sourceDate: readDate, status: "Lu dans les bulletins", sensitive: true };
  const protect = (table: ComplementTable, field: NumericField): ComplementTable => {
    const counter = COUNTER_KEYS[field];
    const reason = privacyReason(scan, field, canEdit, threshold) ?? (counter && scan.records.some(record => record.counters !== undefined) ? printedPrivacyReason(scan, counter, canEdit, threshold) : null);
    return reason ? { ...table, rows: [], reason, population: null } : table;
  };
  const monthly = (field: NumericField, id: string, title: string, kind: "eur" | "etp", definition: string): ComplementTable => {
    const selected = scan.records.filter(record => months.includes(record.month));
    const rows = months.map(month => {
      const records = scan.records.filter(record => record.month === month);
      if (!supported(scan, month)) return [month, nd("Mois non clôturé ou non couvert par cette lecture de bulletins."), nd("Couverture non disponible."), nd("Couverture non disponible."), nd("Couverture non disponible.")];
      const c = coverage(records, field);
      return [month, c.sum === null ? nd(c.known ? "Somme hors précision entière." : "Aucune valeur explicite exploitable dans les bulletins lus.") : c.sum, c.available, c.read, c.known];
    });
    return protect({ ...common, id, title, columns: [column("Mois"), column(kind === "eur" ? "Somme des valeurs lues (€ brut)" : "Somme des valeurs lues (heures)", kind), column("Bulletins disponibles", "nombre"), column("Bulletins lus", "nombre"), column("Bulletins renseignés", "nombre")], rows, definition: `${definition} ${incomplete} Couverture : bulletins disponibles dans la lecture, PDF lus, puis bulletins où ce champ est explicitement exploitable. L’absence de bulletin ne prouve pas l’absence de salarié.`, population: new Set(selected.map(record => record.collaboratorId)).size, reason: "Couverture limitée aux bulletins et valeurs explicitement lisibles ; consulter les trois colonnes de couverture." }, field);
  };
  if (chapter === "fixe-variable") return [
    monthly("baseSalaryCents", "payslip-base-salary", "Salaire de base affiché dans les bulletins", "eur", "Montant brut de la seule ligne de salaire de base explicitement reconnue dans le bulletin du mois. Ce montant n’établit ni le fixe contractuel, ni le brut total, ni une base corrigée à quotité constante."),
    monthly("overtimeHours4", "payslip-overtime-hours", "Heures supplémentaires explicites · volume", "etp", "Volume de la seule rubrique explicitement qualifiée d’heures supplémentaires, en heures (précision au dix-millième), sans assimilation d’une base de cotisation ou d’un taux à un volume."),
    monthly("overtimeGrossCents", "payslip-overtime-gross", "Heures supplémentaires explicites · brut", "eur", "Montant brut des rubriques explicitement qualifiées d’heures supplémentaires, sans reconstitution de cotisations ni de coût chargé."),
    monthly("iccpGrossCents", "payslip-iccp", "Indemnités compensatrices de congés payés · brut", "eur", "Montant brut des indemnités compensatrices de congés payés explicitement isolées. Les indemnités de congés ordinaires ne sont pas assimilées à une ICCP ; aucun coût chargé n’est reconstitué."),
  ];
  if (!["absences", "effectifs"].includes(chapter) || !months.length) return [];
  const month = [...months].sort().at(-1)!;
  const records = scan.records.filter(record => record.month === month);
  const available = supported(scan, month);
  const protectPrinted = (table: ComplementTable, key: Supplement): ComplementTable => {
    const reason = printedPrivacyReason(scan, key, canEdit, threshold);
    return reason ? { ...table, rows: [], reason, population: null } : table;
  };
  if (chapter === "effectifs") {
    const grouped = new Map<string, RecordRow[]>();
    for (const record of records) { const group = supplementKey(record, "duration"); grouped.set(group, [...grouped.get(group) ?? [], record]); }
    const rows: ExportCell[][] = !available ? [[month, nd("Dernier mois sélectionné non couvert ; aucune durée d’un autre mois n’est reportée."), nd("Couverture non disponible.")]]
      : [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, group]) => [month, key === "not-read" ? nd("Durée non lue par cette version du lecteur ; relance les compléments des bulletins.") : key === "not-available" ? nd("Durée absente, ambiguë ou personne portant plusieurs bulletins au même mois.") : durationLabel(knownDuration(group[0])!), people(group)]);
    return [protectPrinted({ ...common, id: "payslip-seniority-duration", title: `Ancienneté imprimée · bulletins de ${month}`, sourceDate: monthBounds(month).end, columns: [column("Mois du bulletin"), column("Durée imprimée"), column("Personnes", "nombre")], rows, definition: "Répartition des durées d’ancienneté explicitement imprimées dans les bulletins du dernier mois sélectionné. Une personne portant plusieurs bulletins au même mois est exclue faute de périmètre unique prouvé. Seules les composantes présentes sont affichées : une mention en années seules n’est pas transformée en années et zéro mois. Aucune moyenne, date d’ancienneté, continuité ou reprise légale n’est reconstituée. Aucune durée d’un mois précédent n’est reportée. La répartition et ses groupes non renseignés constituent la couverture des seuls bulletins accessibles, pas l’ensemble prouvé de la société.", population: people(records), reason: !rows.length ? "Aucun bulletin disponible pour le dernier mois sélectionné." : "Ancienneté indiquée par le bulletin ; distincte d’une validation des reprises et de l’ancienneté légale." }, "duration")];
  }
  const counters: [NumericField, string][] = [["cpNBalanceDays4", "Congés payés N"], ["cpN1BalanceDays4", "Congés payés N−1"], ["rttBalanceDays4", "RTT"]];
  const totals = counters.map(([field, label]) => {
    const key = COUNTER_KEYS[field];
    const settingsFailure = input.counterUnitsError || input.counterUnits === null ? input.counterUnitsError ?? "Réglages d’unité indisponibles ou illisibles : aucune somme de compteurs présentée." : null;
    if (settingsFailure) return { ...common, id: `payslip-${field}`, title: `${label} · soldes des bulletins de ${month}`, sourceDate: monthBounds(month).end, columns: [column("Mois du bulletin"), column("Unité du total"), column("Somme des soldes lus", "etp")], rows: [], definition: "Les valeurs imprimées restent conservées. Les réglages d’unité doivent être rétablis avant de présenter une somme ; aucun ancien réglage n’est substitué.", reason: settingsFailure, population: people(records) };
    const hasConfirmedRules = input.counterUnits?.rules.some(rule => rule.active && rule.counter === key);
    if (scan.records.some(record => record.counters !== undefined) || hasConfirmedRules) {
      const resolved = records.map(record => ({ record, value: resolveCounterForMonth(key, month, stockObservation(record, key), input.counterUnits) }));
      const conflict = resolved.some(item => item.value.status === "conflict");
      const units = [...new Set(resolved.filter(item => item.value.status === "value").map(item => item.value.unit!))].sort();
      const hasUnconfirmed = resolved.some(item => item.value.status !== "value");
      const read = records.filter(record => record.pdfHash !== null).length;
      const rows: ExportCell[][] = !available ? [[month, "Unité non disponible", nd("Dernier mois sélectionné non couvert ; aucun solde d’un autre mois n’est reporté."), nd("Couverture non disponible."), nd("Couverture non disponible."), nd("Couverture non disponible.")]]
        : conflict ? [[month, "Conflit d’unité", nd("L’unité d’au moins un bulletin contredit le réglage confirmé : toute la somme de ce compteur est bloquée pour ce mois."), records.length, read, 0]]
          : units.map(unit => {
            const group = resolved.filter(item => item.value.unit === unit && item.value.status === "value");
            const sum = safeSum(group.map(item => item.value.value4!));
            return [month, COUNTER_TOTAL_UNIT_LABELS[unit], sum === null ? nd("Somme hors précision entière.") : sum, records.length, read, group.length];
          });
      if (available && !conflict && (hasUnconfirmed || !units.length)) rows.push([month, "Unité non confirmée ou valeur non disponible", nd("Unité ou valeur non confirmée : aucune somme des valeurs absentes ou ambiguës ; une absence n’est jamais zéro."), records.length, read, 0]);
      const provenance = [...new Map(resolved.filter(item => item.value.rule).map(item => [item.value.rule!.id, item.value.rule!])).values()].map(rule => `${label} : ${counterUnitProvenance(rule)}`).join(" ; ");
      const table: ComplementTable = { ...common, id: `payslip-${field}`, title: `${label} · soldes des bulletins de ${month}`, source: `${source}${provenance ? ` ; unité de la société : ${provenance}` : ""}`, sourceDate: monthBounds(month).end, columns: [column("Mois du bulletin"), column("Unité du total"), column("Somme des soldes lus", "etp"), column("Bulletins disponibles", "nombre"), column("Bulletins lus", "nombre"), column("Bulletins additionnés", "nombre")], rows, definition: `Stock du dernier mois sélectionné uniquement : aucun cumul de mois, aucune reprise d’un mois précédent. Unité explicitement indiquée par le bulletin ou confirmée pour ${label} et pour cette période dans les réglages de la société. Aucun nombre absent n’est récupéré depuis un ancien champ n.d. Aucune conversion entre heures, jours ouvrés et jours ouvrables ; une ligne par unité compatible. Un conflit avec le bulletin bloque toute somme de ce compteur pour le mois. Les compteurs ambigus de personnes portant plusieurs bulletins dans le même mois sont exclus. ${incomplete}`, population: people(records), reason: conflict ? "Conflit entre bulletin et réglage d’unité confirmé : aucune somme partielle du compteur." : "Somme des seuls soldes lus et d’unité confirmée, distincte d’un solde exhaustif de la société ; les compteurs ambigus restent exclus." };
      const protectedTable = protect(table, field);
      const resolvedReason = resolvedPrivacyReason(scan, key, input.counterUnits, canEdit, threshold);
      return resolvedReason ? { ...protectedTable, rows: [], reason: resolvedReason, population: null } : protectedTable;
    }
    const bases: DayBasis[] = records.length ? [...new Set(records.map(record => dayBasis(record, field)))].sort() : ["jours-non-precises"];
    const rows = bases.map(basis => {
      const c = coverage(records.filter(record => dayBasis(record, field) === basis), field);
      const value = !available ? nd("Dernier mois sélectionné non couvert ; aucun solde d’un autre mois n’est reporté.") : basis === "jours-non-precises" ? nd("Convention de jours non précisée : aucune somme de soldes sans unité de décompte fiable.") : c.sum === null ? nd("Aucun solde explicite exploitable pour ce compteur et ce mois.") : c.sum;
      return [month, DAY_LABELS[basis], value, available ? c.available : nd("Couverture non disponible."), available ? c.read : nd("Couverture non disponible."), available ? c.known : nd("Couverture non disponible.")];
    });
    return protect({ ...common, id: `payslip-${field}`, title: `${label} · soldes des bulletins de ${month}`, sourceDate: monthBounds(month).end, columns: [column("Mois du bulletin"), column("Convention du compteur"), column("Somme des soldes lus (jours)", "etp"), column("Bulletins disponibles", "nombre"), column("Bulletins lus", "nombre"), column("Bulletins renseignés", "nombre")], rows, definition: `Compteur « ${label} », solde explicitement présenté en jours dans le bulletin de ${month}. Stock du dernier mois sélectionné uniquement : aucun cumul de mois, aucune reprise d’un mois précédent et aucune conversion en provision monétaire. Les compteurs d’une personne portant plusieurs bulletins dans le même mois, même pour des contrats différents, sont exclus : ils pourraient répéter le même stock. Les jours ouvrés/ouvrables ne sont pas convertis ni mélangés : une ligne par convention explicitement reconnue ; convention non précisée = aucune somme, même si des nombres ont été lus. ${incomplete}`, population: new Set(records.map(record => record.collaboratorId)).size, reason: "Somme des seuls soldes explicitement lus, par convention de décompte, à distinguer d’un solde exhaustif de la société. Les compteurs ambigus de personnes portant plusieurs bulletins dans le même mois sont exclus." }, field);
  });
  if (!scan.records.some(record => record.counters !== undefined)) return totals;
  const distributions = (Object.keys(COUNTER_LABELS) as CounterKey[]).map(key => {
    const grouped = new Map<string, RecordRow[]>();
    for (const record of records) { const group = supplementKey(record, key); grouped.set(group, [...grouped.get(group) ?? [], record]); }
    const rows: ExportCell[][] = !available ? [[month, nd("Dernier mois sélectionné non couvert ; aucun compteur d’un autre mois n’est reporté."), "Unité non disponible", nd("Couverture non disponible.")]]
      : [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([groupKey, group]) => {
        const found = knownCounter(group[0], key);
        return [month, found?.value4 ?? nd(groupKey === "not-read" ? "Compteur non lu par cette version du lecteur." : "Compteur absent, ambigu ou personne portant plusieurs bulletins au même mois."), found ? counterUnit(found) : "Unité non disponible", people(group)];
      });
    return protectPrinted({ ...common, id: `payslip-counter-${key}`, title: `${COUNTER_LABELS[key]} · valeurs imprimées de ${month}`, sourceDate: monthBounds(month).end, columns: [column("Mois du bulletin"), column("Solde affiché", "etp"), column("Unité du bulletin"), column("Personnes", "nombre")], rows, definition: `Répartition des nombres explicitement imprimés dans la colonne Solde du compteur « ${COUNTER_LABELS[key]} ». Aucune somme entre personnes ou mois. L’unité absente reste « Unité non précisée » ; elle n’est ni assimilée à des jours, ni convertie. Les conventions de jours restent distinctes. Les personnes portant plusieurs bulletins dans le même mois sont exclues faute de périmètre unique prouvé. Les groupes non lus ou non renseignés montrent la couverture ; aucune absence n’est remplacée par zéro.`, population: people(records), reason: !rows.length ? "Aucun bulletin disponible pour le dernier mois sélectionné." : "Nombres tels qu’imprimés ; aucune somme ni conversion d’une unité non confirmée." }, key);
  });
  return [...totals, ...distributions];
}

export async function loadCroiseePayslipTables(ctx: CroiseeContext): Promise<ComplementTable[]> {
  if (!["absences", "fixe-variable", "effectifs"].includes(ctx.chapter.id)) return [];
  if (ctx.service.value !== undefined) return unavailable("La ventilation historique des bulletins par service n’est pas prouvée. Retire le filtre pour consulter les valeurs de la société.");
  if (!ctx.period?.months.length) return unavailable("Choisis une période pour consulter les bulletins.");
  const pay = await ctx.load.payroll();
  if (pay.source !== "payfit" || !pay.read) return [];
  let counterUnits: CounterUnitsDocument | undefined; let counterUnitsError: string | null = null;
  const [scan, source] = await Promise.all([loadRhPayslipScan(ctx.workspace.id), activeSync(ctx.workspace.id, "payfit"), ctx.chapter.id === "absences" ? loadCounterUnits(ctx.workspace.id).then(value => { counterUnits = value; }).catch(() => { counterUnitsError = "Réglages d’unité indisponibles ou illisibles : aucune somme de compteurs présentée. Les valeurs imprimées restent disponibles."; }) : Promise.resolve()]);
  if (!scan) return unavailable("Dans Données › PayFit, lance la lecture des données complémentaires des bulletins.");
  if (scan.status !== "complete" && scan.status !== "partial") return unavailable(scan.status === "running" ? "Lecture des bulletins en cours ; aucun résultat intermédiaire ni ancien résultat substitué." : "Lecture des bulletins interrompue ; rétablis la source avant de présenter des valeurs.");
  const companyId = (source?.summary as { company?: { id?: unknown } } | undefined)?.company?.id;
  if (!source || scan.payrollSyncId !== pay.read.syncId || source.id !== scan.payrollSyncId || companyId !== scan.companyId) return unavailable("Cette lecture des bulletins ne correspond pas à la société et à la paie actives ; relance une lecture pour ce périmètre.");
  const latest = await activeSync(ctx.workspace.id, "payfit");
  if (latest?.id !== source.id) return unavailable("La paie active a changé pendant le chargement ; aucune lecture de deux sources n’est mélangée.");
  return buildCroiseePayslipTables({ scan, chapter: ctx.chapter.id, months: ctx.period.months, canEdit: ctx.canEdit, threshold: settingValue(ctx.settings.confidentialite), counterUnits, counterUnitsError });
}
