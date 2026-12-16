import { describe, expect, it } from "vitest";
import type { CategorizedFlow } from "@/lib/bank/categories";
import type { Claim, ClaimsView } from "@/lib/restructuring/crisis/claims";
import { claimFlows, customerFlows, medianInt, recurrenceFlows } from "@/lib/restructuring/crisis/sources";
import type { PlanStart } from "@/lib/restructuring/crisis/cashplan";

// Cap 13, lot L5 : génération des lignes du plan de base. Cas écrits à la main, données fictives.
const START: PlanStart = { date: "2026-03-04", cents: 0, source: "saisi" };
const flow = (date: string, amountCents: number, category: CategorizedFlow["category"], tier: string | null, label = tier ?? "LIBELLE"): CategorizedFlow => ({
  key: `${date}-${amountCents}-${label}`, date, amountCents, label, counterparty: null, direction: amountCents < 0 ? "out" : "in", tier, category,
  source: category ? "regle" : null, reason: null, confidence: null, review: false, reviewReason: null,
});
const claim = (key: string, creditor: string, nature: Claim["nature"], amountCents: number, dueDate: string | null, exigibility: Claim["exigibility"], rank: Claim["rank"] = "chirographaire") =>
  ({ key, creditor, nature, natureLabel: nature === "social" ? "Organismes sociaux" : "Fournisseurs", amountCents, dueDate, dueOrigin: dueDate ? "lue" : null, exigibility, rank, invoice: null } as unknown as Claim);
const view = (claims: Claim[]): ClaimsView => ({ kind: "value", asOf: "2026-03-04", claims } as unknown as ClaimsView);

describe("médiane entière", () => {
  it("valeur du milieu, ou arrondi inférieur de la moyenne des deux du milieu", () => {
    expect(medianInt([3, 1, 2])).toBe(2);
    expect(medianInt([10_000, 13_000, 11_000, 12_000])).toBe(11_500);
    expect(medianInt([1, 2])).toBe(1);
  });
});

describe("créances à échoir", () => {
  it("à échoir : une sortie à l'échéance ; échu : gelé et totalisé par nature ; sans échéance : n.d. ; payée : rien", () => {
    const out = claimFlows(view([
      claim("a", "Fournisseur fictif A", "suppliers", 300_000, "2026-03-20", { kind: "semaine", week: 3 }),
      claim("b", "URSSAF fictive", "social", 120_000, "2026-02-15", { kind: "echu" }, "privilege"),
      claim("c", "Fournisseur fictif C", "suppliers", 50_000, "2026-01-31", { kind: "echu" }),
      claim("d", "Fournisseur fictif D", "suppliers", 70_000, null, { kind: "nd", reason: "" }),
      claim("e", "Fournisseur fictif E", "suppliers", 40_000, "2026-03-10", { kind: "payee", date: "2026-03-01" }),
      claim("f", "Fournisseur fictif F", "suppliers", 10_000, "2026-09-30", { kind: "au_dela" }),
    ]), START);
    expect(out.flows).toEqual([expect.objectContaining({ id: "g-c-a", direction: "out", amountCents: 300_000, date: "2026-03-20", recurrence: "once", category: "suppliers", claim: { key: "a", nature: "suppliers", rank: "chirographaire" } })]);
    expect(out.overdue).toEqual([{ nature: "social", cents: 120_000 }, { nature: "suppliers", cents: 50_000 }]);
    expect(out.note.notes.join(" ")).toMatch(/1\s700,00\s€, gelé/);
    expect(out.note.notes.join(" ")).toMatch(/1 créance sans échéance \(700,00 €\) : n\.d\./);
  });
  it("passif non disponible : n.d. avec sa raison", () => {
    expect(claimFlows({ kind: "nd", reason: "Position non disponible." }, START).note).toMatchObject({ kind: "nd", reason: "Position non disponible." });
  });
});

describe("flux récurrents des relevés", () => {
  // Fenêtre : septembre 2025 à février 2026 (6 mois civils avant mars 2026). Historique depuis octobre : 5 mois sur 6.
  const FLOWS = [
    flow("2025-10-05", -12_000, "suppliers", "EDF"), flow("2025-11-05", -10_000, "suppliers", "EDF"),
    flow("2025-12-07", -11_000, "suppliers", "EDF"), flow("2026-01-06", -13_000, "suppliers", "EDF"),
    flow("2025-11-10", -5_000, "rent", "BAILLEUR FICTIF"), flow("2025-12-10", -5_000, "rent", "BAILLEUR FICTIF"), // 2 mois : pas une récurrence
    flow("2026-01-20", 90_000, "customers", "CLIENT FICTIF"), flow("2026-02-20", 90_000, "customers", "CLIENT FICTIF"), flow("2026-01-21", 90_000, "customers", "CLIENT FICTIF"),
    flow("2026-02-03", -2_000, null, "INCONNU"),
    flow("2026-03-02", -99_000, "suppliers", "EDF"), // mois de départ : hors fenêtre
  ];
  it("même tiers et catégorie sur au moins 3 des 6 mois : médiane des totaux mensuels, jour médian", () => {
    const out = recurrenceFlows(FLOWS, START, []);
    expect(out.flows).toEqual([expect.objectContaining({ direction: "out", category: "suppliers", amountCents: 11_500, date: "2026-03-05", recurrence: "monthly", source: "recurrences" })]);
    expect(out.note.notes.join(" ")).toMatch(/5 des 6 mois/);
    expect(out.note.notes.join(" ")).toMatch(/1 flux à catégoriser/);
  });
  it("un mois déjà couvert par une créance du même tiers est retiré (pas de double compte)", () => {
    const claimLine = claimFlows(view([claim("x", "EDF", "suppliers", 40_000, "2026-04-20", { kind: "semaine", week: 7 })]), START).flows;
    const out = recurrenceFlows(FLOWS, START, claimLine);
    expect(out.flows[0].exceptMonths).toEqual(["2026-04"]);
  });
});

describe("encaissements clients", () => {
  it("moyenne des 13 semaines qui finissent au départ (04/12/2025 → 04/03/2026), un encaissement chaque dimanche", () => {
    const out = customerFlows([
      flow("2025-11-01", 1_000, "other_in", "AUTRE"),
      flow("2025-12-03", 999_999, "customers", "CLIENT FICTIF"), // la veille de la période
      flow("2025-12-04", 130_000, "customers", "CLIENT FICTIF"), flow("2026-01-15", 260_000, "customers", "CLIENT FICTIF"),
      flow("2026-03-04", 130_001, "customers", "CLIENT FICTIF"), flow("2026-02-01", 7_000, null, null),
    ], START);
    // 520 001 centimes ÷ 13 = 40 000 (arrondi inférieur).
    expect(out.flows).toEqual([expect.objectContaining({ id: "g-clients", direction: "in", amountCents: 40_000, date: "2026-03-08", recurrence: "weekly", until: "2026-05-31" })]);
    expect(out.note.notes.join(" ")).toMatch(/1 encaissement à catégoriser/);
  });
  it("historique plus court que 13 semaines : n.d., aucune moyenne", () => {
    const out = customerFlows([flow("2026-01-15", 260_000, "customers", "CLIENT FICTIF")], START);
    expect(out.flows).toEqual([]);
    expect(out.note).toMatchObject({ kind: "nd" });
  });
});
