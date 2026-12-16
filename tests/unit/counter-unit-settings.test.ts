import { describe, expect, it } from "vitest";
import { counterRuleForMonth, emptyCounterUnits, parseCounterUnitConfirmation, parseCounterUnits, type CounterUnitRule, type CounterUnitsDocument } from "@/lib/payroll/counter-unit-settings";

const A = "00000000-0000-4000-8000-000000000001", B = "00000000-0000-4000-8000-000000000002";
const rule = (patch: Partial<CounterUnitRule> = {}): CounterUnitRule => ({ id: A, counter: "cpN", unit: "jours-ouvres", from: "2025-01", to: "2026-11", active: true, confirmedAt: "2026-12-05T13:00:00Z", confirmedBy: "acteur-fictif", ...patch });
const doc = (rules = [rule()]): CounterUnitsDocument => ({ version: 1, revision: 0, rules });
describe("Unités des compteurs : confirmation explicite et bornée", () => {
  it("ne définit aucune unité en l’absence de confirmation", () => {
    expect(parseCounterUnits(emptyCounterUnits())).toEqual({ version: 1, revision: 0, rules: [] });
    expect(counterRuleForMonth(emptyCounterUnits(), "cpN", "2026-11")).toBeNull();
  });
  it("sépare les trois compteurs et garde les bornes inclusives", () => {
    expect(counterRuleForMonth(doc(), "cpN", "2025-01")).toEqual(rule());
    expect(counterRuleForMonth(doc(), "cpN", "2026-11")).toEqual(rule());
    for (const month of ["2024-12", "2026-12", "invalide"]) expect(counterRuleForMonth(doc(), "cpN", month)).toBeNull();
    expect(counterRuleForMonth(doc(), "cpN1", "2026-11")).toBeNull();
    expect(counterRuleForMonth(doc(), "rtt", "2026-11")).toBeNull();
  });
  it("refuse les périodes actives qui se chevauchent, même de même unité ou sur un seul mois", () => {
    for (const from of ["2024-12", "2025-01", "2026-11"]) expect(parseCounterUnits(doc([rule(), rule({ id: B, from, to: "2026-12" })]))).toBeNull();
    const adjacent = doc([rule(), rule({ id: B, from: "2026-12", to: "2026-12", unit: "hours" })]);
    expect(parseCounterUnits(adjacent)).toEqual(adjacent);
  });
  it("conserve l’historique inactif sans le résoudre, et accepte des règles de compteurs distincts", () => {
    const history = doc([rule({ active: false }), rule({ id: B, unit: "jours-ouvrables" })]);
    expect(parseCounterUnits(history)).toEqual(history);
    expect(counterRuleForMonth(history, "cpN", "2026-11")?.id).toBe(B);
    expect(parseCounterUnits(doc([rule(), rule({ id: B, counter: "rtt", unit: "hours" })]))).not.toBeNull();
  });
  it("borne à 120 mois sans modifier la période reçue", () => {
    expect(parseCounterUnits(doc([rule({ from: "2020-01", to: "2029-12" })]))).not.toBeNull();
    for (const patch of [{ from: "2020-01", to: "2030-01" }, { from: "2026-11", to: "2025-01" }, { from: "2025-00" }, { to: "2026-13" }]) expect(parseCounterUnits(doc([rule(patch)]))).toBeNull();
  });
  it("refuse une unité, un compteur ou une révision implicites/invalides", () => {
    for (const patch of [{ unit: null }, { unit: "days" }, { counter: "tous" }, { active: "oui" }, { confirmedAt: "hier" }, { confirmedBy: "" }, { confirmedBy: "a\nb" }]) expect(parseCounterUnits(doc([{ ...rule(), ...patch } as CounterUnitRule]))).toBeNull();
    for (const revision of [-1, 0.1, Number.MAX_SAFE_INTEGER]) expect(parseCounterUnits({ ...doc(), revision })).toBeNull();
  });
  it("refuse les identifiants dupliqués, champs inconnus et règles au-delà de 500", () => {
    expect(parseCounterUnits(doc([rule(), rule({ counter: "rtt" })]))).toBeNull();
    expect(parseCounterUnits({ ...doc(), secret: "interdit-fictif" })).toBeNull();
    expect(parseCounterUnits(doc([{ ...rule(), note: "interdit-fictif" } as CounterUnitRule]))).toBeNull();
    const rules = Array.from({ length: 501 }, (_, n) => rule({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, active: false }));
    expect(parseCounterUnits(doc(rules))).toBeNull();
  });
  it("ne choisit aucune règle depuis un dossier corrompu ou ambigu", () => {
    expect(counterRuleForMonth(doc([rule(), rule({ id: B })]), "cpN", "2026-11")).toBeNull();
    expect(counterRuleForMonth({ ...doc(), version: 2 } as unknown as CounterUnitsDocument, "cpN", "2026-11")).toBeNull();
  });
  it("accepte seulement la saisie minimale ; ni auteur ni confirmation fournis par le client", () => {
    const input = { counter: "cpN", unit: "jours-ouvres", from: "2025-01", to: "2026-11" };
    expect(parseCounterUnitConfirmation(input)).toEqual(input);
    expect(parseCounterUnitConfirmation({ ...input, confirmedBy: "imposteur-fictif" })).toBeNull();
    expect(parseCounterUnitConfirmation({ ...input, confirmedAt: "2026-12-05T13:00:00Z" })).toBeNull();
  });
});
