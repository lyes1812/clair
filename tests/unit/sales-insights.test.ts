import { describe, expect, it } from "vitest";
import type { SalesInvoice } from "@/lib/sales/parser";
import { commissionRates, portfolioRunoff } from "@/lib/sales/insights";
import { parseSalesRules, salesRulesFromForm, SalesRulesError, type SalesRules } from "@/lib/sales/revenue";
import { swarm } from "@/components/charts/RateStrip";

// Factures fictives construites à la main ; montants HT en centimes, attributs en euros comme dans un fichier.
let n = 0;
const inv = (date: string, htCents: number, attributes: Record<string, string>): SalesInvoice => ({ line: ++n, number: `T-${n}`, date, customer: "Client fictif", htCents, vatCents: null, ttcCents: null, attributes });

const RULES: SalesRules = {
  version: 1,
  lines: [
    { label: "Collecte", when: [{ column: "type", value: "C" }], volume: true },
    { label: "Échéances", when: [{ column: "type", value: "E" }], volume: false },
  ],
  volumeColumn: "somme", geoColumn: null, domestic: [],
  runoff: { line: "Échéances", projectColumn: "projet", scheduleColumn: "echeance", outstandingColumn: "crd" },
};

describe("taux de commission", () => {
  // a1 janv. 100 € / 2 000 € = 5 % ; a2 janv. 300 € / 3 000 € = 10 % ; a3 févr. 50 € / 10 000 € = 0,5 % ; a4 volume vide : exclue.
  // Janvier : 400 / 5 000 = 8 % ; février : 0,5 % ; période : 450 / 15 000 = 3 %. Médiane 5 % ; quartiles 2,75 % et 7,5 %.
  const invoices = [
    inv("2026-01-10", 10_000, { type: "C", somme: "2000" }),
    inv("2026-01-20", 30_000, { type: "C", somme: "3000.00" }),
    inv("2026-02-05", 5_000, { type: "C", somme: "10000" }),
    inv("2026-02-06", 7_000, { type: "C", somme: "" }),
    inv("2026-02-07", 9_999, { type: "E", somme: "1" }),
  ];
  it("taux pondérés par mois et sur la période, médiane et quartiles, exclusions comptées", () => {
    const [l] = commissionRates(invoices, RULES, ["2026-01", "2026-02", "2026-03"])!;
    expect(l.label).toBe("Collecte");
    expect(l.months).toEqual({ "2026-01": 800, "2026-02": 50, "2026-03": null });
    expect([l.weightedBps, l.medianBps, l.q1Bps, l.q3Bps]).toEqual([300, 500, 275, 750]);
    expect([l.points.length, l.excluded, l.feesCents, l.volumeCents]).toEqual([3, 1, 45_000, 1_500_000]);
  });
  it("sans colonne de volume : n.d. (null), jamais un taux par défaut", () => {
    expect(commissionRates(invoices, { ...RULES, volumeColumn: null }, ["2026-01"])).toBeNull();
    expect(commissionRates(invoices, null, ["2026-01"])).toBeNull();
  });
});

describe("portefeuille en remboursement", () => {
  // Période janvier → avril 2026, échéances « rang / total ».
  //   P1 mensuel : févr. 1/4 (10 €), mars 2/4 (10 €), avr. 3/4 (12 €)  → reste 1 échéance : mai 12 €.
  //   P2 trimestriel : janv. 2/4 (20 €), avr. 3/4 (20 €)               → reste 1 : juillet 20 €.
  //   P3 mensuel : janv. 1/10, févr. 2/10 (5 €)                          → mars attendue non facturée : non projeté (retard).
  //   P4 : mars 5/6, avr. 6/6                                            → terminé.
  //   P5 : avr. 1/12 seule                                               → rythme illisible.
  //   P6 : avr. « x »                                                    → échéance illisible.
  //   P7 mensuel : mars 1/24, avr. 2/24 (7 €)                            → reste 22 : mai 2026 → févr. 2028 ; 12 dans l'horizon.
  // Horizon mai 2026 → avr. 2027 : 12 + 20 + 12 × 7 = 116 € ; reste à facturer : 12 + 20 + 22 × 7 = 186 €.
  const e = (date: string, cents: number, projet: string, echeance: string, crd = "100") => inv(date, cents, { type: "E", projet, echeance, crd });
  const invoices = [
    e("2026-02-03", 1_000, "P1", "1/4"), e("2026-03-03", 1_000, "P1", "2/4"), e("2026-04-03", 1_200, "P1", "3/4", "100"),
    e("2026-01-15", 2_000, "P2", "2/4"), e("2026-04-15", 2_000, "P2", "3/4", "200"),
    e("2026-01-20", 500, "P3", "1/10", ""), e("2026-02-20", 500, "P3", "2/10"),
    e("2026-03-25", 900, "P4", "5/6"), e("2026-04-25", 900, "P4", "6/6", "0"),
    e("2026-04-26", 300, "P5", "1/12", "400"),
    e("2026-04-27", 300, "P6", "x", "500"),
    e("2026-03-28", 700, "P7", "1/24"), e("2026-04-28", 700, "P7", "2/24", "600"),
    inv("2026-04-29", 99_999, { type: "C", somme: "5" }),
  ];
  const months = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05"];
  it("projection : dernier frais × échéances restantes au rythme observé ; exclusions comptées par motif", () => {
    const o = portfolioRunoff(invoices, RULES, months)!;
    // Mai n'est pas encore facturé : la période s'arrête en avril, l'horizon commence en mai.
    expect(Object.keys(o.actual)).toEqual(["2026-01", "2026-02", "2026-03", "2026-04"]);
    expect(o.actual).toEqual({ "2026-01": 2_500, "2026-02": 1_500, "2026-03": 2_600, "2026-04": 5_400 });
    expect(o.horizon[0]).toBe("2026-05");
    expect(o.horizon[11]).toBe("2027-04");
    expect(o.projected["2026-05"]).toBe(1_200 + 700);
    expect(o.projected["2026-06"]).toBe(700);
    expect(o.projected["2026-07"]).toBe(2_000 + 700);
    expect([o.projectedHorizonCents, o.remainingCents, o.lastMonth, o.endingInHorizon]).toEqual([11_600, 18_600, "2028-02", 2]);
    expect(o.projects).toEqual({ total: 7, projected: 3, finished: 1, stale: 1, unknownCadence: 1, unreadable: 1 });
  });
  it("encours : somme du capital restant dû du mois ; une valeur vide rend le mois n.d. avec sa raison", () => {
    const o = portfolioRunoff(invoices, RULES, months)!;
    expect(o.outstanding!["2026-04"]).toBe(180_000);
    expect(o.outstanding!["2026-01"]).toBeNull();
    expect(o.outstandingReason!["2026-01"]).toMatch(/crd.*1 facture/);
    expect(portfolioRunoff(invoices, { ...RULES, runoff: { ...RULES.runoff!, outstandingColumn: null } }, months)!.outstanding).toBeNull();
  });
  it("non paramétré ou ligne jamais facturée : null", () => {
    expect(portfolioRunoff(invoices, { ...RULES, runoff: null }, months)).toBeNull();
    expect(portfolioRunoff(invoices, RULES, ["2025-12"])).toBeNull();
  });
});

describe("règles du portefeuille en remboursement", () => {
  it("règles enregistrées avant ce champ : lues, portefeuille non suivi ; règle incomplète ou ligne inconnue : refusée", () => {
    const { runoff: _r, ...old } = RULES;
    expect(parseSalesRules(old)?.runoff).toBeNull();
    expect(parseSalesRules(RULES)?.runoff).toEqual(RULES.runoff);
    expect(parseSalesRules({ ...RULES, runoff: { ...RULES.runoff, line: "Inconnue" } })).toBeNull();
    expect(parseSalesRules({ ...RULES, runoff: { ...RULES.runoff, scheduleColumn: "" } })).toBeNull();
  });
  it("formulaire : ligne, projet et échéance exigés ensemble ; colonnes absentes du fichier refusées", () => {
    const f = (extra: Record<string, string>) => {
      const form = new FormData();
      Object.entries({ "line-0-label": "Collecte", "line-0-c0-col": "type", "line-0-c0-val": "C", "line-1-label": "Échéances", "line-1-c0-col": "type", "line-1-c0-val": "E", ...extra }).forEach(([k, v]) => form.set(k, v));
      return form;
    };
    const cols = ["type", "somme", "projet", "echeance", "crd"];
    expect(salesRulesFromForm(f({}), cols).runoff).toBeNull();
    expect(salesRulesFromForm(f({ runoffLine: "Échéances", runoffProject: "projet", runoffSchedule: "echeance" }), cols).runoff).toEqual({ line: "Échéances", projectColumn: "projet", scheduleColumn: "echeance", outstandingColumn: null });
    expect(() => salesRulesFromForm(f({ runoffLine: "Échéances", runoffProject: "projet" }), cols)).toThrow(SalesRulesError);
    expect(() => salesRulesFromForm(f({ runoffProject: "projet", runoffSchedule: "echeance" }), cols)).toThrow(/ligne d'activité/);
    expect(() => salesRulesFromForm(f({ runoffLine: "Échéances", runoffProject: "inconnue", runoffSchedule: "echeance" }), cols)).toThrow(/absente/);
  });
});

describe("essaim de points", () => {
  it("points éloignés sur l'axe ; points confondus écartés sans se chevaucher ; même entrée, même dessin", () => {
    expect(swarm([0, 100, 200], 40)).toEqual([0, 0, 0]);
    const ys = swarm([50, 50, 50], 40);
    expect(new Set(ys).size).toBe(3);
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) expect(Math.abs(ys[i] - ys[j])).toBeGreaterThanOrEqual(9.5);
    expect(swarm([50, 50, 50], 40)).toEqual(ys);
  });
});
