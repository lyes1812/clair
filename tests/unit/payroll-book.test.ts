import { describe, expect, it } from "vitest";
import { payrollBook } from "@/lib/rh/payroll-book";
import { payrollItemsUnavailable, type PayrollItemRow, type PayrollItemsModel } from "@/lib/rh/payroll-items";
import { payrollBookSheets } from "@/app/e/[slug]/studio-rh/kpi/payroll-book-export";

// Montants et identités entièrement fictifs ; totaux de référence écrits à la main.
function row(id: string, amount = 100, rubric = "dsn:001", person = "FICTIF Alpha"): PayrollItemRow {
  return { id, attachment: "linked", personKey: `dsn:PERSON-${id}`, personLabel: person, contractKey: `dsn:CONTRACT-${id}`, contractLabel: `CONTRAT-FICTIF-${id}`,
    rubricKey: rubric, rubricLabel: rubric, amount: { kind: "value", cents: amount }, accountId: null, accountLabel: null,
    operationDate: null, paymentDate: "2026-10-03", startDate: "2026-09-01", endDate: "2026-09-30",
    provenance: [{ recordId: id, syncId: "lecture-fictive", period: "2026-09", path: "S21.G00.51.013" }] };
}
function payroll(rows: PayrollItemRow[] = [row("a", 12000), row("b", 8000), row("c", 17500, "dsn:002")]): PayrollItemsModel {
  return { source: "dsn", month: "2026-09", kind: "value", reason: null, readAt: "2026-10-05T10:00:00Z", currency: "EUR", coverage: { status: "complete", reason: null },
    rows, rubrics: [...new Set(rows.map(r => r.rubricKey))].map(key => ({ key, label: key, role: "dsn" })), totals: [], notices: [], sourceRows: rows.length, filter: { q: "", rubricKey: "" } };
}
const contracts = [{ contractKey: "dsn:CONTRACT-a", nature: "01" }, { contractKey: "dsn:CONTRACT-b", nature: "02" }, { contractKey: "dsn:CONTRACT-c", nature: "01" }];

describe("Livre de paie — modèle exact et rôles", () => {
  it("conserve les totaux séparés des types DSN qui se recouvrent", () => {
    const book = payrollBook({ payroll: payroll(), role: "editor" });
    expect(book.totals.map(t => [t.key, t.amount])).toEqual([["dsn:001", { kind: "value", cents: 20000 }], ["dsn:002", { kind: "value", cents: 17500 }]]);
    expect(Object.keys(book)).not.toContain("total");
    expect(book.selectedRows).toBe(3);
  });
  it("conserve montants signés, zéro source et dates de versement", () => {
    const book = payrollBook({ payroll: payroll([row("a", -125), row("b", 0)]), role: "editor" });
    expect(book.totals[0].amount).toEqual({ kind: "value", cents: -125 });
    expect(book.rows.map(r => r.amount)).toEqual([{ kind: "value", cents: -125 }, { kind: "value", cents: 0 }]);
    expect(book.rows[0].paymentDate).toBe("2026-10-03");
  });
  it("une occurrence sans montant interdit un sous-total partiel", () => {
    const missing = row("b"); missing.amount = { kind: "nd", reason: "Montant absent de la source fictive" };
    const book = payrollBook({ payroll: payroll([row("a", 12000), missing]), role: "editor" });
    expect(book.missingAmounts).toBe(1);
    expect(book.totals[0].amount).toEqual({ kind: "nd", reason: "Montant absent de la source fictive" });
  });
  it("un type DSN absent reste n.d. même si ses montants sont présents", () => {
    const book = payrollBook({ payroll: payroll([row("a", 10000, "dsn:nd")]), role: "editor" });
    expect(book.totals[0].amount).toMatchObject({ kind: "nd" });
  });
  it("un dépassement de la précision entière produit n.d. sans arrondir", () => {
    const book = payrollBook({ payroll: payroll([row("a", Number.MAX_SAFE_INTEGER), row("b", 1)]), role: "editor" });
    expect(book.totals[0].amount.kind).toBe("nd");
  });
  it("un montant individuel non entier n'est jamais transmis au rendu comme un montant connu", () => {
    const book = payrollBook({ payroll: payroll([row("a", 1.25)]), role: "editor" });
    expect(book.rows[0].amount.kind).toBe("nd"); expect(book.totals[0].amount.kind).toBe("nd");
  });
  it("garde les lignes sans contrat et les contrats sans correspondance exacte", () => {
    const noContract = row("b", 2500); noContract.attachment = "no-contract"; noContract.personKey = null; noContract.personLabel = null; noContract.contractKey = null; noContract.contractLabel = null;
    const unlinked = row("c", 1200); unlinked.attachment = "unlinked"; unlinked.personKey = null; unlinked.personLabel = null; unlinked.contractKey = null; unlinked.contractLabel = null;
    const book = payrollBook({ payroll: payroll([row("a", 10000), noContract, unlinked]), contracts, role: "editor" });
    expect(book.unlinkedRows).toBe(2); expect(book.totals[0].amount).toEqual({ kind: "value", cents: 13700 });
    expect(book.rows).toHaveLength(3);
    expect(payrollBook({ payroll: payroll([noContract]), contracts, nature: "nd", role: "editor" }).selectedRows).toBe(1);
  });
  it("filtre une nature uniquement sur les contrats exactement rattachés", () => {
    const book = payrollBook({ payroll: payroll(), contracts, nature: "01", role: "editor" });
    expect(book.rows.map(r => r.id)).toEqual(["a", "c"]);
    expect(book.totals.map(t => t.amount)).toEqual([{ kind: "value", cents: 12000 }, { kind: "value", cents: 17500 }]);
    expect(payrollBook({ payroll: payroll(), contracts, nature: "29", role: "editor" })).toMatchObject({ kind: "nd", rows: [] });
  });
  it("un contrat en double ne certifie pas une nature", () => {
    const book = payrollBook({ payroll: payroll([row("a")]), contracts: [contracts[0], contracts[0]], role: "editor", nature: "nd" });
    expect(book.rows).toHaveLength(1); expect(book.rows[0].nature).toBeNull();
  });
  it("une rubrique inconnue ne retombe jamais sur toutes les rubriques", () => {
    const book = payrollBook({ payroll: payroll(), role: "editor", rubricKey: "dsn:999" });
    expect(book).toMatchObject({ kind: "nd", rows: [], totals: [] });
  });
  it("recherche insensible aux accents pour éditeur et total du même périmètre", () => {
    const book = payrollBook({ payroll: payroll([row("a", 12000, "dsn:001", "FICTIF Élise"), row("b", 4000, "dsn:001", "FICTIF Rose")]), role: "editor", q: "elise" });
    expect(book.rows.map(r => r.id)).toEqual(["a"]); expect(book.totals[0].amount).toEqual({ kind: "value", cents: 12000 });
  });
  it("le lecteur n'obtient ni noms ni identifiants ni oracle de recherche nominative", () => {
    const book = payrollBook({ payroll: payroll(), contracts, role: "reader", q: "Alpha" });
    expect(book.rows).toEqual([]); expect(book.pageRows).toEqual([]); expect(book.filter.q).toBe("");
    expect(book.totals.map(t => t.amount)).toEqual([{ kind: "value", cents: 20000 }, { kind: "value", cents: 17500 }]);
    const json = JSON.stringify(book);
    for (const secret of ["FICTIF Alpha", "dsn:PERSON-a", "dsn:CONTRACT-a", "lecture-fictive", "S21.G00.51.013"]) expect(json).not.toContain(secret);
  });
  it("pagine l'écran sans limiter le détail exportable", () => {
    const rows = Array.from({ length: 123 }, (_, i) => row(String(i), 100));
    const book = payrollBook({ payroll: payroll(rows), role: "admin", page: "2" });
    expect(book.pageRows).toHaveLength(50); expect(book.pageRows[0].id).toBe("50"); expect(book.rows).toHaveLength(123); expect(book.pages).toBe(3);
    expect(payrollBook({ payroll: payroll(rows), role: "admin", page: "999" }).page).toBe(3);
  });
  it("ne présente pas une source bloquée comme un livre vide", () => {
    const unavailable = payrollItemsUnavailable("dsn", "2026-09", "Couverture DSN bloquée", "blocked");
    expect(payrollBook({ payroll: unavailable, role: "reader" })).toMatchObject({ kind: "nd", reason: "Couverture DSN bloquée", totals: [] });
  });
  it("ne totalise pas de lignes résiduelles sur une couverture incomplète", () => {
    const partial = payroll(); partial.coverage = { status: "incomplete", reason: "Fraction manquante" };
    expect(payrollBook({ payroll: partial, role: "editor" })).toMatchObject({ kind: "nd", reason: "Fraction manquante", totals: [], rows: [] });
  });
});

describe("Livre de paie — feuilles d'export", () => {
  it("exporte toutes les lignes filtrées d'un éditeur sans grand total entre types", () => {
    const book = payrollBook({ payroll: payroll(), role: "editor" });
    const sheets = payrollBookSheets(book, true);
    expect(sheets.map(s => s.name)).toEqual(["Totaux par rubrique", "Lignes source"]);
    expect(sheets[0].rows.map(r => r[2])).toEqual([20000, 17500]); expect(sheets[1].rows).toHaveLength(3);
    expect(sheets[1].rows[0][6]).toBe("2026-09-01"); expect(sheets[1].rows[0][8]).toBe("2026-10-03");
  });
  it("la défense du DTO interdit les lignes d'un lecteur même si detail=true", () => {
    const book = payrollBook({ payroll: payroll(), role: "reader" });
    expect(payrollBookSheets(book, true)).toHaveLength(1);
    expect(JSON.stringify(payrollBookSheets(book, true))).not.toContain("FICTIF Alpha");
  });
  it("distingue agrégat choisi par l'éditeur et export nominatif", () => {
    const book = payrollBook({ payroll: payroll(), role: "editor" });
    expect(payrollBookSheets(book, false)).toHaveLength(1);
  });
});
