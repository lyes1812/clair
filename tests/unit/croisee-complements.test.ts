import { describe, expect, it } from "vitest";
import { COMPLEMENT_CSV_HEADER, complementGroupVisibility, complementScope, complementVisibility, emptyComplements, exactDecimal, parseComplementCsv, parseComplementEntry, parseComplements, selectedComplements, type ComplementEntry } from "@/lib/croisee/complements";
import { complementSheets, globalRaiseEffects, projectionRows, safeSum, visibleComplementTable, type ComplementTable } from "@/lib/croisee/complements-model";
import type { Hypothesis, Projection } from "@/lib/budget/types";

const id = "00000000-0000-4000-8000-000000000001";
const company = "00000000-0000-4000-8000-000000000002";
const scope = { from: "2026-01", to: "2026-10", service: "all" };
const now = "2026-12-04T10:00:00.000Z";
const entry = (patch: Partial<ComplementEntry> = {}): ComplementEntry => ({ id, metric: "effectifs-csp", scope, label: "Catégorie sourcée", value: "12", unit: "nombre", definition: "Effectif présent au dernier jour, catégorie définie par la convention fictive.", source: "Document fictif A, onglet 2", sourceDate: "2026-10-31", status: "documented", population: 12, updatedAt: now, ...patch });
const raise = (from: string, rateBps: number): Extract<Hypothesis, { kind: "augmentation" }> => ({ id: from, kind: "augmentation", label: "Hypothèse fictive", from, rateBps, scope: { kind: "global" } });

describe("Compléments croisés : validation et séparation des périmètres", () => {
  it("conserve l'absence, le zéro explicite et les centimes sans flottant", () => {
    expect(exactDecimal("123456.78", 100)).toBe(12_345_678);
    expect(exactDecimal("1.001", 100)).toBeNull();
    expect(exactDecimal("1.2", 1)).toBeNull();
    expect(exactDecimal("0", 100)).toBe(0);
    expect(parseComplementEntry(entry({ value: "0" }))?.value).toBe("0");
    expect(parseComplementEntry(entry({ value: null, status: "draft", source: "", sourceDate: "" }))?.value).toBeNull();
    expect(parseComplementEntry(entry({ value: null }))).toBeNull();
    expect(parseComplementEntry(entry({ value: "2.5" }))).toBeNull();
  });
  it("exige une unité autorisée, une définition et une source datée", () => {
    expect(parseComplementEntry(entry({ unit: "eur" }))).toBeNull();
    expect(parseComplementEntry(entry({ definition: "" }))).toBeNull();
    expect(parseComplementEntry(entry({ source: "" }))).toBeNull();
    expect(parseComplementEntry(entry({ sourceDate: "2026-02-31" }))).toBeNull();
    expect(parseComplementEntry(entry({ value: "=SUM(A1:A5)" }))).toBeNull();
  });
  it("ne lit jamais un autre service ou une autre période ; commentaire mensuel", () => {
    expect(complementScope(undefined)).toBe("all"); expect(complementScope(null)).toBe("unassigned"); expect(complementScope("all")).toBe("service:all");
    const doc = { ...emptyComplements(), entries: [entry(), entry({ id: company, scope: { ...scope, service: "service:Commercial" } })] };
    expect(selectedComplements(doc, "effectifs", scope)).toHaveLength(1);
    expect(selectedComplements(doc, "absences", scope)).toHaveLength(0);
    expect(selectedComplements(doc, "effectifs", { ...scope, to: "2026-09" })).toHaveLength(0);
    expect(parseComplementEntry(entry({ metric: "commentaire", unit: "texte", value: "Commentaire fictif" }))).toBeNull();
    const comment = entry({ metric: "commentaire", unit: "texte", value: "Commentaire fictif", scope: { ...scope, from: scope.to } });
    expect(selectedComplements({ ...doc, entries: [comment] }, "synthese", scope)).toHaveLength(1);
  });
  it("refuse le dossier corrompu et les doublons sans effacer le contenu", () => {
    expect(parseComplements({ ...emptyComplements(), entries: [entry(), entry()] })).toBeNull();
    expect(parseComplements({ version: 1, revision: "0", entries: [] })).toBeNull();
    expect(parseComplements({ ...emptyComplements(), foreign: true })).toBeNull();
  });
  it("contrôle la population et les brouillons sans transmettre sources ni texte masqués", () => {
    const e = entry({ population: 1, label: "Libellé confidentiel", source: "Source confidentielle" });
    expect(complementVisibility(e, false, 5)).toContain("seuil");
    expect(complementVisibility(e, false, null)).toContain("non défini");
    expect(complementVisibility(entry({ population: null }), false, 5)).toContain("non documentée");
    expect(complementVisibility(e, true, 5)).toBeNull();
    const x = complementSheets([e], [], false, 5, complementGroupVisibility([e], false, 5));
    expect(JSON.stringify(x)).not.toContain("Libellé confidentiel");
    expect(JSON.stringify(x)).not.toContain("Source confidentielle");
    expect(JSON.stringify(x)).toContain("Confidentialité");
    expect(complementVisibility(entry({ status: "draft" }), true, 5)).toContain("Brouillon");
  });
  it("masque total et sous-groupes ensemble pour empêcher une déduction par différence", () => {
    const total = entry({ metric: "fixe-variable-rigidite", unit: "eur", label: "TOTAL_SECRET", population: 12, value: "100000.00", source: "SOURCE_TOTAL_SECRET" });
    const a = entry({ ...total, id: company, label: "GROUPE_A_SECRET", population: 11, value: "95000.00", source: "SOURCE_A_SECRET" });
    const b = entry({ ...total, id: "00000000-0000-4000-8000-000000000003", label: "GROUPE_B_SECRET", population: 1, value: "5000.00", source: "SOURCE_B_SECRET" });
    const entries = [total, a, b];
    expect([...complementGroupVisibility(entries, false, 5).values()].every(Boolean)).toBe(true);
    expect([...complementGroupVisibility(entries, true, 5).values()].every(v => v === null)).toBe(true);
    const sheet = complementSheets(entries, [], false, 5, complementGroupVisibility(entries, false, 5))[0];
    expect(sheet.rows.every(row => typeof row[5] === "object" && "nd" in row[5])).toBe(true);
    expect(JSON.stringify(sheet)).not.toContain("_SECRET");
    const exposed = complementSheets(entries, [], true, 5, complementGroupVisibility(entries, true, 5))[0];
    expect(exposed.rows.map(r => r[5])).toEqual([10000000, 9500000, 500000]);
  });
  it("contrôle le document complet, entre services et entre périodes, avant tout filtre", () => {
    const total = entry({ metric: "fixe-variable-rigidite", unit: "eur", label: "TOTAL_SECRET", population: 12, value: "100000.00" });
    const a = entry({ ...total, id: company, label: "A_SECRET", population: 11, value: "95000.00", scope: { ...scope, service: "service:A" } });
    const b = entry({ ...total, id: "00000000-0000-4000-8000-000000000003", label: "B_SECRET", population: 1, value: "5000.00", scope: { from: "2026-10", to: "2026-10", service: "service:B" } });
    const visibility = complementGroupVisibility([total, a, b], false, 5);
    expect([total, a, b].every(e => visibility.get(e.id)?.includes("toutes les périodes"))).toBe(true);
    const filtered = selectedComplements({ ...emptyComplements(), entries: [total, a, b] }, "fixe-variable", scope);
    expect(filtered).toHaveLength(1);
    const sheet = complementSheets(filtered, [], false, 5, visibility)[0];
    expect(sheet.rows[0][5]).toHaveProperty("nd"); expect(JSON.stringify(sheet)).not.toContain("TOTAL_SECRET");
  });
  it("importe un CSV explicite, y compris les guillemets, et rejette une autre société", () => {
    const line = `${company};effectifs-csp;2026-01;2026-10;all;"Catégorie; A";12;nombre;"Définition\nsur deux lignes";Source fictive;2026-10-31;documented;12`;
    const rows = parseComplementCsv(COMPLEMENT_CSV_HEADER + "\n" + line, company, scope, "effectifs", () => id, now);
    expect(rows[0].label).toBe("Catégorie; A"); expect(rows[0].definition).toContain("\n");
    expect(() => parseComplementCsv(COMPLEMENT_CSV_HEADER + "\n" + line, id, scope, "effectifs", () => id, now)).toThrow("société");
    expect(() => parseComplementCsv(COMPLEMENT_CSV_HEADER + "\n" + line, company, { ...scope, service: "unassigned" }, "effectifs", () => id, now)).toThrow("service");
    expect(() => parseComplementCsv(COMPLEMENT_CSV_HEADER + "\n" + line.replace(";12;nombre", ";;nombre"), company, scope, "effectifs", () => id, now)).toThrow("source invalide");
  });
});

describe("Compléments automatiques : définitions disponibles et calculs exacts", () => {
  it("lit la grille globale suivant masse / niveau / report, sans taux par défaut", () => {
    expect(globalRaiseEffects([], 2026).reason).toContain("Aucune grille");
    const result = globalRaiseEffects([raise("2026-07", 1_000)], 2026);
    const exact = (label: string) => (result.rows.find(r => r[0] === label)![1] as { exact: number }).exact;
    expect(exact("Effet masse N")).toBeCloseTo(.05, 12);
    expect(exact("Effet niveau N")).toBeCloseTo(.1, 12);
    expect(exact("Effet report N+1")).toBeCloseTo(1.1 / 1.05 - 1, 12);
    const composed = globalRaiseEffects([raise("2026-01", 1_000), raise("2026-07", 1_000)], 2026);
    expect((composed.rows.find(r => r[0] === "Effet niveau N")![1] as { exact: number }).exact).toBeCloseTo(.21, 12);
    expect(globalRaiseEffects([raise("2026-07", 1_000), raise("2026-07", 500)], 2026).reason).toContain("Plusieurs");
    expect(globalRaiseEffects([{ ...raise("2026-07", 500), scope: { kind: "service", service: "A" } }], 2026).reason).toContain("ciblées");
  });
  it("ne transforme ni un mois absent, ni une composition absente en zéro", () => {
    const proj: Projection = { kind: "value", months: [{ month: "2026-10", kind: "value", cost: 12345, brut: 10000, charges: 2345, headcount: 2, etp4: null, etpNd: "Quotité absente", contributions: [] }] };
    const rows = projectionRows(proj, ["2026-10", "2026-11"], undefined);
    expect(rows[0][1]).toBe(12345); expect(rows[0][2]).toEqual({ nd: "Quotité absente" });
    expect(rows[1][1]).toHaveProperty("nd");
    expect(projectionRows(proj, ["2026-10"], "Commercial")[0].slice(1).every(v => typeof v === "object" && "nd" in v)).toBe(true);
    expect(safeSum([Number.MAX_SAFE_INTEGER, 1])).toBeNull();
    expect(safeSum([100, -25])).toBe(75);
  });
  it("masque les nouvelles lectures sensibles et exporte les métadonnées par ligne", () => {
    const table: ComplementTable = { id: "test", title: "Lecture fictive", columns: [{ label: "Mois", kind: "text" }, { label: "Coût chargé", kind: "eur" }], rows: [["2026-10", 12345]], source: "Source fictive", sourceDate: "2026-10-31", definition: "Montants déjà compris, centimes exacts.", status: "Projeté", sensitive: true };
    expect(visibleComplementTable(table, false, 5).rows).toHaveLength(0);
    expect(visibleComplementTable({ ...table, population: 10 }, false, 5).rows).toHaveLength(1);
    const sheet = complementSheets([], [table], true, 5, new Map())[0];
    expect(sheet.columns.map(c => c.header)).toContain("Définition et unités");
    expect(sheet.rows[0]).toContain("2026-10-31"); expect(sheet.rows[0]).toContain("Projeté");
    expect(sheet.rows[0][1]).toBe(12345);
  });
});
