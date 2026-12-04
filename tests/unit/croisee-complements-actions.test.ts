import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyComplements, type ComplementEntry } from "@/lib/croisee/complements";
const A = "10000000-0000-4000-8000-000000000001", B = "10000000-0000-4000-8000-000000000002";
const mocks = vi.hoisted(() => ({ require: vi.fn(), load: vi.fn(), save: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.require }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/reporting/company-document-store", () => ({ CompanyDocumentError: class extends Error {}, loadCompanyDocument: mocks.load, saveCompanyDocument: mocks.save }));
import { saveCroiseeComplement } from "@/app/e/[slug]/studio-rh/masse-salariale/croisee/CroiseeComplement-actions";
const scope = { from: "2026-01", to: "2026-10", service: "all" };
const form = () => { const f = new FormData(); for (const [k, v] of Object.entries({ metric: "effectifs-csp", label: "Catégorie fictive", value: "0", unit: "nombre", definition: "Définition et convention fictives.", source: "SOURCE_FICTIVE_NON_JOURNALISEE", sourceDate: "2026-10-31", status: "documented", population: "10" })) f.set(k, v); return f; };
beforeEach(() => { vi.clearAllMocks(); mocks.require.mockResolvedValue({ workspace: { id: "fictif", role: "editor", company: { id: A } }, session: { user: { id: "u-fictif" } } }); mocks.load.mockResolvedValue(emptyComplements()); mocks.save.mockResolvedValue(1); });
describe("Actions des compléments croisés", () => {
  it("demande editor et transmet la révision sans journaliser les informations RH", async () => {
    expect((await saveCroiseeComplement("fictif", A, "effectifs", scope, 0, null, undefined, form()))?.ok).toBeTruthy();
    expect(mocks.require).toHaveBeenCalledWith("fictif", "editor");
    const args = mocks.save.mock.calls[0];
    expect(args.slice(0, 4)).toEqual(["fictif", "u-fictif", "rh.croisee.complements.v1", 0]);
    expect(args[4].entries[0]).toMatchObject({ scope, value: "0", source: "SOURCE_FICTIVE_NON_JOURNALISEE" });
    expect(args[6]).toEqual({ operation: "complement-saved", itemCount: 1 });
    expect(JSON.stringify(args[6])).not.toContain("SOURCE_FICTIVE_NON_JOURNALISEE");
  });
  it("refuse le changement de société avant lecture et garde l'accès reader fermé", async () => {
    mocks.require.mockResolvedValue({ workspace: { id: "fictif", role: "editor", company: { id: B } }, session: { user: { id: "u-fictif" } } });
    expect((await saveCroiseeComplement("fictif", A, "effectifs", scope, 0, null, undefined, form()))?.error).toContain("société");
    expect(mocks.load).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
    mocks.require.mockRejectedValue(new Error("NEXT_NOT_FOUND"));
    await expect(saveCroiseeComplement("fictif", A, "effectifs", scope, 0, null, undefined, form())).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("bloque une révision périmée, un indicateur étranger et une source manquante", async () => {
    mocks.load.mockResolvedValue({ ...emptyComplements(), revision: 1 });
    expect((await saveCroiseeComplement("fictif", A, "effectifs", scope, 0, null, undefined, form()))?.error).toContain("autre onglet");
    mocks.load.mockResolvedValue(emptyComplements());
    expect((await saveCroiseeComplement("fictif", A, "absences", scope, 0, null, undefined, form()))?.error).toContain("Indicateur");
    const f = form(); f.set("source", "");
    expect((await saveCroiseeComplement("fictif", A, "effectifs", scope, 0, null, undefined, f))?.error).toContain("référence");
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("ne permet pas de modifier ou retirer un complément d'un autre service", async () => {
    const e: ComplementEntry = { id: A, metric: "effectifs-csp", scope: { ...scope, service: "service:Autre" }, label: "Fictif", value: "5", unit: "nombre", definition: "Fictif", source: "Fictif", sourceDate: "2026-10-31", status: "documented", population: 5, updatedAt: "2026-12-04T10:00:00Z" };
    mocks.load.mockResolvedValue({ ...emptyComplements(), entries: [e] });
    const f = form(); f.set("operation", "remove");
    expect((await saveCroiseeComplement("fictif", A, "effectifs", scope, 0, A, undefined, f))?.error).toContain("périmètre");
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("sait modifier le commentaire du mois et le retirer avec le même périmètre", async () => {
    const s = { ...scope, from: scope.to };
    const e: ComplementEntry = { id: B, metric: "commentaire", scope: s, label: "Commentaire octobre", value: "Commentaire initial fictif", unit: "texte", definition: "Commentaire de gestion sans détail individuel", source: "Revue fictive", sourceDate: "2026-10-31", status: "documented", population: null, updatedAt: "2026-12-04T10:00:00Z" };
    mocks.load.mockResolvedValue({ ...emptyComplements(), entries: [e] });
    const f = form(); f.set("metric", "commentaire"); f.set("unit", "texte"); f.set("value", "Commentaire modifié fictif");
    expect((await saveCroiseeComplement("fictif", A, "synthese", s, 0, B, undefined, f))?.ok).toBeTruthy();
    expect(mocks.save.mock.calls[0][4].entries[0].value).toBe("Commentaire modifié fictif");
    f.set("operation", "remove");
    expect((await saveCroiseeComplement("fictif", A, "synthese", s, 0, B, undefined, f))?.ok).toBeTruthy();
    expect(mocks.save.mock.calls[1][4].entries).toEqual([]);
  });
});
