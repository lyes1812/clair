import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderError } from "@/lib/connectors/http";

const A = "00000000-0000-4000-8000-000000000001", B = "00000000-0000-4000-8000-000000000002";
const mock = vi.hoisted(() => ({ require: vi.fn(), start: vi.fn(), resume: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: (...args: unknown[]) => mock.require(...args) }));
vi.mock("@/lib/payroll/rh-payslips-store", () => ({ RhPayslipError: class extends Error {}, startRhPayslipScan: (...args: unknown[]) => mock.start(...args), resumeRhPayslipScan: (...args: unknown[]) => mock.resume(...args) }));
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => mock.revalidate(...args) }));

import { RhPayslipError } from "@/lib/payroll/rh-payslips-store";
import { launchRhPayslips, resumeRhPayslips } from "@/app/e/[slug]/donnees/payfit/rh-payslip-actions";
import { RhPayslipSyncForm } from "@/app/e/[slug]/donnees/payfit/RhPayslipSyncForm";
const form = (from = "2025-01", to = "2026-11") => { const data = new FormData(); data.set("from", from); data.set("to", to); return data; };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-05T12:00:00Z"));
  mock.require.mockResolvedValue({ workspace: { id: "espace-fictif", company: { id: A }, role: "editor" }, session: { user: { id: "editeur-fictif" } } });
  mock.start.mockResolvedValue("00000000-0000-4000-8000-000000000003"); mock.resume.mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

describe("Lecture auxiliaire RH des bulletins : autorité et confidentialité", () => {
  it("refuse le lecteur avant toute lecture fournisseur, au lancement et à la reprise", async () => {
    mock.require.mockRejectedValue(new Error("lecteur refusé"));
    await expect(launchRhPayslips("fictif", A, undefined, form())).rejects.toThrow("lecteur refusé");
    await expect(resumeRhPayslips("fictif", A, undefined, form())).rejects.toThrow("lecteur refusé");
    expect(mock.require.mock.calls).toEqual([["fictif", "editor"], ["fictif", "editor"]]);
    expect(mock.start).not.toHaveBeenCalled(); expect(mock.resume).not.toHaveBeenCalled();
  });
  it("refuse le formulaire lié à une autre société avant tout appel", async () => {
    expect(await launchRhPayslips("fictif", B, undefined, form())).toHaveProperty("error");
    expect(await resumeRhPayslips("fictif", B, undefined, form())).toHaveProperty("error");
    expect(mock.start).not.toHaveBeenCalled(); expect(mock.resume).not.toHaveBeenCalled(); expect(mock.revalidate).not.toHaveBeenCalled();
  });
  it("refuse l’absence de société sélectionnée", async () => {
    mock.require.mockResolvedValue({ workspace: { id: "espace-fictif", company: null }, session: { user: { id: "editeur-fictif" } } });
    expect(await launchRhPayslips("fictif", A, undefined, form())).toHaveProperty("error");
    expect(await resumeRhPayslips("fictif", A, undefined, form())).toHaveProperty("error");
    expect(mock.start).not.toHaveBeenCalled(); expect(mock.resume).not.toHaveBeenCalled();
  });
  it("ignore les identités injectées et utilise l’acteur et l’espace authentifiés", async () => {
    const data = form(); data.set("companyId", B); data.set("workspaceId", "autre-espace"); data.set("actor", "autre-acteur");
    expect(await launchRhPayslips("fictif", A, undefined, data)).toHaveProperty("ok");
    expect(mock.start).toHaveBeenCalledExactlyOnceWith("espace-fictif", "editeur-fictif", "2025-01", "2026-11");
    expect(mock.revalidate.mock.calls).toEqual([["/e/fictif/donnees/payfit"], ["/e/fictif/studio-rh", "layout"]]);
  });
  it.each([["2025-00", "2026-11"], ["2026-11", "2025-01"], ["2024-01", "2026-11"], ["2025-01", "2027-01"]])("refuse la période invalide %s → %s avant le fournisseur", async (from, to) => {
    expect(await launchRhPayslips("fictif", A, undefined, form(from, to))).toHaveProperty("error"); expect(mock.start).not.toHaveBeenCalled(); expect(mock.revalidate).not.toHaveBeenCalled();
  });
  it("autorise exactement vingt-quatre mois et le mois courant, à contrôler côté PayFit", async () => {
    expect(await launchRhPayslips("fictif", A, undefined, form("2025-01", "2026-12"))).toHaveProperty("ok");
    expect(mock.start).toHaveBeenCalledWith("espace-fictif", "editeur-fictif", "2025-01", "2026-12");
  });
  it("ne renvoie pas d’erreur technique, de texte PDF ou de réponse PayFit brute", async () => {
    for (const error of [new ProviderError("scope_denied", "SECRET_PAYFIT_FICTIF"), new Error("NOM_ET_TEXTE_PDF_FICTIFS")]) {
      mock.start.mockRejectedValueOnce(error);
      const state = await launchRhPayslips("fictif", A, undefined, form());
      expect(state).toHaveProperty("error"); expect(JSON.stringify(state)).not.toMatch(/SECRET_PAYFIT|NOM_ET_TEXTE/);
    }
    expect(mock.revalidate).not.toHaveBeenCalled();
  });
  it("présente un refus contrôlé et ne revalide pas un lancement non abouti", async () => {
    mock.start.mockRejectedValue(new RhPayslipError("La source a changé. Recharge les données."));
    expect(await launchRhPayslips("fictif", A, undefined, form())).toEqual({ error: "La source a changé. Recharge les données." }); expect(mock.revalidate).not.toHaveBeenCalled();
  });
  it("la reprise reste liée à la société authentifiée et rafraîchit l’analyse", async () => {
    expect(await resumeRhPayslips("fictif", A, undefined, form())).toHaveProperty("ok");
    expect(mock.resume).toHaveBeenCalledExactlyOnceWith("espace-fictif");
    expect(mock.revalidate).toHaveBeenCalledWith("/e/fictif/studio-rh", "layout");
  });
  it("masque aussi les erreurs brutes de reprise", async () => {
    mock.resume.mockRejectedValue(new Error("PDF_BRUT_FICTIF"));
    expect(JSON.stringify(await resumeRhPayslips("fictif", A, undefined, form()))).not.toContain("PDF_BRUT"); expect(mock.revalidate).not.toHaveBeenCalled();
  });
  it("rend les mois, le bouton explicite et sa borne, sans identités ni données personnelles en champs", () => {
    const html = renderToStaticMarkup(h(RhPayslipSyncForm, { slug: "fictif", companyId: A, from: "2025-01", to: "2026-11", maxMonth: "2026-12", running: false }));
    expect(html).toContain("Lire les compléments des bulletins"); expect(html).toContain('data-testid="rh-payslip-launch"'); expect(html).toContain('max="2026-12"');
    expect(html).not.toMatch(/name="(?:apiKey|birthDate|gender|companyId|workspaceId|actor)"|Appliquer cette lecture/);
    expect(html).toMatch(/<button[^>]*type="submit"/);
  });
  it("propose seulement la reprise pendant un traitement en cours", () => {
    const html = renderToStaticMarkup(h(RhPayslipSyncForm, { slug: "fictif", companyId: A, from: "2025-01", to: "2026-11", maxMonth: "2026-12", running: true }));
    expect(html).toContain('data-testid="rh-payslip-resume"'); expect(html).toContain("Reprendre la lecture des compléments"); expect(html).not.toContain('name="from"'); expect(html).not.toContain("Lire les compléments des bulletins");
  });
});
