import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { emptyComplements, type ComplementEntry } from "@/lib/croisee/complements";
import { buildWorkbook, type SheetSpec } from "@/lib/export/xlsx";
import type { CroiseeContext } from "@/app/e/[slug]/studio-rh/masse-salariale/croisee/context";
import type { BaseSnapshot, Hypothesis, Projection } from "@/lib/budget/types";
const mocks = vi.hoisted(() => ({ document: vi.fn(), events: vi.fn(), scan: vi.fn(), births: vi.fn(), headcount: vi.fn(), pyramid: vi.fn() }));
vi.mock("@/lib/reporting/company-document-store", () => ({ loadCompanyDocument: mocks.document }));
vi.mock("@/lib/payroll/non-recurring-store", () => ({ listActualEvents: mocks.events }));
vi.mock("@/lib/payroll/rc-payslips-store", () => ({ getRcPayslipScan: mocks.scan }));
vi.mock("@/lib/rh/demography-store", () => ({ getDemography: async () => ({ entries: [], revision: 0 }), applicableBirthDates: mocks.births }));
vi.mock("@/lib/rh/headcount", () => ({ headcountAt: mocks.headcount }));
vi.mock("@/lib/rh/pyramid", async orig => ({ ...await orig<typeof import("@/lib/rh/pyramid")>(), pyramidOf: mocks.pyramid }));
vi.mock("@/app/e/[slug]/studio-rh/masse-salariale/croisee/CroiseeComplementForm", () => ({ CroiseeComplementForm: () => null, CroiseeComplementImport: () => null }));
import { loadCroiseeComplements, loadCroiseeComplementSheets } from "@/app/e/[slug]/studio-rh/masse-salariale/croisee/CroiseeComplement-data";
import CroiseeComplementPanel from "@/app/e/[slug]/studio-rh/masse-salariale/croisee/CroiseeComplementPanel";

const C = "10000000-0000-4000-8000-000000000001";
const scope = { from: "2026-01", to: "2026-10", service: "all" };
const data = { build: { source: "payfit", referenceDate: "2026-10-31" }, persons: [], contracts: [{ contractKey: "C1_FICTIF", personKey: "P1_FICTIF", startDate: "2024-01-01" }, { contractKey: "C2_FICTIF", personKey: "P2_FICTIF", startDate: "2023-01-01" }] };
const context = (chapter: string, patch: Partial<CroiseeContext> = {}): CroiseeContext => ({
  slug: "fictif", workspace: { id: "fictif", role: "editor", company: { id: C } }, canEdit: true, chapter: { id: chapter }, period: { year: 2026, from: "01", to: "10", months: ["2026-01", "2026-10"] }, settings: { confidentialite: { kind: "set", value: 5 } }, service: { value: undefined, label: "Tous les services" }, scenario: { selected: null }, href: () => "/e/fictif/paie", load: { kpi: async () => ({ collab: { data, chosen: "payfit", natures: { codes: ["01"] } }, input: { openMonths: [] } }), payroll: async () => ({ input: null, read: null }), scenario: async () => ({ kind: "nd", reason: "Fictif" }) }, ...patch,
} as unknown as CroiseeContext);
beforeEach(() => {
  vi.clearAllMocks(); mocks.document.mockResolvedValue(emptyComplements()); mocks.events.mockResolvedValue([]); mocks.scan.mockResolvedValue(null);
  mocks.births.mockReturnValue(new Map([["P1_FICTIF", "1988-06-01"], ["P2_FICTIF", "1987-06-01"]]));
  mocks.headcount.mockReturnValue({ kind: "exact", persons: 2, contractKeys: ["C1_FICTIF", "C2_FICTIF"] });
  mocks.pyramid.mockImplementation((_data, date, _opts, mode) => ({ kind: "value", mode, date, population: 2, classified: 2, missing: 0, reason: null, bands: [{ label: "Tranche fictive", count: 2 }] }));
});

describe("Lectures complémentaires communes à l'écran et à l'export", () => {
  it("réutilise Pyramide, garde 38,5 ans dans Excel et distingue durée du contrat / ancienneté légale", async () => {
    const ctx = context("effectifs");
    const model = await loadCroiseeComplements(ctx);
    const age = model.tables.find(t => t.id === "pyramide-age")!;
    expect(age.rows[0][1]).toEqual({ exact: 38.5 });
    const tenure = model.tables.find(t => t.id === "pyramide-tenure")!;
    expect(tenure.definition).toContain("aucune continuité ni reprise d’ancienneté légale");
    const sheets = await loadCroiseeComplementSheets(ctx);
    const ageSheet = sheets.find(s => s.note?.startsWith("Âges :"))!;
    expect(ageSheet.rowKinds?.[0]).toBe("etp");
    const buffer = await buildWorkbook({ title: "Compléments fictifs", workspaceName: "Fictif", generatedAt: "2026-12-04T10:00:00Z", filters: [], sources: [], definitions: [], sheets: [ageSheet] });
    const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(buffer as never);
    const sheet = workbook.worksheets[0];
    const found = sheet.getRows(1, sheet.rowCount)?.flatMap(r => r.values as never[]).find(v => v === 38.5);
    expect(found).toBe(38.5);
    const row = sheet.getRows(1, sheet.rowCount)?.find(r => r.getCell(2).value === 38.5)!;
    expect(row.getCell(2).numFmt).toContain("0.00");
    expect(JSON.stringify(sheets)).not.toMatch(/C1_FICTIF|P1_FICTIF|1988-06-01/);
    expect(mocks.document).toHaveBeenCalledTimes(1); // même contexte, même dossier écran/export.
  });
  it("ne rattache jamais un plan A→B au service de la base figée", async () => {
    const hypotheses: Hypothesis[] = [{ id: "d", kind: "depart", label: "NOM_FICTIF_SECRET", contractKey: "C1_FICTIF", lastPaidDate: "2026-05-31", exitCost: null }, { id: "ch", kind: "changement", label: "NOM_FICTIF_SECRET", contractKey: "C1_FICTIF", from: "2026-03", service: "B" }];
    const ctx = context("budget", { service: { value: "A", label: "A" } as CroiseeContext["service"], load: { scenario: async () => ({ kind: "value", full: { base: { refMonth: "2025-12", readAt: "2026-01-01T10:00:00Z", contracts: [{ contractKey: "C1_FICTIF", service: "A" }] } as BaseSnapshot, hypotheses, scenario: {} }, proj: { kind: "value", months: [] } as Projection }) } as CroiseeContext["load"] });
    const model = await loadCroiseeComplements(ctx);
    expect(model.tables).toHaveLength(3);
    expect(model.tables.every(t => !t.rows.length && t.reason?.includes("tous les services"))).toBe(true);
    expect(JSON.stringify(model.tables)).not.toContain("NOM_FICTIF_SECRET");
  });
  it("masque total et sous-groupes déclarés à l'écran comme en Excel", async () => {
    const e: ComplementEntry = { id: C, metric: "fixe-variable-rigidite", scope, label: "TOTAL_SECRET", value: "100000.00", unit: "eur", definition: "DEFINITION_SECRET", source: "SOURCE_SECRET", sourceDate: "2026-10-31", status: "documented", population: 12, updatedAt: "2026-12-04T10:00:00Z" };
    mocks.document.mockResolvedValue({ ...emptyComplements(), entries: [e, { ...e, id: "10000000-0000-4000-8000-000000000002", label: "A_SECRET", population: 11, value: "95000.00" }, { ...e, id: "10000000-0000-4000-8000-000000000003", label: "B_SECRET", population: 1, value: "5000.00" }] });
    const ctx = context("fixe-variable", { canEdit: false });
    const html = renderToStaticMarkup(await CroiseeComplementPanel({ ctx }));
    expect(html).toContain("éviter une déduction"); expect(html).not.toContain("_SECRET");
    const sheets = await loadCroiseeComplementSheets(ctx);
    expect(JSON.stringify(sheets)).not.toContain("_SECRET");
    expect(html).not.toContain("Ajouter une donnée sourcée");
  });
  it.each(["services", "periodes"])("masque l’indicateur de la société avant le filtre %s, à l’écran et en Excel", async variant => {
    const total: ComplementEntry = { id: C, metric: "fixe-variable-rigidite", scope, label: "TOTAL_INTERFILTRE_SECRET", value: "100000.00", unit: "eur", definition: "DEFINITION_INTERFILTRE_SECRET", source: "SOURCE_INTERFILTRE_SECRET", sourceDate: "2026-10-31", status: "documented", population: 12, updatedAt: "2026-12-04T10:00:00Z" };
    const a: ComplementEntry = { ...total, id: "10000000-0000-4000-8000-000000000002", label: "A_INTERFILTRE_SECRET", population: 11, value: "95000.00", scope: variant === "services" ? { ...scope, service: "service:A" } : { ...scope, to: "2026-09" } };
    const b: ComplementEntry = { ...total, id: "10000000-0000-4000-8000-000000000003", label: "B_INTERFILTRE_SECRET", population: 1, value: "5000.00", scope: variant === "services" ? { ...scope, service: "service:B" } : { ...scope, from: "2026-10", to: "2026-10" } };
    mocks.document.mockResolvedValue({ ...emptyComplements(), entries: [total, a, b] });
    const contexts = [context("fixe-variable", { canEdit: false }), context("fixe-variable", { canEdit: false, ...(variant === "services" ? { service: { value: "A", label: "A" } as CroiseeContext["service"] } : { period: { year: 2026, from: "01", to: "09", months: ["2026-01", "2026-09"] } as CroiseeContext["period"] }) })];
    for (const ctx of contexts) {
      const model = await loadCroiseeComplements(ctx);
      expect(model.entries).toHaveLength(1); // Le petit groupe est hors du filtre.
      expect(model.visibility.get(model.entries[0].id)).toContain("tous les services");
      const html = renderToStaticMarkup(await CroiseeComplementPanel({ ctx }));
      expect(html).toContain("éviter une déduction"); expect(html).not.toContain("INTERFILTRE_SECRET");
      const sheets = await loadCroiseeComplementSheets(ctx);
      expect(JSON.stringify(sheets)).not.toContain("INTERFILTRE_SECRET");
      expect(sheets.find(s => s.name === "Compléments documentés")!.rows[0][5]).toHaveProperty("nd");
    }
  });
  it("conserve un commentaire mensuel et les destinations du glossaire même si la source est n.d.", async () => {
    const comment: ComplementEntry = { id: C, metric: "commentaire", scope: { ...scope, from: scope.to }, label: "Revue octobre", value: "Commentaire de gestion fictif", unit: "texte", definition: "Commentaire mensuel", source: "Revue fictive", sourceDate: "2026-10-31", status: "documented", population: null, updatedAt: "2026-12-04T10:00:00Z" };
    mocks.document.mockResolvedValue({ ...emptyComplements(), entries: [comment] });
    const ctx = context("synthese");
    const html = renderToStaticMarkup(await CroiseeComplementPanel({ ctx }));
    expect(html).toContain("Commentaire de gestion fictif");
    expect(html).toContain("def-croisee-commentaire");
    expect(html).not.toContain('class="tag">Prévu');
    expect(JSON.stringify(await loadCroiseeComplementSheets(ctx))).toContain("Commentaire de gestion fictif");
  });
  it("ne rend jamais modifiable un dossier illisible et exporte sa raison", async () => {
    mocks.document.mockRejectedValue(new Error("Corruption fictive"));
    const ctx = context("absences");
    const html = renderToStaticMarkup(await CroiseeComplementPanel({ ctx }));
    expect(html).toContain("n’ont pas été remplacées"); expect(html).not.toContain("Ajouter une donnée sourcée");
    const sheets: SheetSpec[] = await loadCroiseeComplementSheets(ctx);
    expect(sheets.some(s => s.name === "Compléments indisponibles")).toBe(true);
    expect(html).toContain("def-croisee-arrets");
  });
});
