import { activeSync } from "@/lib/connectors/sync";
import { monthBounds } from "@/lib/connectors/months";
import { settingValue } from "@/lib/croisee/settings-format";
import { safeSum, type ComplementTable } from "@/lib/croisee/complements-model";
import type { ExportCell } from "@/lib/export/xlsx";
import type { RhPayslipField, RhPayslipScan } from "@/lib/payroll/rh-payslips";
import { loadRhPayslipScan } from "@/lib/payroll/rh-payslips-store";
import type { CroiseeContext } from "./context";

const nd = (reason: string): ExportCell => ({ nd: reason });
const column = (label: string, kind: ComplementTable["columns"][number]["kind"] = "text") => ({ label, kind });
const SOURCE = "Bulletins PayFit de la société sélectionnée, lecture auxiliaire liée à la paie active";
const unavailable = (reason: string): ComplementTable[] => [{ id: "payslip-complements", title: "Données complémentaires des bulletins PayFit", columns: [column("Observation")], rows: [], reason, source: SOURCE, definition: "Aucun remplacement de la paie, aucune ancienne lecture substituée, aucune valeur absente assimilée à zéro." }];

type NumericField = Exclude<RhPayslipField, "seniorityDate">;
type RecordRow = RhPayslipScan["records"][number];
type Input = { scan: RhPayslipScan; chapter: string; months: string[]; canEdit: boolean; threshold: number | null };
type DayBasis = "jours-ouvres" | "jours-ouvrables" | "jours-non-precises";
const BALANCES: readonly NumericField[] = ["cpNBalanceDays4", "cpN1BalanceDays4", "rttBalanceDays4"];
const dayBasis = (record: RecordRow, field: NumericField): DayBasis => record.fields[field]?.dayBasis ?? "jours-non-precises";
const DAY_LABELS: Record<DayBasis, string> = { "jours-ouvres": "Jours ouvrés", "jours-ouvrables": "Jours ouvrables", "jours-non-precises": "Convention de jours non précisée" };
// Un compteur peut être porté au niveau de la personne et répété sur ses deux
// contrats. Sans preuve du périmètre du compteur, aucun des deux n'est retenu.
// La copie garde le scan inchangé et couvre tous les mois avant confidentialité.
function uniquePersonStocks(scan: RhPayslipScan): RhPayslipScan {
  const counts = new Map<string, number>();
  for (const record of scan.records) { const key = `${record.month}|${record.collaboratorId}`; counts.set(key, (counts.get(key) ?? 0) + 1); }
  return { ...scan, records: scan.records.map(record => {
    if (counts.get(`${record.month}|${record.collaboratorId}`)! < 2) return record;
    const fields = { ...record.fields };
    for (const field of BALANCES) fields[field] = { ...fields[field], status: "review", value: null, code: "multiple-payslips" };
    return { ...record, fields };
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

/** Modèle agrégé partagé par l’écran et les exports ; aucun nom ni texte PDF. */
export function buildCroiseePayslipTables(input: Input): ComplementTable[] {
  const { chapter, months, canEdit, threshold } = input;
  const scan = uniquePersonStocks(input.scan);
  const readDate = (scan.finishedAt ?? scan.startedAt).slice(0, 10);
  const source = `${SOURCE} ; bulletins ${scan.from} → ${scan.to} ; lecture ${readDate}`;
  const common = { source, sourceDate: readDate, status: "Lu dans les bulletins", sensitive: true };
  const protect = (table: ComplementTable, field: NumericField): ComplementTable => {
    const reason = privacyReason(scan, field, canEdit, threshold);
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
  if (chapter !== "absences" || !months.length) return [];
  const month = months.at(-1)!;
  const records = scan.records.filter(record => record.month === month);
  const counters: [NumericField, string][] = [["cpNBalanceDays4", "Congés payés N"], ["cpN1BalanceDays4", "Congés payés N−1"], ["rttBalanceDays4", "RTT"]];
  return counters.map(([field, label]) => {
    const available = supported(scan, month);
    const bases: DayBasis[] = records.length ? [...new Set(records.map(record => dayBasis(record, field)))].sort() : ["jours-non-precises"];
    const rows = bases.map(basis => {
      const c = coverage(records.filter(record => dayBasis(record, field) === basis), field);
      const value = !available ? nd("Dernier mois sélectionné non couvert ; aucun solde d’un autre mois n’est reporté.") : basis === "jours-non-precises" ? nd("Convention de jours non précisée : aucune somme de soldes sans unité de décompte fiable.") : c.sum === null ? nd("Aucun solde explicite exploitable pour ce compteur et ce mois.") : c.sum;
      return [month, DAY_LABELS[basis], value, available ? c.available : nd("Couverture non disponible."), available ? c.read : nd("Couverture non disponible."), available ? c.known : nd("Couverture non disponible.")];
    });
    return protect({ ...common, id: `payslip-${field}`, title: `${label} · soldes des bulletins de ${month}`, sourceDate: monthBounds(month).end, columns: [column("Mois du bulletin"), column("Convention du compteur"), column("Somme des soldes lus (jours)", "etp"), column("Bulletins disponibles", "nombre"), column("Bulletins lus", "nombre"), column("Bulletins renseignés", "nombre")], rows, definition: `Compteur « ${label} », solde explicitement présenté en jours dans le bulletin de ${month}. Stock du dernier mois sélectionné uniquement : aucun cumul de mois, aucune reprise d’un mois précédent et aucune conversion en provision monétaire. Les compteurs d’une personne portant plusieurs bulletins dans le même mois, même pour des contrats différents, sont exclus : ils pourraient répéter le même stock. Les jours ouvrés/ouvrables ne sont pas convertis ni mélangés : une ligne par convention explicitement reconnue ; convention non précisée = aucune somme, même si des nombres ont été lus. ${incomplete}`, population: new Set(records.map(record => record.collaboratorId)).size, reason: "Somme des seuls soldes explicitement lus, par convention de décompte, à distinguer d’un solde exhaustif de la société. Les compteurs ambigus de personnes portant plusieurs bulletins dans le même mois sont exclus." }, field);
  });
}

export async function loadCroiseePayslipTables(ctx: CroiseeContext): Promise<ComplementTable[]> {
  if (!["absences", "fixe-variable"].includes(ctx.chapter.id)) return [];
  if (ctx.service.value !== undefined) return unavailable("La ventilation historique des bulletins par service n’est pas prouvée. Retire le filtre pour consulter les valeurs de la société.");
  if (!ctx.period?.months.length) return unavailable("Choisis une période pour consulter les bulletins.");
  const pay = await ctx.load.payroll();
  if (pay.source !== "payfit" || !pay.read) return [];
  const [scan, source] = await Promise.all([loadRhPayslipScan(ctx.workspace.id), activeSync(ctx.workspace.id, "payfit")]);
  if (!scan) return unavailable("Dans Données › PayFit, lance la lecture des données complémentaires des bulletins.");
  if (scan.status !== "complete" && scan.status !== "partial") return unavailable(scan.status === "running" ? "Lecture des bulletins en cours ; aucun résultat intermédiaire ni ancien résultat substitué." : "Lecture des bulletins interrompue ; rétablis la source avant de présenter des valeurs.");
  const companyId = (source?.summary as { company?: { id?: unknown } } | undefined)?.company?.id;
  if (!source || scan.payrollSyncId !== pay.read.syncId || source.id !== scan.payrollSyncId || companyId !== scan.companyId) return unavailable("Cette lecture des bulletins ne correspond pas à la société et à la paie actives ; relance une lecture pour ce périmètre.");
  const latest = await activeSync(ctx.workspace.id, "payfit");
  if (latest?.id !== source.id) return unavailable("La paie active a changé pendant le chargement ; aucune lecture de deux sources n’est mélangée.");
  return buildCroiseePayslipTables({ scan, chapter: ctx.chapter.id, months: ctx.period.months, canEdit: ctx.canEdit, threshold: settingValue(ctx.settings.confidentialite) });
}
