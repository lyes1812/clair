import { beforeEach, describe, expect, it, vi } from "vitest";
const A = "10000000-0000-4000-8000-000000000001", B = "10000000-0000-4000-8000-000000000002";
const mocks = vi.hoisted(() => ({ require: vi.fn(), load: vi.fn(), save: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.require }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/reporting/company-document-store", () => ({ CompanyDocumentError: class extends Error {}, loadCompanyDocument: mocks.load, saveCompanyDocument: mocks.save }));
import { emptyBdeseState } from "@/lib/reporting/bdese";
import { saveBdeseRowAction, saveBdeseScopeAction } from "@/app/e/[slug]/studio-rh/reporting-social/bdese-actions";
const form = () => { const f = new FormData(); for (const [key, value] of Object.entries({ revision: "0", chapter: "10", rowYear: "2026", title: "Information fictive", value: "0", unit: "MWh", origin: "saisie", source: "Facture fictive", sourceDate: "2026-10-01", comment: "", status: "documented" })) f.set(key, value); return f; };
beforeEach(() => { vi.clearAllMocks(); mocks.require.mockResolvedValue({ workspace: { id: "fictif", role: "editor", company: { id: A } }, session: { user: { id: "u-fictif", name: "Auteur fictif" } } }); mocks.load.mockResolvedValue(emptyBdeseState()); mocks.save.mockResolvedValue(1); });
describe("actions BDESE société et rôles", () => {
  it("exige un éditeur avant toute écriture et reste dans la société liée au formulaire", async () => {
    const r = await saveBdeseRowAction("fictif", A, 2026, null, undefined, form());
    expect(r?.ok).toBeTruthy(); expect(mocks.require).toHaveBeenCalledWith("fictif", "editor");
    expect(mocks.save).toHaveBeenCalledTimes(1); const args = mocks.save.mock.calls[0];
    expect(args.slice(0, 4)).toEqual(["fictif", "u-fictif", "rh.bdese.v1", 0]);
    expect(args[4].dossiers[0].rows[0]).toMatchObject({ value: "0", author: "Auteur fictif" });
    expect(args[6]).toEqual({ operation: "row-added", itemCount: 1 });
    expect(JSON.stringify(args[6])).not.toContain("Auteur fictif");
    expect(JSON.stringify(args[6])).not.toContain("Facture fictive");
  });
  it("refuse un formulaire A soumis sous le contexte B sans lire ni enregistrer le dossier", async () => {
    mocks.require.mockResolvedValue({ workspace: { id: "fictif", role: "editor", company: { id: B } }, session: { user: { id: "u", name: "Fictif" } } });
    expect((await saveBdeseRowAction("fictif", A, 2026, null, undefined, form()))?.error).toMatch(/société/);
    expect(mocks.load).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("un lecteur reste refusé par le garde d'accès, sans persistance", async () => {
    mocks.require.mockRejectedValue(new Error("NEXT_NOT_FOUND"));
    await expect(saveBdeseRowAction("fictif", A, 2026, null, undefined, form())).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("ne devine pas une révision manquante et ne transforme pas une information incomplète en renseignée", async () => {
    const missing = form(); missing.delete("revision");
    expect((await saveBdeseRowAction("fictif", A, 2026, null, undefined, missing))?.error).toMatch(/Révision/);
    const noSource = form(); noSource.set("source", "");
    expect((await saveBdeseRowAction("fictif", A, 2026, null, undefined, noSource))?.error).toMatch(/référence/);
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("envoie la révision affichée pour empêcher une saisie périmée d'écraser le dossier", async () => {
    const f = form(); f.set("revision", "3"); mocks.load.mockResolvedValue({ ...emptyBdeseState(), revision: 4 });
    mocks.save.mockRejectedValue(new Error("conflict"));
    expect((await saveBdeseRowAction("fictif", A, 2026, null, undefined, f))?.error).toMatch(/autre onglet/);
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("le cadre ne peut pas être enregistré comme accord sans référence", async () => {
    const f = form(); f.set("regime", "accord");
    expect((await saveBdeseScopeAction("fictif", A, 2026, undefined, f))?.error).toMatch(/référence/);
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
