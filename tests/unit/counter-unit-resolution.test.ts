import { describe, expect, it } from "vitest";
import { counterUnitProvenance, resolveCounterForMonth, resolveCounterUnit } from "@/lib/payroll/counter-unit-resolution";
import type { CounterObservation } from "@/lib/payroll/rh-payslip-supplements";
import type { CounterUnitRule, CounterUnitsDocument } from "@/lib/payroll/counter-unit-settings";
const observation = (patch: Partial<CounterObservation> = {}): CounterObservation => ({ status: "value", value4: 12_500, unit: "unknown", code: "explicit-value", page: 1, line: 12, ...patch });
const rule = (patch: Partial<CounterUnitRule> = {}): CounterUnitRule => ({ id: "00000000-0000-4000-8000-000000000001", counter: "cpN", unit: "jours-ouvres", from: "2026-01", to: "2026-12", active: true, confirmedAt: "2026-12-05T10:00:00Z", confirmedBy: "IDENTITE_FICTIVE_PRIVEE", ...patch });
const doc = (r = rule()): CounterUnitsDocument => ({ version: 1, revision: 1, rules: [r] });
describe("Unité du compteur : faits imprimés et confirmation", () => {
  it("ne crée aucune unité sans confirmation et conserve l’observation originale", () => {
    const v = observation(); const before = JSON.stringify(v);
    expect(resolveCounterUnit(v, null)).toMatchObject({ status: "unconfirmed", value4: null, unit: null });
    expect(resolveCounterUnit(v, rule())).toMatchObject({ status: "value", value4: 12_500, unit: "jours-ouvres", source: "confirmed-setting" });
    expect(JSON.stringify(v)).toBe(before);
  });
  it("n’applique une confirmation qu’à son compteur et à sa période active", () => {
    expect(resolveCounterForMonth("cpN", "2026-10", observation(), doc()).status).toBe("value");
    for (const [counter, month] of [["cpN1", "2026-10"], ["rtt", "2026-10"], ["cpN", "2025-12"], ["cpN", "2027-01"]] as const) expect(resolveCounterForMonth(counter, month, observation(), doc()).status).toBe("unconfirmed");
    expect(resolveCounterForMonth("cpN", "2026-10", observation(), doc(rule({ active: false }))).status).toBe("unconfirmed");
  });
  it("complète une convention de jours absente mais n’écrase aucune unité explicite contradictoire", () => {
    expect(resolveCounterUnit(observation({ unit: "days", dayBasis: "jours-non-precises" }), rule())).toMatchObject({ status: "value", unit: "jours-ouvres", source: "confirmed-setting" });
    expect(resolveCounterUnit(observation({ unit: "hours" }), rule()).status).toBe("conflict");
    expect(resolveCounterUnit(observation({ unit: "days", dayBasis: "jours-ouvrables" }), rule()).status).toBe("conflict");
    expect(resolveCounterUnit(observation({ unit: "days", dayBasis: "jours-non-precises" }), rule({ unit: "hours" })).status).toBe("conflict");
    expect(resolveCounterUnit(observation({ unit: "days", dayBasis: "jours-ouvres" }), rule())).toMatchObject({ status: "value", source: "pdf" });
  });
  it("les heures restent des heures et aucune valeur absente ne devient zéro", () => {
    expect(resolveCounterUnit(observation(), rule({ unit: "hours" }))).toMatchObject({ status: "value", value4: 12_500, unit: "hours" });
    expect(resolveCounterUnit(observation({ unit: "hours" }), null)).toMatchObject({ status: "value", unit: "hours", source: "pdf" });
    for (const v of [null, observation({ status: "missing", value4: null }), observation({ status: "review", value4: null }), observation({ value4: Number.MAX_SAFE_INTEGER + 1 })]) expect(resolveCounterUnit(v, rule())).toMatchObject({ status: "missing", value4: null });
    expect(resolveCounterUnit(observation({ value4: 0 }), rule()).value4).toBe(0);
    expect(resolveCounterUnit(observation({ value4: -5000 }), rule()).value4).toBe(-5000);
  });
  it("décrit la provenance de la confirmation sans identité de son auteur", () => {
    const text = counterUnitProvenance(rule()); expect(text).toContain("2026-12-05"); expect(text).toContain("2026-01 → 2026-12"); expect(text).not.toContain("IDENTITE_FICTIVE_PRIVEE");
  });
});
