import type { Role } from "@/lib/roles";
import { sumPayrollItemAmounts, type PayrollItemMoney, type PayrollItemRow, type PayrollItemsModel } from "./payroll-items";

export const PAYROLL_BOOK_PAGE_SIZE = 50;
export type PayrollBookNature = { value: string; label: string };
export type PayrollBookRow = PayrollItemRow & { nature: string | null };
export type PayrollBookTotal = { key: string; label: string; occurrences: number; amount: PayrollItemMoney };
export type PayrollBookModel = {
  source: PayrollItemsModel["source"]; month: string; kind: "value" | "nd"; reason: string | null;
  readAt: string | null; detailsAllowed: boolean; notices: string[];
  rubrics: PayrollItemsModel["rubrics"]; natures: PayrollBookNature[];
  filter: { q: string; rubricKey: string; nature: string };
  totals: PayrollBookTotal[]; rows: PayrollBookRow[]; pageRows: PayrollBookRow[];
  sourceRows: number; selectedRows: number; unlinkedRows: number; missingAmounts: number;
  page: number; pages: number;
};

const searchable = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("fr-FR");
const absent = (reason: string): PayrollItemMoney => ({ kind: "nd", reason });

/**
 * Une rubrique source reste une unité d'agrégation indépendante. En particulier,
 * les types DSN ne sont jamais additionnés entre eux. Le lecteur n'obtient aucun
 * identifiant, nom, détail de ligne ou filtre de recherche nominative dans ce DTO.
 */
export function payrollBook(input: {
  payroll: PayrollItemsModel; role: Role;
  contracts?: readonly { contractKey: string; nature: string | null }[];
  natureLabels?: ReadonlyMap<string, string>;
  q?: string; rubricKey?: string; nature?: string; page?: string;
}): PayrollBookModel {
  const { payroll } = input;
  const detailsAllowed = input.role === "editor" || input.role === "admin";
  const q = detailsAllowed ? (input.q ?? "").trim().slice(0, 80) : "";
  const rubricKey = (input.rubricKey ?? "").trim().slice(0, 180);
  const nature = (input.nature ?? "").trim().slice(0, 30);
  const contracts = new Map<string, string | null>();
  const seenContracts = new Set<string>();
  for (const c of input.contracts ?? []) {
    // Un identifiant RH en double ne certifie pas le rattachement d'une nature.
    contracts.set(c.contractKey, seenContracts.has(c.contractKey) ? null : c.nature);
    seenContracts.add(c.contractKey);
  }
  const originalRows: PayrollBookRow[] = payroll.rows.map(row => ({ ...row,
    amount: row.amount.kind === "value" && !Number.isSafeInteger(row.amount.cents) ? absent("Montant hors de la précision entière prise en charge.") : row.amount,
    nature: row.attachment === "linked" && row.contractKey ? contracts.get(row.contractKey) ?? null : null,
  }));
  const natureKeys = [...new Set(originalRows.map(row => row.nature ?? "nd"))].sort();
  const natures = natureKeys.map(value => ({ value, label: value === "nd" ? "Nature non renseignée / ligne non rattachée" : input.natureLabels?.get(value) ?? value }));
  const notices = [...payroll.notices.map(n => n.replace(/de l’espace/g, "de la société"))];
  if (!detailsAllowed && input.q?.trim()) notices.push("La recherche nominative est réservée aux éditeurs et administrateurs ; elle n’est pas appliquée à cette vue agrégée.");
  let reason = payroll.kind === "nd" ? payroll.reason ?? "Aucune lecture de rémunération exploitable."
    : payroll.coverage.status !== "complete" ? payroll.coverage.reason ?? "Couverture source incomplète : les montants ne sont pas présentés comme un réalisé complet."
      : !payroll.source ? "Source de rémunération non renseignée." : null;
  if (rubricKey && !payroll.rubrics.some(r => r.key === rubricKey)) reason = "Rubrique absente de la source pour ce mois. Choisis une rubrique disponible.";
  if (nature && !natureKeys.includes(nature)) reason = "Nature absente des contrats rattachés pour ce mois. Choisis une nature disponible.";
  const query = searchable(q);
  const selected = reason ? [] : originalRows.filter(row => (!rubricKey || row.rubricKey === rubricKey)
    && (!nature || (row.nature ?? "nd") === nature)
    && (!query || searchable([row.personLabel, row.contractLabel, row.rubricLabel, row.accountId, row.accountLabel,
      row.attachment === "no-contract" ? "sans contrat" : row.attachment === "unlinked" ? "non rattaché" : ""].filter(Boolean).join(" ")).includes(query)));
  const totals = payroll.rubrics.filter(r => !rubricKey || r.key === rubricKey).flatMap(rubric => {
    const rows = selected.filter(row => row.rubricKey === rubric.key);
    if (!rows.length) return [];
    return [{ key: rubric.key, label: rubric.label, occurrences: rows.length,
      amount: rubric.key === "dsn:nd" ? absent("Type de rémunération absent : agrégation impossible.") : sumPayrollItemAmounts(rows) }];
  });
  const numericPage = input.page && /^\d{1,7}$/.test(input.page) ? Number(input.page) : 1;
  const pages = detailsAllowed ? Math.max(1, Math.ceil(selected.length / PAYROLL_BOOK_PAGE_SIZE)) : 1;
  const page = Math.max(1, Math.min(pages, numericPage));
  // Ne pas conserver les lignes brutes dans une propriété de secours pour un lecteur.
  const rows = detailsAllowed ? selected : [];
  return { source: payroll.source, month: payroll.month, kind: reason ? "nd" : "value", reason,
    readAt: payroll.readAt, detailsAllowed, notices, rubrics: payroll.rubrics, natures, filter: { q, rubricKey, nature }, totals,
    rows, pageRows: rows.slice((page - 1) * PAYROLL_BOOK_PAGE_SIZE, page * PAYROLL_BOOK_PAGE_SIZE), sourceRows: payroll.rows.length,
    selectedRows: selected.length, unlinkedRows: selected.filter(row => row.attachment !== "linked").length,
    missingAmounts: selected.filter(row => row.amount.kind === "nd").length, page, pages };
}

export const PAYROLL_BOOK_DEFINITIONS = [
  { term: "Livre des rémunérations lues", definition: "Observations des seuls mois clôturés et de la source retenue pour la société. Les paiements après départ et régularisations restent dans leur mois source. Aucune ligne ni rémunération n’est reconstruite." },
  { term: "Familles PayFit", definition: "Écritures du journal comptable classées selon la grille de la société. Montant signé = débit moins crédit. Ces familles ne sont pas les rubriques détaillées des bulletins." },
  { term: "Types DSN", definition: "Occurrences S21.G00.51 des déclarations retenues. Les montants sont totalisés pour un seul type à la fois ; les types peuvent se recouvrir et ne sont jamais additionnés entre eux. Type absent : total n.d." },
  { term: "Nature du contrat lu", definition: "Nature fournie par le référentiel de la même source pour le contrat exactement rattaché. Elle ne constitue pas une reconstruction historique du statut individuel. Les lignes sans rattachement restent dans le périmètre Toutes." },
  { term: "Précision et données absentes", definition: "Sommes en centimes entiers. Une ligne sans montant rend le total de sa rubrique n.d. ; le zéro explicite de la source reste zéro. Net, cotisations détaillées des bulletins et primes DSN S21.G00.52 ne sont pas extraits par cette vue." },
  { term: "Accès au détail", definition: "Le lecteur consulte et exporte uniquement les agrégats. Les éditeurs et administrateurs disposent du détail nominatif et de la recherche. L’Excel et la version PDF reprennent tout le périmètre filtré ; l’écran détaille 50 lignes par page." },
] as const;
