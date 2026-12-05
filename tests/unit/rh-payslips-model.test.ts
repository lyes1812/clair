import { describe, it, expect } from "vitest";
import { parseRhPayslipScan, type RhPayslipScan } from "@/lib/payroll/rh-payslips";
import { unreadRhPayslip } from "@/lib/payroll/rh-payslips-reader";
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
