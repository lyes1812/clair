import { describe, it, expect } from "vitest";
import { parseRhPayslipScan, type RhPayslipScan } from "@/lib/payroll/rh-payslips";
import { unreadRhPayslip } from "@/lib/payroll/rh-payslips-reader";
import type { CounterObservation, PrintedCounters, SeniorityDurationObservation } from "@/lib/payroll/rh-payslip-supplements";
const scan = (): RhPayslipScan => ({ version: 1, id: "00000000-0000-4000-8000-000000000001", payrollSyncId: "00000000-0000-4000-8000-000000000002", companyId: "societe-fictive", from: "2026-02", to: "2026-02", status: "partial", startedAt: "2026-03-01T10:00:00Z", finishedAt: "2026-03-01T10:01:00Z", closedMonths: ["2026-02"], unavailableMonths: [], totalCollaborators: 1, completedCollaborators: 1, checkedPayslips: 1, records: [{ month: "2026-02", contractId: "contrat-fictif", collaboratorId: "personne-fictive", payslipId: "bulletin-fictif", pdfHash: "a".repeat(64), ...unreadRhPayslip("pdf-unavailable") }], issues: [] });
describe("Dossier des observations de bulletin", () => {
  it("conserve une valeur avec preuve, jamais le texte du bulletin", () => {
    const data = scan(); data.records[0].fields.baseSalaryCents = { status: "value", value: 123456, code: "explicit-value", page: 1, line: 12 };
    expect(parseRhPayslipScan(data)?.records[0].fields.baseSalaryCents.value).toBe(123456);
    expect(parseRhPayslipScan({ ...data, text: "PDF_FICTIF_INTERDIT" })).toBeNull();
  });
  it("rejette une valeur sans empreinte ou référence, une valeur non entière et un autre mois", () => {
    const data = scan(); data.records[0].fields.baseSalaryCents = { status: "value", value: 123456, code: "explicit-value", page: 1, line: 12 };
    for (const change of [{ pdfHash: null }, { month: "2026-03" }]) expect(parseRhPayslipScan({ ...data, records: [{ ...data.records[0], ...change }] })).toBeNull();
    for (const change of [{ page: null }, { value: 1.5 }, { value: -1 }, { value: "123456" }, { status: "missing" }]) expect(parseRhPayslipScan({ ...data, records: [{ ...data.records[0], fields: { ...data.records[0].fields, baseSalaryCents: { ...data.records[0].fields.baseSalaryCents, ...change } } }] })).toBeNull();
  });
  it("exige la convention du compteur et refuse de dupliquer le document", () => {
    const data = scan();
    data.records[0].fields.cpNBalanceDays4 = { status: "value", value: 123400, code: "explicit-value", page: 1, line: 30 };
    expect(parseRhPayslipScan(data)).toBeNull();
    data.records[0].fields.cpNBalanceDays4.dayBasis = "jours-ouvres";
    expect(parseRhPayslipScan(data)).not.toBeNull();
    expect(parseRhPayslipScan({ ...data, records: [data.records[0], data.records[0]] })).toBeNull();
  });
  it("n’admet pas un dossier complet avec contrôle restant ou parcours inachevé", () => {
    expect(parseRhPayslipScan({ ...scan(), status: "complete" })).toBeNull();
    expect(parseRhPayslipScan({ ...scan(), completedCollaborators: 0 })).toBeNull();
    expect(parseRhPayslipScan({ ...scan(), checkedPayslips: 2 })).toBeNull();
  });
});

const counter = (value4: number | null, unit: CounterObservation["unit"] = "unknown"): CounterObservation => ({ status: value4 === null ? "missing" : "value", value4, unit, code: value4 === null ? "not-present" : "explicit-value", page: value4 === null ? null : 1, line: value4 === null ? null : 30 });
const counters = (): PrintedCounters => ({ cpN: counter(123_400), cpN1: counter(null), rtt: counter(35_000, "hours") });
const duration = (): SeniorityDurationObservation => ({ status: "value", code: "explicit-value", page: 1, line: 4, years: 2, months: null, days: null });
describe("Faits imprimés complémentaires — schéma compatible", () => {
  it("conserve un ancien scan sans inventer des champs nouvellement lus", () => {
    const legacy = scan(); delete legacy.records[0].counters; delete legacy.records[0].seniorityDuration;
    const parsed = parseRhPayslipScan(legacy);
    expect(parsed).not.toBeNull();
    expect(parsed!.records[0]).not.toHaveProperty("counters");
    expect(parsed!.records[0]).not.toHaveProperty("seniorityDuration");
  });
  it("accepte un nombre imprimé d’unité inconnue et une durée de précision annuelle sans zéro implicite", () => {
    const data = scan(); data.records[0].counters = counters(); data.records[0].seniorityDuration = duration();
    const parsed = parseRhPayslipScan(data)!;
    expect(parsed.records[0].counters?.cpN).toEqual(counter(123_400));
    expect(parsed.records[0].seniorityDuration).toEqual(duration());
    expect(parsed.records[0].fields.seniorityDate.value).toBeNull();
  });
  it("exige la preuve et l’unité/convention explicites sans qualifier un nombre inconnu de jours", () => {
    const data = scan(); data.records[0].counters = counters();
    data.records[0].pdfHash = null; expect(parseRhPayslipScan(data)).toBeNull();
    data.records[0].pdfHash = "a".repeat(64);
    data.records[0].counters.cpN.unit = "days"; expect(parseRhPayslipScan(data)).toBeNull();
    data.records[0].counters.cpN.dayBasis = "jours-ouvres"; expect(parseRhPayslipScan(data)).not.toBeNull();
    data.records[0].counters.cpN.unit = "unknown"; expect(parseRhPayslipScan(data)).toBeNull();
    delete data.records[0].counters.cpN.dayBasis;
    data.records[0].counters.cpN.value4 = 1.5; expect(parseRhPayslipScan(data)).toBeNull();
  });
  it("borne les composantes de durée et refuse l’absence complète ou les données cachées sous missing/review", () => {
    for (const patch of [{ years: 81 }, { months: 12 }, { days: 32 }, { years: -1 }, { years: null, months: null, days: null }, { status: "review", code: "date-invalid" }, { status: "missing", code: "not-present" }, { page: null }, { texte: "TEXTE_FICTIF_INTERDIT" }]) {
      const data = scan(); data.records[0].seniorityDuration = { ...duration(), ...patch } as SeniorityDurationObservation;
      expect(parseRhPayslipScan(data)).toBeNull();
    }
  });
});
