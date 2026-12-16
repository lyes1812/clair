import type { ExportCell, SheetSpec } from "@/lib/export/xlsx";
import type { PayrollBookModel } from "@/lib/rh/payroll-book";

const amount = (value: PayrollBookModel["totals"][number]["amount"]): ExportCell => value.kind === "value" ? value.cents : { nd: value.reason };

export function payrollBookSheets(model: PayrollBookModel, detail: boolean): SheetSpec[] {
  const sheets: SheetSpec[] = [{ name: "Totaux par rubrique", columns: [
    { header: "Famille / type DSN", key: "rubric", kind: "text", width: 48 },
    { header: "Occurrences", key: "count", kind: "nombre" }, { header: "Montant", key: "amount", kind: "eur" },
  ], rows: model.totals.map(total => [total.label, total.occurrences, amount(total.amount)]),
    note: "Chaque total est propre à une seule rubrique. Aucun total général entre familles ou types DSN. Les filtres sont appliqués avant l’agrégation." }];
  if (detail && model.detailsAllowed) sheets.push({ name: "Lignes source", columns: [
    { header: "Collaborateur", key: "person", kind: "text", width: 30 }, { header: "Contrat", key: "contract", kind: "text", width: 26 },
    { header: "Famille / type DSN", key: "rubric", kind: "text", width: 45 }, { header: "Compte", key: "account", kind: "text" },
    { header: "Libellé du compte", key: "accountLabel", kind: "text", width: 35 }, { header: "Montant", key: "amount", kind: "eur" },
    { header: "Début rémunération", key: "start", kind: "date" }, { header: "Fin rémunération", key: "end", kind: "date" },
    { header: "Versement", key: "payment", kind: "date" }, { header: "Rattachement", key: "attachment", kind: "text", width: 28 },
    { header: "Lecture / période / champ", key: "source", kind: "text", width: 55 },
  ], rows: model.rows.map(row => [
    row.personLabel ?? { nd: row.attachment === "no-contract" ? "Ligne source sans contrat." : "Collaborateur non rattaché de manière certaine." },
    row.contractLabel ?? { nd: "Contrat non rattaché de manière certaine." }, row.rubricLabel, row.accountId ?? "Sans objet", row.accountLabel ?? "Sans objet", amount(row.amount),
    row.startDate ?? { nd: "Date de début non fournie par cette lecture." }, row.endDate ?? { nd: "Date de fin non fournie par cette lecture." },
    row.paymentDate ?? { nd: "Date de versement non fournie par cette lecture." },
    row.attachment === "linked" ? "Rattachement exact" : row.attachment === "no-contract" ? "Sans contrat dans la source" : "Non rattaché",
    row.provenance.map(source => `${source.syncId ?? "Lecture n.d."} · ${source.period} · ${source.path}`).join(" ; "),
  ]), note: "Toutes les lignes du périmètre filtré, sans pagination. Détail nominatif réservé aux éditeurs et administrateurs. Une ligne sans rattachement reste incluse." });
  return sheets;
}
