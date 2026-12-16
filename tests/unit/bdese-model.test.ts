import { describe, expect, it } from "vitest";
import { BDESE_CHAPTERS, bdeseCounts, bdeseDossier, bdeseHorizon, bdeseSheet, bdeseYear, emptyBdeseState, parseBdeseState, putBdeseRow, removeBdeseRow, replaceBdeseDossier, rowFromBdeseForm, type BdeseRow } from "@/lib/reporting/bdese";
const id = "10000000-0000-4000-8000-000000000001";
const row = (change: Partial<BdeseRow> = {}): BdeseRow => ({ id, chapter: "10", year: 2026, title: "Bilan fictif", value: "0", unit: "tonnes", origin: "saisie", source: "Document fictif 2026", sourceDate: "2026-10-31", comment: "", status: "documented", updatedAt: "2026-11-21T12:00:00.000Z", author: "Auteur fictif", ...change });
const state = (entry = row()) => putBdeseRow(emptyBdeseState(), 2026, entry, false);
const form = (entries: Record<string, string> = {}) => { const f = new FormData(); for (const [key, value] of Object.entries({ chapter: "10", rowYear: "2026", title: "Énergie fictive", value: "12,5", unit: "MWh", origin: "saisie", source: "Facture fictive", sourceDate: "2026-10-01", comment: "", status: "documented", ...entries })) f.set(key, value); return f; };
describe("BDESE — dossier sourcé sans résultat réglementaire inventé", () => {
  it("garde les huit chapitres existants et rend partenaires, transferts et environnement accessibles", () => {
    expect(BDESE_CHAPTERS.map(c => c.id)).toEqual(["00", "01", "02", "03", "04", "05", "06", "07", "08", "09", "10"]);
    expect(BDESE_CHAPTERS.at(-1)?.label).toBe("Environnement");
  });
  it("démarre vide et non déterminé, sans indicateur artificiel", () => {
    expect(emptyBdeseState()).toEqual({ version: 1, revision: 0, dossiers: [] });
    expect(bdeseDossier(emptyBdeseState(), 2026)).toMatchObject({ year: 2026, regime: "undetermined", rows: [] });
    expect(bdeseHorizon(2026)).toEqual([2024, 2025, 2026, 2027, 2028, 2029]);
  });
  it("ne déduit pas l'assujettissement d'une autre valeur ou du nombre de lignes", () => {
    expect(bdeseDossier(state(), 2026).regime).toBe("undetermined");
    expect(() => replaceBdeseDossier(state(), { ...bdeseDossier(state(), 2026), regime: "accord", agreementReference: "" })).toThrow(/référence/);
  });
  it("préserve un zéro explicitement saisi et l'unité, sans calcul entre unités", () => {
    const parsed = parseBdeseState(state());
    expect(parsed?.dossiers[0].rows[0]).toMatchObject({ value: "0", unit: "tonnes", author: "Auteur fictif" });
    expect(bdeseSheet(parsed!.dossiers[0]).rows[0][4]).toBe("0");
  });
  it("une valeur absente reste n.d. dans l'export", () => {
    const empty = state(row({ value: null, unit: "", source: "", sourceDate: null, status: "missing" }));
    expect(bdeseSheet(empty.dossiers[0]).rows[0][4]).toEqual({ nd: "valeur non renseignée" });
    expect(bdeseSheet(empty.dossiers[0]).rows[0][5]).toEqual({ nd: "unité non renseignée" });
  });
  it.each([row({ value: null }), row({ source: "" })])("refuse un statut renseigné sans valeur et source", entry => {
    expect(() => state(entry)).toThrow(/valeur et une référence/);
  });
  it("distingue manque de donnée et non-applicabilité motivée", () => {
    expect(() => state(row({ value: null, status: "not_applicable", comment: "" }))).toThrow(/motif/);
    expect(() => state(row({ status: "not_applicable", comment: "Sans objet selon analyse fictive" }))).toThrow(/aucune valeur/);
    const s = state(row({ value: null, status: "not_applicable", comment: "Sans objet selon analyse fictive" }));
    expect(bdeseCounts(s.dossiers[0])).toEqual({ missing: 0, documented: 0, review: 0, not_applicable: 1 });
  });
  it("refuse une donnée future présentée comme une observation et un hors horizon", () => {
    expect(() => state(row({ year: 2027 }))).toThrow(/perspective/);
    expect(() => state(row({ year: 2030, origin: "perspective" }))).toThrow(/horizon/);
    expect(state(row({ year: 2029, origin: "perspective" })).dossiers[0].rows[0].origin).toBe("perspective");
  });
  it("les écritures et retraits restent dans l'année exacte", () => {
    const original = state();
    expect(() => putBdeseRow(original, 2025, row({ year: 2025 }), true)).toThrow(/introuvable/);
    expect(() => removeBdeseRow(original, 2025, id)).toThrow(/introuvable/);
    const changed = putBdeseRow(original, 2026, row({ value: "15" }), true);
    expect(changed.dossiers[0].rows[0].value).toBe("15");
    expect(original.dossiers[0].rows[0].value).toBe("0");
    expect(removeBdeseRow(changed, 2026, id).dossiers[0].rows).toEqual([]);
  });
  it("refuse les identifiants et années dupliqués, les versions inconnues et contenu inattendu", () => {
    const s = state();
    expect(parseBdeseState({ ...s, version: 2 })).toBeNull();
    expect(parseBdeseState({ ...s, unknown: true })).toBeNull();
    expect(parseBdeseState({ ...s, dossiers: [s.dossiers[0], s.dossiers[0]] })).toBeNull();
    expect(parseBdeseState({ ...s, dossiers: [{ ...s.dossiers[0], rows: [row(), row()] }] })).toBeNull();
  });
  it("borne dates et tailles, sans reprendre une date invalide", () => {
    expect(() => rowFromBdeseForm(form({ sourceDate: "2026-02-30" }), id, "2026-11-21T12:00:00.000Z", "Fictif")).toThrow(/Date/);
    expect(() => rowFromBdeseForm(form({ title: "X".repeat(161) }), id, "2026-11-21T12:00:00.000Z", "Fictif")).toThrow();
    const valid = rowFromBdeseForm(form(), id, "2026-11-21T12:00:00.000Z", "Fictif");
    expect(valid).toMatchObject({ value: "12,5", sourceDate: "2026-10-01", author: "Fictif" });
  });
  it("les saisies de formule restent du texte dans le modèle et n'affectent pas les compteurs", () => {
    const d = state(row({ value: "=SUM(A1:A2)", title: "+Information" })).dossiers[0];
    expect(bdeseSheet(d).rows[0][4]).toBe("=SUM(A1:A2)");
    expect(bdeseCounts(d).documented).toBe(1);
  });
  it("un ancien dossier et une nouvelle année ne sont jamais additionnés", () => {
    const first = state();
    const next = putBdeseRow(first, 2025, row({ id: "10000000-0000-4000-8000-000000000002", year: 2025 }), false);
    expect(bdeseDossier(next, 2026).rows).toHaveLength(1);
    expect(bdeseDossier(next, 2025).rows).toHaveLength(1);
    expect(bdeseCounts(bdeseDossier(next, 2024))).toEqual({ missing: 0, documented: 0, review: 0, not_applicable: 0 });
  });
  it("l'année de référence est explicite et bornée", () => {
    expect(bdeseYear("2023", 2026)).toBe(2023);
    expect(bdeseYear("2023-01", 2026)).toBe(2026);
    expect(bdeseYear("1900", 2026)).toBe(2026);
  });
});
