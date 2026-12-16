import { describe, expect, it } from "vitest";
import { buildCashPlan, buildScenarioPlan, emptyCashPlan, measureFromForm, parseCashPlan, type CashFlow, type CashPlanSettings, type GeneratedFlow, type PlanStart, type PlanValue, type Scenario, type Measure } from "@/lib/restructuring/crisis/cashplan";

// Cap 13, lot L5 : cinq cas de référence calculés à la main (cahier des charges, section 7), écart toléré 0 centime.
// Données fictives. Départ le mercredi 04/03/2026, solde 10 000,00 €, sans découvert.
// Semaine 1 = semaine calendaire de la date de départ : lundi 02/03 → dimanche 08/03 ; semaine 13 : 25/05 → 31/05/2026.
//
// Lignes calculées (L5) :
//   G1 créance Fournisseur A, chirographaire, 3 000,00 € le 20/03 (S3)
//   G2 créance Fournisseur B, chirographaire, 2 000,00 € le 10/04 (S6)
//   G3 créance URSSAF, privilégiée, 1 500,00 € le 15/03 (dimanche, S2)
//   G4 loyer récurrent, 1 000,00 € le 5 du mois : 05/03 (S1), 05/04 (dimanche, S5), 05/05 (S10)
//   G5 encaissements clients, 800,00 € chaque dimanche, S1 à S13
// Ligne saisie avant L5 : salaires 2 500,00 € le 28 du mois : 28/03 (S4), 28/04 (S9), 28/05 (S13).
// Arriéré échu gelé : organismes sociaux 1 200,00 €, fournisseurs 500,00 €.
//
// Cas 1, base :          S1 9 800 · S2 9 100 · S3 6 900 · S4 5 200 · S5 5 000 · S6 3 800 · S7 4 600 · S8 5 400 · S9 3 700 · S10 3 500 · S11 4 300 · S12 5 100 · S13 3 400
// Cas 2, moratoire 50 % des chirographaires, 2 mensualités dès le 15/05 : gelé 1 500 + 1 000 = 2 500 ; 1 250 le 15/05 (S11), 1 250 le 15/06 hors horizon.
//                        S1 9 800 · S2 9 100 · S3 8 400 · S4 6 700 · S5 6 500 · S6 6 300 · S7 7 100 · S8 7 900 · S9 6 200 · S10 6 000 · S11 5 550 · S12 6 350 · S13 4 650
// Cas 3, délais URSSAF (échu 1 200 + à échoir 1 500 = 2 700) en 3 mensualités de 900 dès le 15/04 : S7, S11, et 15/06 hors horizon.
//                        S1 9 800 · S2 10 600 · S3 8 400 · S4 6 700 · S5 6 500 · S6 5 300 · S7 5 200 · S8 6 000 · S9 4 300 · S10 4 100 · S11 4 000 · S12 4 800 · S13 3 100
// Cas 4, cession d'actif 4 000 € le 25/03 (S4) : point bas S3 6 900.
// Cas 5, les trois leviers, dans l'ordre moratoire, délais, cession : point bas S13 8 350 ; hors horizon 1 250 + 900 = 2 150.

const START: PlanStart = { date: "2026-03-04", cents: 1_000_000, source: "saisi" };
const once = (id: string, label: string, cents: number, date: string, nature: "suppliers" | "social", rank: "chirographaire" | "privilege", key: string): GeneratedFlow => ({
  id, label, category: nature === "social" ? "social" : "suppliers", direction: "out", amountCents: cents, date, recurrence: "once", until: null,
  source: "creances", basis: "cas de référence", claim: { key, nature, rank },
});
const GENERATED: GeneratedFlow[] = [
  once("g-c-kA", "Fournisseur A", 300_000, "2026-03-20", "suppliers", "chirographaire", "kA"),
  once("g-c-kB", "Fournisseur B", 200_000, "2026-04-10", "suppliers", "chirographaire", "kB"),
  once("g-c-kU", "URSSAF", 150_000, "2026-03-15", "social", "privilege", "kU"),
  { id: "g-r-loyer", label: "Bailleur fictif (récurrent)", category: "rent", direction: "out", amountCents: 100_000, date: "2026-03-05", recurrence: "monthly", until: null, source: "recurrences", basis: "cas de référence" },
  { id: "g-clients", label: "Encaissements clients", category: "customers", direction: "in", amountCents: 80_000, date: "2026-03-08", recurrence: "weekly", until: "2026-05-31", source: "clients", basis: "cas de référence" },
];
const SALAIRES: CashFlow = { id: "m-sal", label: "Salaires", category: "payroll", direction: "out", amountCents: 250_000, date: "2026-03-28", recurrence: "monthly", until: null };
const OVERDUE = [{ nature: "social" as const, cents: 120_000 }, { nature: "suppliers" as const, cents: 50_000 }];
const settings = (over: Partial<CashPlanSettings> = {}): CashPlanSettings => ({
  ...emptyCashPlan(), flows: [SALAIRES], generated: { sources: { creances: true, recurrences: true, clients: true }, adjustments: {} }, ...over,
});
const eur = (...v: number[]) => v.map((x) => x * 100);
const closings = (p: PlanValue) => p.weeks.map((w) => w.closing);
const base = () => buildCashPlan(START, "", settings(), GENERATED) as PlanValue;
const scenario = (measures: Measure[]) => {
  const sc: Scenario = { id: "s", name: "Cas", measures };
  const out = buildScenarioPlan(base(), settings({ scenarios: [sc] }), sc, { generated: GENERATED, overdue: OVERDUE });
  if (out.kind !== "value") throw new Error(out.reason);
  return out;
};
const MORATOIRE: Measure = { id: "m1", kind: "moratoire", target: "chirographaire", claimKeys: [], permille: 500, count: 2, frequency: "monthly", firstDate: "2026-05-15" };
const DELAIS: Measure = { id: "m2", kind: "delais", organisme: "social", echu: true, aEchoir: true, months: 3, firstDate: "2026-04-15" };
const CESSION: Measure = { id: "m3", kind: "encaissement", label: "Cession véhicule fictif", nature: "cession", amountCents: 400_000, date: "2026-03-25" };

describe("Cap 13 L5 : cas de référence au centime", () => {
  it("cas 1 : plan de base = lignes saisies + créances à échoir + récurrences + encaissements clients", () => {
    const p = base();
    expect(p.weeks[0]).toMatchObject({ from: "2026-03-02", to: "2026-03-08" });
    expect(p.weeks[12]).toMatchObject({ from: "2026-05-25", to: "2026-05-31" });
    expect(closings(p)).toEqual(eur(9_800, 9_100, 6_900, 5_200, 5_000, 3_800, 4_600, 5_400, 3_700, 3_500, 4_300, 5_100, 3_400));
    expect(p.lowPoint).toEqual({ week: 13, cents: 340_000 });
    expect(p.rupture).toBeNull();
    // Chaque euro remonte à sa ligne : la semaine 3 porte la créance A et la semaine 1 le loyer du 05/03.
    expect(p.weeks[2].contributions).toEqual(expect.arrayContaining([expect.objectContaining({ flowId: "g-c-kA", cents: -300_000 })]));
    expect(p.weeks[0].contributions.map((c) => c.flowId).sort()).toEqual(["g-clients", "g-r-loyer"]);
    // Même plan avec 1 000,00 € de départ : rupture en semaine 3.
    const low = buildCashPlan({ ...START, cents: 100_000 }, "", settings(), GENERATED) as PlanValue;
    expect(low.rupture).toMatchObject({ week: 3, cents: -210_000 });
  });

  it("cas 2 : moratoire de 50 % des créances chirographaires, reprise en 2 mensualités", () => {
    const sp = scenario([MORATOIRE]);
    expect(closings(sp.plan)).toEqual(eur(9_800, 9_100, 8_400, 6_700, 6_500, 6_300, 7_100, 7_900, 6_200, 6_000, 5_550, 6_350, 4_650));
    expect(sp.outcomes[0]).toMatchObject({ inapplicable: null, beyondCents: 125_000 });
    expect(sp.beyondCents).toBe(125_000);
    expect(sp.lowPointDelta).toBe(465_000 - 340_000);
  });

  it("cas 3 : délais URSSAF, arriéré échu et créance à échoir en 3 mensualités", () => {
    const sp = scenario([DELAIS]);
    expect(closings(sp.plan)).toEqual(eur(9_800, 10_600, 8_400, 6_700, 6_500, 5_300, 5_200, 6_000, 4_300, 4_100, 4_000, 4_800, 3_100));
    expect(sp.outcomes[0]).toMatchObject({ inapplicable: null, beyondCents: 90_000 });
  });

  it("cas 4 : cession d'actif", () => {
    const sp = scenario([CESSION]);
    expect(closings(sp.plan)).toEqual(eur(9_800, 9_100, 6_900, 9_200, 9_000, 7_800, 8_600, 9_400, 7_700, 7_500, 8_300, 9_100, 7_400));
    expect(sp.plan.lowPoint).toEqual({ week: 3, cents: 690_000 });
  });

  it("cas 5 : combinaison des trois leviers", () => {
    const sp = scenario([MORATOIRE, DELAIS, CESSION]);
    expect(closings(sp.plan)).toEqual(eur(9_800, 10_600, 9_900, 12_200, 12_000, 11_800, 11_700, 12_500, 10_800, 10_600, 9_250, 10_050, 8_350));
    expect(sp.plan.lowPoint).toEqual({ week: 13, cents: 835_000 });
    expect(sp.beyondCents).toBe(215_000);
  });
});

describe("Cap 13 L5 : lignes calculées, corrections et compatibilité", () => {
  it("les flux saisis avant L5 restent intacts : un plan enregistré sans `generated` se relit à l'identique, sources désactivées", () => {
    const stored = { revision: 3, start: null, overdraftCents: null, flows: [SALAIRES], scenarios: [] };
    const parsed = parseCashPlan(stored)!;
    expect(parsed.flows).toEqual([SALAIRES]);
    expect(parsed.generated.sources).toEqual({ creances: false, recurrences: false, clients: false });
    const p = buildCashPlan(START, "", parsed, GENERATED) as PlanValue;
    expect(p.weeks.flatMap((w) => w.contributions.map((c) => c.flowId))).toEqual(["m-sal", "m-sal", "m-sal"]);
  });

  it("une source désactivée n'entre pas ; une ligne retirée est listée avec sa raison ; un montant corrigé remplace le calcul", () => {
    const s = settings({ generated: { sources: { creances: true, recurrences: false, clients: true }, adjustments: { "g-c-kA": { removed: true }, "g-clients": { amountCents: 90_000 } } } });
    const p = buildCashPlan(START, "", s, GENERATED) as PlanValue;
    const ids = new Set(p.weeks.flatMap((w) => w.contributions.map((c) => c.flowId)));
    expect(ids.has("g-r-loyer")).toBe(false);
    expect(ids.has("g-c-kA")).toBe(false);
    expect(p.ignored).toEqual(expect.arrayContaining([expect.objectContaining({ flowId: "g-c-kA", reason: "ligne calculée retirée par l’utilisateur" })]));
    expect(p.weeks[0].inflow).toBe(90_000);
    // Les corrections survivent à un recalcul : elles sont lues depuis le paramètre stocké, sous la clé stable de la ligne.
    expect(parseCashPlan(JSON.parse(JSON.stringify(s)))!.generated.adjustments).toEqual(s.generated.adjustments);
  });

  it("leviers inapplicables : jamais appliqués à moitié, raison donnée", () => {
    const none = scenario([{ ...MORATOIRE, target: "liste", claimKeys: ["inconnue"] }]);
    expect(none.outcomes[0].inapplicable).toMatch(/aucune des créances choisies/);
    const early = scenario([{ ...DELAIS, firstDate: "2026-03-04" }]);
    expect(early.outcomes[0].inapplicable).toMatch(/antérieure ou égale/);
    const tax = scenario([{ ...DELAIS, organisme: "tax" }]);
    expect(tax.outcomes[0].inapplicable).toMatch(/aucun montant/);
  });

  it("saisie des leviers : pourcentage au dixième, liste de créances, cases à cocher", () => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ kind: "moratoire", target: "liste", percent: "33,3", count: "4", frequency: "weekly", firstDate: "2026-04-01" })) f.set(k, v);
    f.append("claimKeys", "kA"); f.append("claimKeys", "kB"); f.append("claimKeys", "kA");
    expect(measureFromForm(f, "x")).toEqual({ id: "x", kind: "moratoire", target: "liste", claimKeys: ["kA", "kB"], permille: 333, count: 4, frequency: "weekly", firstDate: "2026-04-01" });
    f.set("percent", "33,33");
    expect(() => measureFromForm(f, "x")).toThrow(/dixième/);
    const d = new FormData();
    for (const [k, v] of Object.entries({ kind: "delais", organisme: "tax", months: "12", firstDate: "2026-04-15" })) d.set(k, v);
    expect(() => measureFromForm(d, "y")).toThrow(/Coche/);
    d.set("echu", "on");
    expect(measureFromForm(d, "y")).toEqual({ id: "y", kind: "delais", organisme: "tax", echu: true, aEchoir: false, months: 12, firstDate: "2026-04-15" });
  });
});
