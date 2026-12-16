import { createElement as h, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ state: { value: undefined as { ok?: string; error?: string } | undefined }, pending: false }));
vi.mock("react", async original => ({ ...(await original<typeof import("react")>()), useActionState: () => [mocks.state.value, "/enregistrement-fictif", mocks.pending] }));
vi.mock("@/app/e/[slug]/studio-rh/reporting-social/bdese-actions", () => ({ saveBdeseRowAction: () => {}, saveBdeseScopeAction: () => {}, deleteBdeseRowAction: () => {} }));
import { BdeseScopeForm, BdeseRowForm } from "@/app/e/[slug]/studio-rh/reporting-social/BdeseForms";
import { BdeseView } from "@/app/e/[slug]/studio-rh/reporting-social/BdeseView";
import { bdeseDossier, emptyBdeseState, putBdeseRow } from "@/lib/reporting/bdese";
const companyId = "10000000-0000-4000-8000-000000000001";
const initial = bdeseDossier(emptyBdeseState(), 2026);
beforeEach(() => { mocks.state.value = undefined; mocks.pending = false; });
function elements(node: ReactNode): ReactElement[] {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(elements);
  const element = node as ReactElement<{ children?: ReactNode }>;
  return [element, ...elements(element.props?.children)];
}
describe("retour d'enregistrement BDESE", () => {
  it("garde le retour hors du formulaire réinitialisé, avec la nouvelle révision et un ajout vide", () => {
    mocks.state.value = { ok: "Information enregistrée dans le dossier de la société." };
    const html = renderToStaticMarkup(h(BdeseRowForm, { slug: "fictif", companyId, referenceYear: 2026, revision: 7, chapter: "10" }));
    expect(html).toContain('name="revision" value="7"');
    expect(html).toContain('name="title"'); expect(html).not.toContain('name="title" value="');
    expect(html).toContain('</form><p role="status">Information enregistrée');
  });
  it("actualise les valeurs du cadre et de modification tout en laissant le retour visible", () => {
    mocks.state.value = { ok: "Cadre du dossier enregistré." };
    const html = renderToStaticMarkup(h(BdeseScopeForm, { slug: "fictif", companyId, dossier: { ...initial, regime: "accord", agreementReference: "Accord fictif révisé" }, revision: 8 }));
    expect(html).toContain('name="revision" value="8"'); expect(html).toContain('value="Accord fictif révisé"');
    expect(html).toContain('</form><p role="status">Cadre du dossier enregistré.');
    mocks.state.value = { error: "La référence est requise." };
    expect(renderToStaticMarkup(h(BdeseScopeForm, { slug: "fictif", companyId, dossier: initial, revision: 8 }))).toContain('</form><p role="alert"');
  });
  it("ne réaffiche pas une ancienne confirmation pendant l'envoi suivant", () => {
    mocks.state.value = { ok: "Ancien enregistrement" }; mocks.pending = true;
    const html = renderToStaticMarkup(h(BdeseRowForm, { slug: "fictif", companyId, referenceYear: 2026, revision: 7, chapter: "10" }));
    expect(html).toContain("Enregistrement…"); expect(html).not.toContain("Ancien enregistrement");
  });
  it("préserve les composants de retour quand seule la révision change, mais les sépare par société et année", () => {
    const state = putBdeseRow(emptyBdeseState(), 2026, { id: "20000000-0000-4000-8000-000000000001", chapter: "10", year: 2026, title: "Information fictive", value: "0", unit: "", origin: "saisie", source: "Document fictif", sourceDate: null, comment: "", status: "documented", updatedAt: "2026-11-21T12:00:00.000Z", author: "Auteur fictif" }, false);
    const view = (revision: number, company = companyId) => BdeseView({ slug: "fictif", companyId: company, companyName: "Société fictive", workspaceName: "Espace fictif", dossier: state.dossiers[0], revision, chapter: "10", canEdit: true, report: null });
    const keys = (node: ReactNode) => elements(node).filter(e => e.type === BdeseScopeForm || e.type === BdeseRowForm).map(e => e.key);
    expect(keys(view(7))).toEqual(keys(view(8)));
    expect(keys(view(7))).not.toEqual(keys(view(7, "30000000-0000-4000-8000-000000000001")));
  });
});
