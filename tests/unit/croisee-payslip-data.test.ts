import { beforeEach, describe, expect, it, vi } from "vitest";
import { complementSheets } from "@/lib/croisee/complements-model";
import type { RhPayslipField, RhPayslipScan } from "@/lib/payroll/rh-payslips";
import type { CroiseeContext } from "@/app/e/[slug]/studio-rh/masse-salariale/croisee/context";
const m = vi.hoisted(() => ({ scan: vi.fn(), active: vi.fn() }));
vi.mock("@/lib/payroll/rh-payslips-store", () => ({ loadRhPayslipScan: (...args: unknown[]) => m.scan(...args) }));
vi.mock("@/lib/connectors/sync", () => ({ activeSync: (...args: unknown[]) => m.active(...args) }));
import { buildCroiseePayslipTables, loadCroiseePayslipTables } from "@/app/e/[slug]/studio-rh/masse-salariale/croisee/CroiseePayslip-data";

const SYNC = "10000000-0000-4000-8000-000000000001";
const fields: RhPayslipField[] = ["baseSalaryCents", "overtimeHours4", "overtimeGrossCents", "iccpGrossCents", "cpNBalanceDays4", "cpN1BalanceDays4", "rttBalanceDays4", "seniorityDate"];
const record = (key: string, month = "2026-10", values: Partial<Record<RhPayslipField, number | string>> = {}) => ({
  month, contractId: `CONTRAT_SECRET_${key}`, payslipId: `PDF_SECRET_${key}_${month}`, collaboratorId: `PERSONNE_SECRET_${key}`, pdfHash: "a".repeat(64), parserVersion: "fictif-v1",
  fields: Object.fromEntries(fields.map(field => [field, values[field] === undefined ? { status: "missing", value: null, code: "not-present", page: null, line: null } : { status: "value", value: values[field], code: "explicit-value", page: 1, line: 12, ...(["cpNBalanceDays4", "cpN1BalanceDays4", "rttBalanceDays4"].includes(field) ? { dayBasis: "jours-ouvres" } : {}) }])) as RhPayslipScan["records"][number]["fields"],
});
const scan = (): RhPayslipScan => ({ version: 1, id: "10000000-0000-4000-8000-000000000002", payrollSyncId: SYNC, companyId: "fictif-a", from: "2026-09", to: "2026-11", status: "complete", startedAt: "2026-12-05T10:00:00Z", finishedAt: "2026-12-05T10:05:00Z", closedMonths: ["2026-09", "2026-10", "2026-11"], unavailableMonths: [], totalCollaborators: 2, completedCollaborators: 2, checkedPayslips: 3, records: [record("A", "2026-09", { cpNBalanceDays4: 900_000, baseSalaryCents: 2_000_00 }), record("A", "2026-10", { baseSalaryCents: 2_000_00, overtimeHours4: 15_000, overtimeGrossCents: 3_000, iccpGrossCents: 12_345, cpNBalanceDays4: 12_500, cpN1BalanceDays4: 80_000, rttBalanceDays4: -5_000 }), record("B", "2026-10", { baseSalaryCents: 3_000_00, overtimeHours4: 22_500, overtimeGrossCents: 4_500, cpNBalanceDays4: 27_500, cpN1BalanceDays4: 20_000 })], issues: [] });
const input = (): Parameters<typeof buildCroiseePayslipTables>[0] => ({ scan: scan(), chapter: "fixe-variable", months: ["2026-10"], canEdit: true, threshold: 5 });
const source = () => ({ id: SYNC, summary: { company: { id: "fictif-a" } } });
const context = (patch: Record<string, unknown> = {}) => ({ chapter: { id: "fixe-variable" }, workspace: { id: "fictif" }, service: { value: undefined }, settings: { confidentialite: { kind: "set", value: 5 } }, canEdit: true, period: { months: ["2026-10"] }, load: { payroll: async () => ({ source: "payfit", read: { syncId: SYNC } }) }, ...patch }) as unknown as CroiseeContext;
beforeEach(() => { vi.clearAllMocks(); m.scan.mockResolvedValue(scan()); m.active.mockResolvedValue(source()); });

describe("Croisée : sommes explicites des bulletins et couverture", () => {
  it("reproduit une référence calculée à la main sans qualifier le salaire affiché de fixe contractuel", () => {
    const tables = buildCroiseePayslipTables(input());
    expect(tables.map(table => table.rows[0])).toEqual([["2026-10", 500_000, 2, 2, 2], ["2026-10", 37_500, 2, 2, 2], ["2026-10", 7_500, 2, 2, 2], ["2026-10", 12_345, 2, 2, 1]]);
    expect(tables[0].title).toBe("Salaire de base affiché dans les bulletins");
    expect(tables[0].definition).toContain("n’établit ni le fixe contractuel");
    expect(tables[0].columns[1].label).toBe("Somme des valeurs lues (€ brut)");
    expect(tables[1].columns[1].label).toContain("heures");
    expect(tables[1].columns[1].kind).toBe("etp");
    expect(tables[3].reason).toContain("Couverture limitée");
    expect(tables[3].definition).toContain("ne constituent pas un total complet");
  });
  it("ne transforme ni l’absence d’une ligne, ni une revue, ni un PDF absent en zéro", () => {
    const x = input(); x.scan.records[1].fields.baseSalaryCents.status = "review"; x.scan.records[2].pdfHash = null;
    const table = buildCroiseePayslipTables(x)[0];
    expect(table.rows[0]).toEqual(["2026-10", { nd: expect.stringContaining("Aucune valeur explicite") }, 2, 1, 0]);
    const empty = buildCroiseePayslipTables({ ...input(), months: ["2026-11"] });
    expect(empty[0].rows[0]).toEqual(["2026-11", { nd: expect.any(String) }, 0, 0, 0]);
  });
  it("conserve un zéro explicitement lu et une somme hors précision en n.d.", () => {
    const x = input(); x.scan.records[1].fields.baseSalaryCents.value = 0; x.scan.records[2].fields.baseSalaryCents.value = 0;
    expect(buildCroiseePayslipTables(x)[0].rows[0][1]).toBe(0);
    x.scan.records[1].fields.baseSalaryCents.value = Number.MAX_SAFE_INTEGER; x.scan.records[2].fields.baseSalaryCents.value = Number.MAX_SAFE_INTEGER;
    expect(buildCroiseePayslipTables(x)[0].rows[0][1]).toEqual({ nd: "Somme hors précision entière." });
  });
  it("ne calcule aucune valeur pour un mois non couvert ou non clôturé", () => {
    const x = input(); x.scan.unavailableMonths = ["2026-10"];
    expect(buildCroiseePayslipTables(x)[0].rows[0].slice(1)).toEqual(Array.from({ length: 4 }, () => ({ nd: expect.any(String) })));
  });
});

describe("Croisée : stocks de congés au dernier mois sélectionné", () => {
  it("utilise uniquement les soldes du dernier mois et jamais la somme de deux mois", () => {
    const tables = buildCroiseePayslipTables({ ...input(), chapter: "absences", months: ["2026-09", "2026-10"] });
    expect(tables.map(table => table.rows[0])).toEqual([["2026-10", "Jours ouvrés", 40_000, 2, 2, 2], ["2026-10", "Jours ouvrés", 100_000, 2, 2, 2], ["2026-10", "Convention de jours non précisée", { nd: expect.any(String) }, 1, 1, 0]]);
    expect(tables[0].sourceDate).toBe("2026-10-31");
    expect(tables[0].definition).toContain("aucun cumul de mois");
    expect(tables[0].definition).toContain("jours ouvrés/ouvrables ne sont pas convertis ni mélangés");
    expect(tables[2].rows).toContainEqual(["2026-10", "Jours ouvrés", -5_000, 1, 1, 1]);
  });
  it("ne reporte pas le stock d’octobre vers novembre ni vers un mois hors lecture", () => {
    const november = buildCroiseePayslipTables({ ...input(), chapter: "absences", months: ["2026-10", "2026-11"] });
    expect(november.every(table => typeof table.rows[0][2] === "object" && "nd" in table.rows[0][2])).toBe(true);
    const outside = buildCroiseePayslipTables({ ...input(), chapter: "absences", months: ["2026-12"] });
    expect(outside[0].rows[0][2]).toEqual({ nd: expect.stringContaining("aucun solde d’un autre mois") });
  });
  it("sépare les conventions de jours et refuse une somme si la convention est inconnue", () => {
    const x = input(); x.scan.records[2].fields.cpNBalanceDays4.dayBasis = "jours-ouvrables";
    let table = buildCroiseePayslipTables({ ...x, chapter: "absences" })[0];
    expect(table.rows).toContainEqual(["2026-10", "Jours ouvrés", 12_500, 1, 1, 1]);
    expect(table.rows).toContainEqual(["2026-10", "Jours ouvrables", 27_500, 1, 1, 1]);
    x.scan.records[2].fields.cpNBalanceDays4.dayBasis = "jours-non-precises";
    table = buildCroiseePayslipTables({ ...x, chapter: "absences" })[0];
    expect(table.rows).toContainEqual(["2026-10", "Convention de jours non précisée", { nd: expect.stringContaining("aucune somme") }, 1, 1, 1]);
    x.canEdit = false; x.threshold = 2;
    expect(buildCroiseePayslipTables({ ...x, chapter: "absences" })[0].rows).toEqual([]);
  });
  it.each([12_500, 35_000])("exclut les compteurs d’une personne avec deux contrats au même mois, valeur répétée ou différente (%i)", repeated => {
    const x = input(); const extra = record("AUTRE-CONTRAT", "2026-10", { cpNBalanceDays4: repeated, baseSalaryCents: 50_000 });
    extra.collaboratorId = x.scan.records[1].collaboratorId;
    x.scan.records.push(extra);
    const before = JSON.stringify(x.scan);
    const table = buildCroiseePayslipTables({ ...x, chapter: "absences" })[0];
    expect(table.rows).toEqual([["2026-10", "Jours ouvrés", 27_500, 3, 3, 1]]);
    expect(table.reason).toContain("compteurs ambigus");
    expect(JSON.stringify(x.scan)).toBe(before);
    // Les gains sont contractuels : leur somme ne subit pas la règle de stock.
    expect(buildCroiseePayslipTables(x)[0].rows[0][1]).toBe(550_000);
    x.scan.records = x.scan.records.filter(record => record.month === "2026-10");
    x.canEdit = false; x.threshold = 2;
    expect(buildCroiseePayslipTables({ ...x, chapter: "absences" })[0].rows).toEqual([]);
  });
});

describe("Croisée : confidentialité avant filtre et absence de données individuelles", () => {
  it("masque tout l’indicateur si un autre mois contient un petit groupe", () => {
    const x = input(); x.canEdit = false; x.threshold = 2;
    const tables = buildCroiseePayslipTables(x);
    expect(tables[0].rows).toEqual([]); // septembre : une seule personne, hors mois demandé
    expect(tables[0].reason).toContain("toutes les périodes");
    const allMonths = buildCroiseePayslipTables({ ...x, months: ["2026-09", "2026-10"] });
    expect(allMonths[0].rows).toEqual([]);
  });
  it("contrôle le groupe de valeurs manquantes et déduplique les personnes", () => {
    const x = input(); x.scan.records = x.scan.records.filter(record => record.month === "2026-10"); x.canEdit = false; x.threshold = 2;
    const tables = buildCroiseePayslipTables(x);
    expect(tables[0].rows).toHaveLength(1);
    expect(tables[3].rows).toEqual([]); // une ICCP renseignée, une manquante
    x.scan.records[1].collaboratorId = x.scan.records[0].collaboratorId;
    expect(buildCroiseePayslipTables(x)[0].rows).toEqual([]);
    x.threshold = null;
    expect(buildCroiseePayslipTables(x)[0].reason).toContain("Seuil");
  });
  it("les tables et exports ne contiennent ni identifiants, dates individuelles, hash ni extrait PDF", () => {
    const x = input(); x.scan.records[0].fields.seniorityDate = { status: "value", value: "1988-01-03", code: "explicit-value", page: 1, line: 3 };
    const tables = buildCroiseePayslipTables(x);
    const text = JSON.stringify({ tables, sheets: complementSheets([], tables, true, 5, new Map()) });
    for (const secret of ["PERSONNE_SECRET", "CONTRAT_SECRET", "PDF_SECRET", "1988-01-03", "a".repeat(64)]) expect(text).not.toContain(secret);
    expect(text).toContain("lecture 2026-12-05"); expect(text).toContain("Somme des valeurs lues");
  });
});

describe("Croisée : lecture attachée à la société et à la paie courantes", () => {
  it("charge uniquement le scan de la société sélectionnée et le sync courant", async () => {
    expect(await loadCroiseePayslipTables(context())).toHaveLength(4);
    expect(m.scan).toHaveBeenCalledWith("fictif"); expect(m.active).toHaveBeenCalledWith("fictif", "payfit");
  });
  it("ne lit aucune source sous filtre de service ni si la source RH est DSN", async () => {
    expect((await loadCroiseePayslipTables(context({ service: { value: "A" } })))[0].reason).toContain("historique");
    expect(m.scan).not.toHaveBeenCalled();
    expect(await loadCroiseePayslipTables(context({ load: { payroll: async () => ({ source: "dsn", read: null }) } }))).toEqual([]);
    expect(m.scan).not.toHaveBeenCalled();
  });
  it.each(["running", "failed"] as const)("ne substitue pas un ancien résultat si le scan est %s", async status => {
    m.scan.mockResolvedValue({ ...scan(), status });
    const tables = await loadCroiseePayslipTables(context()); expect(tables[0].rows).toEqual([]); expect(tables[0].reason).toMatch(/en cours|interrompue/);
  });
  it("accepte la couverture partielle explicitement identifiée mais bloque une société ou un sync différent", async () => {
    m.scan.mockResolvedValueOnce({ ...scan(), status: "partial" }); expect(await loadCroiseePayslipTables(context())).toHaveLength(4);
    m.scan.mockResolvedValueOnce({ ...scan(), companyId: "fictif-b" }); expect((await loadCroiseePayslipTables(context()))[0].rows).toEqual([]);
    m.scan.mockResolvedValueOnce({ ...scan(), payrollSyncId: "autre" }); expect((await loadCroiseePayslipTables(context()))[0].reason).toContain("ne correspond pas");
  });
  it("bloque une modification de source durant la lecture et ne crée pas de données en absence de scan", async () => {
    m.active.mockResolvedValueOnce(source()).mockResolvedValueOnce({ ...source(), id: "autre" });
    expect((await loadCroiseePayslipTables(context()))[0].reason).toContain("changé pendant");
    m.scan.mockResolvedValue(null); expect((await loadCroiseePayslipTables(context()))[0].rows).toEqual([]);
  });
});
