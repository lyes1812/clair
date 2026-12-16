import { describe, it, expect, vi } from "vitest";
import { ProviderError } from "@/lib/connectors/http";
import type { PayFitClient } from "@/lib/connectors/payfit/client";
import { readRhCollaborator, unreadRhPayslip, reconcileRhPayslipEvidence, type RhReadDependencies } from "@/lib/payroll/rh-payslips-reader";
const client = {} as PayFitClient;
const slip = (month = "2026-02", payslipId = "bulletin-fictif") => ({ month, payslipId, contractId: "contrat-fictif" });
const dependencies = (patch: Partial<RhReadDependencies> = {}): RhReadDependencies => ({ list: vi.fn().mockResolvedValue([slip()]), fetch: vi.fn().mockResolvedValue(new TextEncoder().encode("%PDF-fictif")), extract: vi.fn().mockResolvedValue(unreadRhPayslip("pdf-unavailable")), ...patch });
describe("Lecture des compléments de bulletin", () => {
  it("garde un PDF modifié à vérifier aux relectures suivantes, sans valider sa propre nouvelle empreinte", async () => {
    const deps = dependencies();
    const result = await readRhCollaborator(client, "s", "c", ["2026-02"], deps);
    const original = result.records;
    const changed = [{ ...original[0], pdfHash: "b".repeat(64), fields: { ...original[0].fields, baseSalaryCents: { status: "value" as const, value: 123456, code: "explicit-value" as const, page: 1, line: 12 } }, counters: { ...original[0].counters!, cpN: { status: "value" as const, value4: 12345, unit: "unknown" as const, code: "explicit-value" as const, page: 1, line: 20 } }, seniorityDuration: { status: "value" as const, years: 3, months: null, days: null, code: "explicit-value" as const, page: 1, line: 3 } }];
    const first = reconcileRhPayslipEvidence(original, []);
    const second = reconcileRhPayslipEvidence(changed, first.evidence);
    const anotherPeriod = reconcileRhPayslipEvidence([{ ...original[0], month: "2026-03", payslipId: "autre-mois-fictif" }], second.evidence);
    const third = reconcileRhPayslipEvidence(changed, anotherPeriod.evidence);
    expect(second.records[0].fields.baseSalaryCents).toMatchObject({ status: "review", value: null, code: "pdf-content-changed" });
    expect(third.records[0].fields.baseSalaryCents).toEqual(second.records[0].fields.baseSalaryCents);
    expect(third.records[0].counters?.cpN).toMatchObject({ status: "review", value4: null, code: "pdf-content-changed" });
    expect(third.records[0].seniorityDuration).toMatchObject({ status: "review", years: null, months: null, days: null });
    expect(third.evidence).toHaveLength(2);
    expect(third.evidence.find(row => row.month === "2026-02")?.pdfHash).toBe(original[0].pdfHash);
    expect(JSON.stringify(third.evidence)).not.toContain("123456");
    expect(changed[0].fields.baseSalaryCents.value).toBe(123456);
  });
  it("lit seulement les mois clôturés et fournit au parseur la période du document", async () => {
    const deps = dependencies({ list: vi.fn().mockResolvedValue([slip("2025-01", "ancien"), slip(), slip("2026-03", "ouvert")]) });
    const beat = vi.fn(); const result = await readRhCollaborator(client, "societe-fictive", "personne-fictive", ["2026-02"], deps, beat);
    expect(deps.fetch).toHaveBeenCalledExactlyOnceWith(client, "societe-fictive", "personne-fictive", "contrat-fictif", "bulletin-fictif");
    expect(deps.extract).toHaveBeenCalledWith(expect.any(Uint8Array), "2026-02");
    expect(result).toMatchObject({ checkedPayslips: 1, records: [{ month: "2026-02", pdfHash: expect.stringMatching(/^[a-f0-9]{64}$/) }] });
    expect(beat).toHaveBeenCalledOnce(); expect(JSON.stringify(result)).not.toContain("%PDF");
  });
  it("ne choisit aucune version d’un bulletin rectifié", async () => {
    const deps = dependencies({ list: vi.fn().mockResolvedValue([slip(), slip("2026-02", "rectificatif")]) });
    const result = await readRhCollaborator(client, "societe-fictive", "personne-fictive", ["2026-02"], deps);
    expect(deps.fetch).not.toHaveBeenCalled(); expect(result.checkedPayslips).toBe(0);
    expect(result.records).toHaveLength(2); expect(result.records[0].fields.baseSalaryCents).toMatchObject({ status: "review", value: null, code: "multiple-payslips" });
  });
  it("ne persiste ni message fournisseur ni texte de bibliothèque PDF", async () => {
    const deps = dependencies({ fetch: vi.fn().mockRejectedValue(new Error("IDENTITE_ET_VALEUR_FICTIVES_INTERDITES")) });
    const result = await readRhCollaborator(client, "societe-fictive", "personne-fictive", ["2026-02"], deps);
    expect(result.records[0].pdfHash).toBeNull(); expect(JSON.stringify(result)).not.toContain("INTERDITES");
    expect(result.records[0].fields.baseSalaryCents.value).toBeNull();
  });
  it.each(["key_rejected", "scope_denied", "rate_limited"] as const)("interrompt la lecture pour %s", async code => {
    const deps = dependencies({ fetch: vi.fn().mockRejectedValue(new ProviderError(code)) });
    await expect(readRhCollaborator(client, "s", "c", ["2026-02"], deps)).rejects.toMatchObject({ code });
  });
});
