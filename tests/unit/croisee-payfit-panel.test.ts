import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComplementEntry } from "@/lib/croisee/complements";
import type { CroiseeContext } from "@/app/e/[slug]/studio-rh/masse-salariale/croisee/context";
const m = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/app/e/[slug]/studio-rh/masse-salariale/croisee/CroiseeComplement-data", () => ({ loadCroiseeComplements: () => m.load() }));
vi.mock("@/app/e/[slug]/studio-rh/masse-salariale/croisee/CroiseeComplementForm", () => ({ CroiseeComplementForm: ({ definition }: { definition: { id: string } }) => h("form", { "data-metric": definition.id }), CroiseeComplementImport: () => null }));
import CroiseeComplementPanel from "@/app/e/[slug]/studio-rh/masse-salariale/croisee/CroiseeComplementPanel";

const scope = { from: "2026-01", to: "2026-10", service: "all" };
const ctx = (canEdit = true) => ({ canEdit, slug: "fictif", chapter: { id: "effectifs" }, workspace: { company: { id: "10000000-0000-4000-8000-000000000001" } }, service: { label: "Tous les services" }, scenario: { selected: null }, href: () => "/fictif" }) as unknown as CroiseeContext;
const base = () => ({ scope, document: { revision: 1 }, visibility: new Map(), entries: [] as ComplementEntry[], error: null, tables: [{ id: "payfit-sexe", title: "Femmes et hommes · population au 2026-10-31", status: "Observé à la lecture", sourceDate: "2026-12-04", columns: [{ label: "Groupe", kind: "text" }, { label: "Personnes", kind: "nombre" }], rows: [["Femmes", 5], ["Hommes", 5]], source: "API PayFit fictive", definition: "Photographie fictive" }] });
beforeEach(() => m.load.mockResolvedValue(base()));
describe("Croisée : source automatique et compléments restent séparés", () => {
  it("affiche les dates et l’analyse automatique sans carte de déclaration vide en doublon, avec un complément optionnel", async () => {
    const html = renderToStaticMarkup(await CroiseeComplementPanel({ ctx: ctx() }));
    expect(html).toContain("population au 2026-10-31"); expect(html).toContain("PayFit le 2026-12-04"); expect(html).toContain("aucun historique reconstitué");
    expect(html).not.toContain('id="cx-complement-effectifs-sexe"'); expect(html).toContain("Ajouter un complément aux données PayFit"); expect(html).toContain('data-metric="effectifs-sexe"');
  });
  it("conserve une déclaration sourcée existante et ne donne aucun formulaire au lecteur", async () => {
    const model = base(); const entry: ComplementEntry = { id: "10000000-0000-4000-8000-000000000002", metric: "effectifs-sexe", scope, label: "Complément de gestion fictif", value: "10", unit: "nombre", definition: "Population complémentaire documentée", source: "Revue RH fictive", sourceDate: "2026-10-31", status: "documented", population: 10, updatedAt: "2026-12-04T10:00:00Z" };
    model.entries = [entry]; model.visibility.set(entry.id, null); m.load.mockResolvedValue(model);
    const html = renderToStaticMarkup(await CroiseeComplementPanel({ ctx: ctx(false) }));
    expect(html).toContain('id="cx-complement-effectifs-sexe"'); expect(html).toContain("Complément de gestion fictif"); expect(html).toContain("API PayFit fictive"); expect(html).not.toContain("<form");
  });
});
