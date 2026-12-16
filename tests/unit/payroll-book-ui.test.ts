import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PayrollBookView } from "@/app/e/[slug]/studio-rh/kpi/PayrollBookView";
import { payrollBook } from "@/lib/rh/payroll-book";
import { payrollItemsUnavailable, type PayrollItemRow, type PayrollItemsModel } from "@/lib/rh/payroll-items";
const A = "10000000-0000-4000-8000-000000000001";
const source = (n = 1): PayrollItemsModel => ({ source: "payfit", month: "2026-09", kind: "value", reason: null, readAt: "2026-10-03T10:00:00Z", currency: "EUR", coverage: { status: "complete", reason: null },
  rows: Array.from({ length: n }, (_, i): PayrollItemRow => ({ id: `fictive-row-${i}`, attachment: "linked", personKey: `payfit:PERSON-${i}`, personLabel: `FICTIF PERSONNE ${i}`, contractKey: `payfit:CONTRACT-${i}`, contractLabel: `CONTRAT FICTIF ${i}`, rubricKey: "salaires", rubricLabel: "Salaires", amount: { kind: "value", cents: 12345 }, accountId: "641100", accountLabel: "Salaire fictif", paymentDate: null, operationDate: null, startDate: null, endDate: null, provenance: [{ syncId: A, recordId: `fictive-row-${i}`, period: "2026-09", path: "debitCents − creditCents" }] })),
  rubrics: [{ key: "salaires", label: "Salaires", role: "brut" }], totals: [], notices: [], sourceRows: n, filter: { q: "", rubricKey: "" } });
const render = (model: ReturnType<typeof payrollBook>, printMode = false) => renderToStaticMarkup(createElement(PayrollBookView, { slug: "fiction", model, months: ["2026-08", "2026-09"], notices: [], companyId: A, workspaceName: "Espace fictif · Société A fictive", printMode }));

describe("Livre de paie — interface", () => {
  it("porte la société dans formulaire, liens de détail, navigation et exports", () => {
    const html = render(payrollBook({ payroll: source(), role: "editor" }));
    expect(html).toContain('name="societe" value="'+A+'"');
    expect(html).toContain("Société A fictive");
    expect(html).toContain("/payroll-book/export?"); expect(html).toContain("detail=1");
    expect(html).toContain("/payroll-book/print?");
    expect(html).toContain("collaborateurs/p/payfit%3APERSON-0?societe="+A);
    expect(html).toContain("donnees/synchro/"+A+"?societe="+A);
  });
  it("le lecteur voit les agrégats, sans nom, identifiant, recherche ni lien nominatif", () => {
    const html = render(payrollBook({ payroll: source(), role: "reader", q: "FICTIF" }));
    for (const hidden of ["FICTIF PERSONNE", "PERSON-0", "CONTRACT-0", 'type="search"', "collaborateurs/p/", 'data-testid="payroll-book-rows"']) expect(html).not.toContain(hidden);
    expect(html).toContain('data-testid="payroll-book-totals"'); expect(html).toContain("detail=0");
    expect(html).toContain("réservé aux éditeurs et administrateurs");
  });
  it("l'écran est paginé mais le document PDF contient toutes les lignes filtrées", () => {
    const model = payrollBook({ payroll: source(61), role: "editor" });
    const screen = render(model), printed = render(model, true);
    expect(screen).toContain("FICTIF PERSONNE 49"); expect(screen).not.toContain("FICTIF PERSONNE 60");
    expect(screen).toContain("Page suivante");
    expect(printed).toContain("FICTIF PERSONNE 60"); expect(printed).not.toContain("Page suivante");
    expect(printed).toContain("Imprimer / Enregistrer en PDF");
    expect(printed).not.toContain('data-testid="payroll-book-filters"');
  });
  it("un lecteur ne récupère pas des noms en passant par le document PDF", () => {
    const printed = render(payrollBook({ payroll: source(61), role: "reader" }), true);
    expect(printed).not.toContain("FICTIF PERSONNE"); expect(printed).toContain("Totaux par famille comptable");
  });
  it("une source indisponible reste n.d. et renvoie à ses sources sans faux montant", () => {
    const html = render(payrollBook({ payroll: payrollItemsUnavailable("payfit", "2026-09", "Clôture PayFit non vérifiable"), role: "editor" }));
    expect(html).toContain("Clôture PayFit non vérifiable"); expect(html).toContain('data-testid="payroll-book-unavailable"');
    expect(html).not.toContain('data-testid="payroll-book-totals"'); expect(html).not.toContain('data-money-cents="0"');
  });
});
