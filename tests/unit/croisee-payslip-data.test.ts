import { beforeEach, describe, expect, it, vi } from "vitest";
import { complementSheets } from "@/lib/croisee/complements-model";
import type { RhPayslipField, RhPayslipScan } from "@/lib/payroll/rh-payslips";
import type { CounterObservation, PrintedCounters, SeniorityDurationObservation } from "@/lib/payroll/rh-payslip-supplements";
import type { CroiseeContext } from "@/app/e/[slug]/studio-rh/masse-salariale/croisee/context";
import { emptyCounterUnits, type CounterUnitRule, type CounterUnitsDocument } from "@/lib/payroll/counter-unit-settings";
const m = vi.hoisted(() => ({ scan: vi.fn(), active: vi.fn(), units: vi.fn() }));
vi.mock("@/lib/payroll/rh-payslips-store", () => ({ loadRhPayslipScan: (...args: unknown[]) => m.scan(...args) }));
vi.mock("@/lib/connectors/sync", () => ({ activeSync: (...args: unknown[]) => m.active(...args) }));
vi.mock("@/lib/payroll/counter-unit-settings-store", () => ({ loadCounterUnits: (...args: unknown[]) => m.units(...args) }));
import { buildCroiseePayslipTables, loadCroiseePayslipTables } from "@/app/e/[slug]/studio-rh/masse-salariale/croisee/CroiseePayslip-data";

const SYNC = "10000000-0000-4000-8000-000000000001";
const fields: RhPayslipField[] = ["baseSalaryCents", "overtimeHours4", "overtimeGrossCents", "iccpGrossCents", "cpNBalanceDays4", "cpN1BalanceDays4", "rttBalanceDays4", "seniorityDate"];
const record = (key: string, month = "2026-10", values: Partial<Record<RhPayslipField, number | string>> = {}): RhPayslipScan["records"][number] => ({
  month, contractId: `CONTRAT_SECRET_${key}`, payslipId: `PDF_SECRET_${key}_${month}`, collaboratorId: `PERSONNE_SECRET_${key}`, pdfHash: "a".repeat(64), parserVersion: "fictif-v1",
  fields: Object.fromEntries(fields.map(field => [field, values[field] === undefined ? { status: "missing", value: null, code: "not-present", page: null, line: null } : { status: "value", value: values[field], code: "explicit-value", page: 1, line: 12, ...(["cpNBalanceDays4", "cpN1BalanceDays4", "rttBalanceDays4"].includes(field) ? { dayBasis: "jours-ouvres" } : {}) }])) as RhPayslipScan["records"][number]["fields"],
});

const printedCounter = (value4: number | null, unit: CounterObservation["unit"] = "unknown", dayBasis?: CounterObservation["dayBasis"]): CounterObservation => ({ status: value4 === null ? "missing" : "value", value4, unit, code: value4 === null ? "not-present" : "explicit-value", page: value4 === null ? null : 1, line: value4 === null ? null : 30, ...(dayBasis ? { dayBasis } : {}) });
const printedCounters = (cpN = 35_000): PrintedCounters => ({ cpN: printedCounter(cpN), cpN1: printedCounter(null), rtt: printedCounter(22_500, "hours") });
const printedDuration = (years: number | null, months: number | null = null, days: number | null = null): SeniorityDurationObservation => ({ status: "value", code: "explicit-value", page: 1, line: 4, years, months, days });
const printedInput = () => {
  const x = input(); x.scan.records = x.scan.records.filter(record => record.month === "2026-10");
  for (const record of x.scan.records) { record.counters = printedCounters(); record.seniorityDuration = printedDuration(2); }
  return x;
};
describe("Croisée : nombres des compteurs et durées tels qu’imprimés", () => {
  it("montre les nombres d’unité inconnue sans leur inventer des jours ou une somme", () => {
    const tables = buildCroiseePayslipTables({ ...printedInput(), chapter: "absences" });
    const table = tables.find(table => table.id === "payslip-counter-cpN")!;
    expect(table.rows).toEqual([["2026-10", 35_000, "Unité non précisée", 2]]);
    expect(table.columns[1].label).toBe("Solde affiché");
    expect(table.definition).toContain("Aucune somme");
    expect(tables.find(table => table.id === "payslip-cpNBalanceDays4")!.rows[0][2]).toEqual({ nd: expect.stringContaining("aucune somme") });
    expect(tables.find(table => table.id === "payslip-counter-rtt")!.rows).toEqual([["2026-10", 22_500, "Heures", 2]]);
  });
  it("sépare valeurs, unités et conventions même lorsque les nombres imprimés sont égaux", () => {
    const x = printedInput(); x.scan.records[1].counters!.cpN = printedCounter(35_000, "days", "jours-ouvres");
    const table = buildCroiseePayslipTables({ ...x, chapter: "absences" }).find(table => table.id === "payslip-counter-cpN")!;
    expect(table.rows).toHaveLength(2);
    expect(table.rows).toContainEqual(["2026-10", 35_000, "Unité non précisée", 1]);
    expect(table.rows).toContainEqual(["2026-10", 35_000, "Jours ouvrés", 1]);
    expect(buildCroiseePayslipTables({ ...x, chapter: "absences" }).find(table => table.id === "payslip-cpNBalanceDays4")!.rows).toContainEqual(["2026-10", "Jours ouvrés", 35_000, 2, 2, 1]);
  });
  it("affiche les seules composantes d’ancienneté imprimées et ne calcule ni moyenne ni date", () => {
    const x = printedInput(); x.scan.records[1].seniorityDuration = printedDuration(2, 0, 3);
    const table = buildCroiseePayslipTables({ ...x, chapter: "effectifs" })[0];
    expect(table.rows).toContainEqual(["2026-10", "2 ans", 1]);
    expect(table.rows).toContainEqual(["2026-10", "2 ans · 0 mois · 3 jours", 1]);
    expect(table.definition).toContain("Aucune moyenne");
    expect(table.definition).toContain("zéro mois");
    expect(JSON.stringify(table)).not.toMatch(/PERSONNE_SECRET|CONTRAT_SECRET|PDF_SECRET|2022-01-01/);
  });
  it("ne prend pas une ancienne version non lue pour une absence ou une durée nulle", () => {
    const table = buildCroiseePayslipTables({ ...input(), chapter: "effectifs" })[0];
    expect(table.rows).toEqual([["2026-10", { nd: expect.stringContaining("non lue par cette version") }, 2]]);
    expect(buildCroiseePayslipTables({ ...printedInput(), chapter: "effectifs", months: ["2026-11"] })[0].rows).toEqual([]);
  });
  it("exclut les compteurs et durées des personnes à plusieurs bulletins sans muter le scan", () => {
    const x = printedInput(); const extra = structuredClone(x.scan.records[0]); extra.contractId += "-second"; extra.payslipId += "-second"; x.scan.records.push(extra);
    const before = JSON.stringify(x.scan);
    const counters = buildCroiseePayslipTables({ ...x, chapter: "absences" }).find(table => table.id === "payslip-counter-cpN")!;
    expect(counters.rows).toContainEqual(["2026-10", 35_000, "Unité non précisée", 1]);
    expect(counters.rows).toContainEqual(["2026-10", { nd: expect.stringContaining("plusieurs bulletins") }, "Unité non disponible", 1]);
    const tenure = buildCroiseePayslipTables({ ...x, chapter: "effectifs" })[0];
    expect(tenure.rows).toContainEqual(["2026-10", "2 ans", 1]);
    expect(tenure.rows).toContainEqual(["2026-10", { nd: expect.stringContaining("plusieurs bulletins") }, 1]);
    expect(JSON.stringify(x.scan)).toBe(before);
  });
  it("masque toute la répartition sur tous les mois dès qu’un petit groupe de valeur, unité ou durée existe", () => {
    const x = printedInput(); x.canEdit = false; x.threshold = 2;
    expect(buildCroiseePayslipTables({ ...x, chapter: "effectifs" })[0].rows).toEqual([["2026-10", "2 ans", 2]]);
    x.scan.records[1].seniorityDuration = printedDuration(2, 0);
    expect(buildCroiseePayslipTables({ ...x, chapter: "effectifs" })[0].rows).toEqual([]);
    x.scan.records.push({ ...record("ANCIEN", "2026-09"), counters: printedCounters(1) });
    expect(buildCroiseePayslipTables({ ...x, chapter: "absences" }).filter(table => table.id === "payslip-counter-cpN" || table.id === "payslip-cpNBalanceDays4").every(table => table.rows.length === 0)).toBe(true);
  });
  it("ne reporte aucune durée ni compteur vers un mois non couvert", () => {
    const x = printedInput();
    const counters = buildCroiseePayslipTables({ ...x, chapter: "absences", months: ["2026-12"] }).find(table => table.id === "payslip-counter-cpN")!;
    expect(counters.rows[0][1]).toEqual({ nd: expect.stringContaining("aucun compteur d’un autre mois") });
    expect(buildCroiseePayslipTables({ ...x, chapter: "effectifs", months: ["2026-12"] })[0].rows[0][1]).toEqual({ nd: expect.stringContaining("aucune durée d’un autre mois") });
  });
});
const scan = (): RhPayslipScan => ({ version: 1, id: "10000000-0000-4000-8000-000000000002", payrollSyncId: SYNC, companyId: "fictif-a", from: "2026-09", to: "2026-11", status: "complete", startedAt: "2026-12-05T10:00:00Z", finishedAt: "2026-12-05T10:05:00Z", closedMonths: ["2026-09", "2026-10", "2026-11"], unavailableMonths: [], totalCollaborators: 2, completedCollaborators: 2, checkedPayslips: 3, records: [record("A", "2026-09", { cpNBalanceDays4: 900_000, baseSalaryCents: 2_000_00 }), record("A", "2026-10", { baseSalaryCents: 2_000_00, overtimeHours4: 15_000, overtimeGrossCents: 3_000, iccpGrossCents: 12_345, cpNBalanceDays4: 12_500, cpN1BalanceDays4: 80_000, rttBalanceDays4: -5_000 }), record("B", "2026-10", { baseSalaryCents: 3_000_00, overtimeHours4: 22_500, overtimeGrossCents: 4_500, cpNBalanceDays4: 27_500, cpN1BalanceDays4: 20_000 })], issues: [] });
const input = (): Parameters<typeof buildCroiseePayslipTables>[0] => ({ scan: scan(), chapter: "fixe-variable", months: ["2026-10"], canEdit: true, threshold: 5 });
const source = () => ({ id: SYNC, summary: { company: { id: "fictif-a" } } });
const context = (patch: Record<string, unknown> = {}) => ({ chapter: { id: "fixe-variable" }, workspace: { id: "fictif" }, service: { value: undefined }, settings: { confidentialite: { kind: "set", value: 5 } }, canEdit: true, period: { months: ["2026-10"] }, load: { payroll: async () => ({ source: "payfit", read: { syncId: SYNC } }) }, ...patch }) as unknown as CroiseeContext;
beforeEach(() => { vi.clearAllMocks(); m.scan.mockResolvedValue(scan()); m.active.mockResolvedValue(source()); m.units.mockResolvedValue(emptyCounterUnits()); });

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

const unitRule = (patch: Partial<CounterUnitRule> = {}): CounterUnitRule => ({ id: "00000000-0000-4000-8000-000000000001", counter: "cpN", unit: "jours-ouvres", from: "2026-10", to: "2026-10", active: true, confirmedAt: "2026-12-05T10:00:00Z", confirmedBy: "IDENTITE_FICTIVE_PRIVEE", ...patch });
const unitDocument = (rule = unitRule()): CounterUnitsDocument => ({ version: 1, revision: 1, rules: [rule] });
const totalFor = (x: Parameters<typeof buildCroiseePayslipTables>[0], id = "cpNBalanceDays4") => buildCroiseePayslipTables({ ...x, chapter: "absences" }).find(table => table.id === `payslip-${id}`)!;
describe("Croisée : unités des stocks confirmées par société et compteur", () => {
  it("reproduit exactement 1,25 + 2,75 = 4,00 sans changer les faits imprimés", () => {
    const x = printedInput(); x.scan.records[0].counters!.cpN = printedCounter(12_500); x.scan.records[1].counters!.cpN = printedCounter(27_500);
    const before = JSON.stringify(x.scan);
    const t = totalFor({ ...x, counterUnits: unitDocument() });
    expect(t.rows).toEqual([["2026-10", "Jours ouvrés", 40_000, 2, 2, 2]]);
    expect(t.columns[2].label).toBe("Somme des soldes lus");
    expect(t.source).toContain("confirmés le 2026-12-05"); expect(t.source).toContain("2026-10 → 2026-10"); expect(t.source).not.toContain("IDENTITE_FICTIVE_PRIVEE");
    const sheet = complementSheets([], [t], true, 5, new Map())[0];
    expect(sheet.columns[2].kind).toBe("etp"); expect(sheet.rows[0][2]).toBe(40_000); expect(JSON.stringify(sheet)).toContain("confirmés le 2026-12-05"); expect(JSON.stringify(sheet)).not.toContain("IDENTITE_FICTIVE_PRIVEE");
    const raw = buildCroiseePayslipTables({ ...x, chapter: "absences", counterUnits: unitDocument() }).find(table => table.id === "payslip-counter-cpN")!;
    expect(raw.rows.map(row => row[2])).toEqual(["Unité non précisée", "Unité non précisée"]);
    expect(JSON.stringify(x.scan)).toBe(before);
    expect(totalFor(x).rows[0][2]).toEqual({ nd: expect.any(String) });
  });
  it("ne confirme ni les autres compteurs, ni un mois hors période", () => {
    const x = printedInput(); for (const r of x.scan.records) r.counters!.cpN1 = printedCounter(20_000);
    expect(totalFor({ ...x, counterUnits: unitDocument() }, "cpN1BalanceDays4").rows[0][2]).toEqual({ nd: expect.any(String) });
    expect(totalFor({ ...x, counterUnits: unitDocument(unitRule({ from: "2026-09", to: "2026-09" })) }).rows[0][2]).toEqual({ nd: expect.any(String) });
    expect(totalFor({ ...x, months: ["2026-09", "2026-10"], counterUnits: unitDocument() }).rows[0][2]).toBe(70_000);
  });
  it("garde les heures sans conversion et les nombres négatifs et nuls explicites", () => {
    const x = printedInput(); x.scan.records[0].counters!.cpN = printedCounter(-5_000); x.scan.records[1].counters!.cpN = printedCounter(0);
    expect(totalFor({ ...x, counterUnits: unitDocument(unitRule({ unit: "hours" })) }).rows).toEqual([["2026-10", "Heures", -5_000, 2, 2, 2]]);
    expect(totalFor(x, "rttBalanceDays4").rows).toEqual([["2026-10", "Heures", 45_000, 2, 2, 2]]);
  });
  it.each([printedCounter(10_000, "hours"), printedCounter(10_000, "days", "jours-ouvrables")])("bloque toute somme du compteur si un bulletin contredit le réglage", observation => {
    const x = printedInput(); x.scan.records[0].counters!.cpN = observation;
    const t = totalFor({ ...x, counterUnits: unitDocument() });
    expect(t.rows).toHaveLength(1); expect(t.rows[0][2]).toEqual({ nd: expect.stringContaining("toute la somme") });
    expect(t.reason).toContain("Conflit");
    expect(buildCroiseePayslipTables({ ...x, chapter: "absences", counterUnits: unitDocument() }).find(table => table.id === "payslip-counter-cpN")!.rows).toHaveLength(2);
  });
  it("ne remplace aucun manque par zéro et signale une somme hors précision", () => {
    const x = printedInput(); x.scan.records[0].counters!.cpN = printedCounter(null);
    let t = totalFor({ ...x, counterUnits: unitDocument() }); expect(t.rows[0][2]).toBe(35_000); expect(t.rows[0][5]).toBe(1); expect(t.rows[1][2]).toEqual({ nd: expect.any(String) });
    for (const r of x.scan.records) r.counters!.cpN = printedCounter(Number.MAX_SAFE_INTEGER);
    t = totalFor({ ...x, counterUnits: unitDocument() }); expect(t.rows[0][2]).toEqual({ nd: "Somme hors précision entière." });
  });
  it("n’invente pas un nombre pour un ancien champ n.d. et exclut toujours les doubles bulletins", () => {
    const old = input(); for (const r of old.scan.records) r.fields.cpNBalanceDays4 = { status: "review", value: null, code: "unit-unconfirmed", page: 1, line: 12 };
    expect(totalFor({ ...old, counterUnits: unitDocument() }).rows[0][2]).toEqual({ nd: expect.any(String) });
    const x = printedInput(); const duplicate = structuredClone(x.scan.records[0]); duplicate.payslipId += "-second"; duplicate.contractId += "-second"; x.scan.records.push(duplicate);
    const t = totalFor({ ...x, counterUnits: unitDocument() }); expect(t.rows[0][2]).toBe(35_000); expect(t.rows[0][5]).toBe(1);
  });
  it("masque les unités résolues avant filtre si un autre mois contient un petit groupe", () => {
    const x = printedInput(); x.canEdit = false; x.threshold = 2;
    const old = record("HORS-PERIODE", "2026-09"); old.counters = printedCounters(); x.scan.records.push(old);
    const t = totalFor({ ...x, counterUnits: unitDocument(unitRule({ from: "2026-09" })) });
    expect(t.rows).toEqual([]); expect(t.reason).toContain("toutes les périodes");
  });
  it("ferme tous les totaux si les réglages sont illisibles, tout en conservant les distributions", async () => {
    for (const x of [input(), printedInput()]) expect(totalFor({ ...x, counterUnitsError: "Réglages illisibles" }).rows).toEqual([]);
    const x = printedInput(); expect(buildCroiseePayslipTables({ ...x, chapter: "absences", counterUnitsError: "Réglages illisibles" }).find(table => table.id === "payslip-counter-cpN")!.rows).toHaveLength(1);
    m.scan.mockResolvedValue(x.scan); m.units.mockRejectedValue(new Error("MESSAGE_PRIVÉ_FICTIF"));
    const tables = await loadCroiseePayslipTables(context({ chapter: { id: "absences" } }));
    expect(tables.find(table => table.id === "payslip-cpNBalanceDays4")!.rows).toEqual([]);
    expect(JSON.stringify(tables)).not.toContain("MESSAGE_PRIVÉ_FICTIF");
    expect(tables.find(table => table.id === "payslip-counter-cpN")!.rows).toHaveLength(1);
  });
});
