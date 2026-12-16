import { beforeEach, describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
const A = "00000000-0000-4000-8000-000000000001", B = "00000000-0000-4000-8000-000000000002";
const mocks = vi.hoisted(() => ({ require: vi.fn(), confirm: vi.fn(), disable: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.require }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/payroll/counter-unit-settings-store", () => ({ confirmCounterUnit: mocks.confirm, disableCounterUnit: mocks.disable, CounterUnitSettingsError: class extends Error {}, CompanyDocumentError: class extends Error {} }));
import { saveCounterUnit, revokeCounterUnit } from "@/app/e/[slug]/parametres/counter-unit-actions";
import { CounterUnitForm } from "@/app/e/[slug]/parametres/CounterUnitForm";
const form = () => { const f = new FormData(); f.set("unit", "jours-ouvres"); f.set("from", "2025-01"); f.set("to", "2026-11"); f.set("confirmed", "on"); return f; };
beforeEach(() => { vi.clearAllMocks(); mocks.require.mockResolvedValue({ workspace: { id: "fictif", company: { id: A }, role: "admin" }, session: { user: { id: "acteur-fictif" } } }); mocks.confirm.mockResolvedValue({ revision: 1 }); mocks.disable.mockResolvedValue({ revision: 2 }); });
describe("Unités des compteurs : autorisation et confirmation", () => {
  it("demande admin puis transmet société courante, compteur, période et révision au store", async () => {
    expect((await saveCounterUnit("fictif", A, 3, "cpN", undefined, undefined, form()))?.ok).toBeTruthy();
    expect(mocks.require).toHaveBeenCalledWith("fictif", "admin");
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith("fictif", "acteur-fictif", 3, { counter: "cpN", unit: "jours-ouvres", from: "2025-01", to: "2026-11" }, undefined);
    expect(mocks.revalidate).toHaveBeenCalledWith("/e/fictif/studio-rh", "layout");
  });
  it("refuse une autre société avant la sauvegarde, y compris au retrait", async () => {
    expect((await saveCounterUnit("fictif", B, 0, "cpN", undefined, undefined, form()))?.error).toContain("société");
    expect((await revokeCounterUnit("fictif", B, 0, A, undefined, new FormData()))?.error).toContain("société");
    expect(mocks.confirm).not.toHaveBeenCalled(); expect(mocks.disable).not.toHaveBeenCalled();
  });
  it("refuse les lecteurs et éditeurs avant tout accès au store", async () => {
    mocks.require.mockRejectedValue(new Error("NEXT_NOT_FOUND"));
    await expect(saveCounterUnit("fictif", A, 0, "cpN", undefined, undefined, form())).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(revokeCounterUnit("fictif", A, 0, A, undefined, new FormData())).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.confirm).not.toHaveBeenCalled(); expect(mocks.disable).not.toHaveBeenCalled();
  });
  it("exige une confirmation explicite, une unité et une période bornée", async () => {
    for (const [field, value] of [["confirmed", ""], ["unit", ""], ["unit", "jours"], ["from", ""], ["from", "2027-01"], ["from", "2010-01"]]) {
      const f = form(); f.set(field, value); expect((await saveCounterUnit("fictif", A, 0, "cpN", undefined, undefined, f))?.error).toBeTruthy();
    }
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
  it("ne prend ni acteur ni date de confirmation du formulaire et nettoie les erreurs inattendues", async () => {
    const f = form(); f.set("confirmedBy", "ATTAQUANT_FICTIF"); f.set("confirmedAt", "1990-01-01");
    await saveCounterUnit("fictif", A, 0, "rtt", B, undefined, f);
    expect(mocks.confirm.mock.calls[0]).toEqual(["fictif", "acteur-fictif", 0, { counter: "rtt", unit: "jours-ouvres", from: "2025-01", to: "2026-11" }, B]);
    mocks.confirm.mockRejectedValue(new Error("CONTENU_PRIVE_FICTIF"));
    expect(JSON.stringify(await saveCounterUnit("fictif", A, 0, "cpN", undefined, undefined, form()))).not.toContain("CONTENU_PRIVE_FICTIF");
  });
  it("retire uniquement la confirmation liée et actualise les vues", async () => {
    expect((await revokeCounterUnit("fictif", A, 2, B, undefined, new FormData()))?.ok).toContain("historique");
    expect(mocks.disable).toHaveBeenCalledExactlyOnceWith("fictif", "acteur-fictif", 2, B);
  });
});
describe("Formulaire des unités : aucun choix implicite", () => {
  it("montre trois compteurs séparés, sans unité ni période préremplie, avec validation explicite", () => {
    const html = renderToStaticMarkup(createElement(CounterUnitForm, { slug: "fictif", companyId: A, companyName: "Société FICTIVE", document: { version: 1, revision: 0, rules: [] }, disabled: false }));
    expect(html.match(/Unité non confirmée/g)).toHaveLength(3);
    expect(html.match(/name="confirmed"/g)).toHaveLength(3);
    expect(html.match(/<option(?=[^>]*value="")(?=[^>]*selected="")[^>]*>/g)).toHaveLength(3);
    expect(html).not.toContain('value="2025-01"');
  });
  it("garde la consultation sans formulaire de modification pour un rôle non administrateur", () => {
    const html = renderToStaticMarkup(createElement(CounterUnitForm, { slug: "fictif", companyId: A, companyName: "Société FICTIVE", document: { version: 1, revision: 0, rules: [] }, disabled: true }));
    expect(html).not.toContain("<form"); expect(html).not.toContain("Confirmer l’unité");
  });
});
