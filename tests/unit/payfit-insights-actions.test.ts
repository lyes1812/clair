import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderError } from "@/lib/connectors/http";
const A = "00000000-0000-4000-8000-000000000001", B = "00000000-0000-4000-8000-000000000002";
const m = vi.hoisted(() => ({ require: vi.fn(), refresh: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: (...args: unknown[]) => m.require(...args) }));
vi.mock("@/lib/rh/payfit-insights-store", () => ({ CompanyDocumentError: class extends Error {}, PayfitInsightsError: class extends Error {}, refreshStoredPayfitInsights: (...args: unknown[]) => m.refresh(...args) }));
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => m.revalidate(...args) }));
import { CompanyDocumentError, PayfitInsightsError } from "@/lib/rh/payfit-insights-store";
import { completePayfitInsights } from "@/app/e/[slug]/donnees/payfit/insight-actions";
import { InsightSyncForm } from "@/app/e/[slug]/donnees/payfit/InsightSyncForm";
beforeEach(() => { vi.clearAllMocks(); m.require.mockResolvedValue({ workspace: { id: "fictif-workspace", company: { id: A }, role: "editor" }, session: { user: { id: "acteur-fictif" } } }); m.refresh.mockResolvedValue({ version: 1, revision: 1, snapshot: null }); });
describe("Lecture RH auxiliaire : action et formulaire", () => {
  it("exige éditeur avant d’accéder aux données de connexion", async () => {
    m.require.mockRejectedValue(new Error("lecteur refusé"));
    await expect(completePayfitInsights("fictif", A, 0, undefined, new FormData())).rejects.toThrow("lecteur refusé");
    expect(m.require).toHaveBeenCalledWith("fictif", "editor"); expect(m.refresh).not.toHaveBeenCalled();
  });
  it("refuse le formulaire d’une autre société ou sans société sélectionnée", async () => {
    expect(await completePayfitInsights("fictif", B, 0, undefined, new FormData())).toHaveProperty("error");
    m.require.mockResolvedValue({ workspace: { id: "fictif-workspace", company: null }, session: { user: { id: "acteur-fictif" } } });
    expect(await completePayfitInsights("fictif", A, 0, undefined, new FormData())).toHaveProperty("error");
    expect(m.refresh).not.toHaveBeenCalled(); expect(m.revalidate).not.toHaveBeenCalled();
  });
  it("emploie uniquement la société, la révision et l’acteur liés au formulaire serveur", async () => {
    const form = new FormData(); form.set("companyId", B); form.set("revision", "999"); form.set("actor", "acteur-injecte");
    expect(await completePayfitInsights("fictif", A, 3, undefined, form)).toHaveProperty("ok");
    expect(m.refresh).toHaveBeenCalledWith("fictif-workspace", "acteur-fictif", 3);
    expect(m.revalidate.mock.calls).toEqual([["/e/fictif/donnees/payfit"], ["/e/fictif/studio-rh", "layout"]]);
  });
  it.each([new CompanyDocumentError("Dossier changé."), new PayfitInsightsError("La lecture a changé.")])("présente un refus contrôlé sans revalider", async error => {
    m.refresh.mockRejectedValue(error); expect(await completePayfitInsights("fictif", A, 0, undefined, new FormData())).toEqual({ error: error.message }); expect(m.revalidate).not.toHaveBeenCalled();
  });
  it.each([new ProviderError("unavailable", "SECRET_FICTIF_NE_PAS_AFFICHER"), new Error("NOM_ET_NAISSANCE_FICTIFS_NE_PAS_AFFICHER")])("masque les erreurs techniques et toute valeur brute", async error => {
    m.refresh.mockRejectedValue(error); const result = await completePayfitInsights("fictif", A, 0, undefined, new FormData());
    expect(result).toHaveProperty("error"); expect(JSON.stringify(result)).not.toMatch(/SECRET_FICTIF|NOM_ET_NAISSANCE/); expect(m.revalidate).not.toHaveBeenCalled();
  });
  it("rend un bouton explicite sans clé API, champ personnel ou réapplication de paie", () => {
    const html = renderToStaticMarkup(h(InsightSyncForm, { slug: "fictif", companyId: A, revision: 0 }));
    expect(html).toContain("Compléter les données RH"); expect(html).toContain('data-testid="payfit-insights-launch"');
    expect(html).not.toMatch(/name="(?:apiKey|birthDate|gender|companyId|revision)"|Appliquer cette lecture/);
    expect(html).toMatch(/<button[^>]*type="submit"/);
  });
});
