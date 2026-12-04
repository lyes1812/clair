import type { CroiseeContext } from "@/app/e/[slug]/studio-rh/masse-salariale/croisee/context";
import { requireWorkspace, workspaceDisplayName } from "@/lib/workspace";
import { CompanyDocumentError, loadCompanyDocument } from "@/lib/reporting/company-document-store";
import { currentLibraryFavorites, emptyLibrary, emptyLibraryFavorites, filterLibrary, LIBRARY_FAVORITES_KEY, LIBRARY_KEY, LIBRARY_THEMES, libraryThemeLabel, OFFICIAL_LIBRARY_PORTALS, parseLibrary, parseLibraryFavorites } from "./library";
import type { WorkbookSpec } from "@/lib/export/xlsx";

export async function loadCroiseeLibrary(ctx: CroiseeContext) {
  const { workspace, session } = await requireWorkspace(ctx.slug);
  if (workspace.id !== ctx.workspace.id || !workspace.company || workspace.company.id !== ctx.workspace.company?.id) throw new CompanyDocumentError("La société sélectionnée a changé. Recharge la bibliothèque.");
  const [document, favorites] = await Promise.all([
    loadCompanyDocument(workspace.id, LIBRARY_KEY, parseLibrary, emptyLibrary),
    loadCompanyDocument(workspace.id, LIBRARY_FAVORITES_KEY, parseLibraryFavorites, emptyLibraryFavorites),
  ]);
  const favoriteIds = currentLibraryFavorites(favorites, session.user.id, document.references);
  const query = ctx.query as typeof ctx.query & { jq?: string; jtheme?: string; jfavoris?: string };
  const selection = { q: (query.jq ?? "").trim().slice(0, 120), theme: LIBRARY_THEMES.some(theme => theme.id === query.jtheme) ? query.jtheme! : "", favoritesOnly: query.jfavoris === "1" };
  return { document, favoritesRevision: favorites.revision, favoriteIds, rows: filterLibrary(document.references, selection, favoriteIds), selection, canEdit: workspace.role !== "reader", companyId: workspace.company.id };
}
export async function croiseeLibraryWorkbook(ctx: CroiseeContext, generatedAt: string): Promise<WorkbookSpec> {
  const data = await loadCroiseeLibrary(ctx);
  const c = data.document.convention;
  return {
    title: "Masse salariale croisée · Bibliothèque juridique", workspaceName: workspaceDisplayName(ctx.workspace), generatedAt,
    filters: [{ label: "Société", value: ctx.workspace.company?.name ?? "n.d." }, { label: "Recherche", value: data.selection.q || "Toutes les références" }, { label: "Thème", value: data.selection.theme || "Tous" }, { label: "Favoris", value: data.selection.favoritesOnly ? "Mes favoris uniquement" : "Toutes les références actives" }],
    sheets: [
      { name: "Références juridiques", columns: [{ key: "title", header: "Titre", kind: "text", width: 40 }, { key: "theme", header: "Thème", kind: "text", width: 32 }, { key: "ref", header: "Référence", kind: "text", width: 38 }, { key: "url", header: "Lien officiel", kind: "text", width: 60 }, { key: "version", header: "Date de version déclarée", kind: "date", width: 24 }, { key: "read", header: "Date de lecture déclarée", kind: "date", width: 24 }, { key: "note", header: "Note saisie", kind: "text", width: 60 }, { key: "author", header: "Mis à jour par", kind: "text", width: 28 }, { key: "updated", header: "Mise à jour", kind: "text", width: 26 }], rows: data.rows.map(row => [row.title, libraryThemeLabel(row.theme), row.reference, row.url, row.versionDate ?? { nd: "Date de version non renseignée." }, row.readDate, row.note, row.author, row.updatedAt]), note: "Références actives correspondant aux filtres, sans pagination. Aucun résumé juridique ni validation de l’applicabilité du texte n’est fourni par Clair." },
      { name: "Convention déclarée", columns: [{ key: "field", header: "Champ", kind: "text", width: 32 }, { key: "value", header: "Déclaration", kind: "text", width: 70 }], rows: [["IDCC déclaré", c.idcc ?? { nd: "Convention non déclarée dans Clair." }], ["Intitulé déclaré", c.title || { nd: "Intitulé non renseigné." }], ["Source de la déclaration", c.source || { nd: "Source non renseignée." }], ["Date de lecture", c.readDate ?? { nd: "Date non renseignée." }], ["Note saisie", c.note]], note: "Déclaration propre à la société ; aucune attribution automatique d’une convention ni règle de calcul conventionnelle." },
      { name: "Portails officiels", columns: [{ key: "title", header: "Accès officiel", kind: "text", width: 50 }, { key: "url", header: "Lien", kind: "text", width: 75 }, { key: "detail", header: "Usage", kind: "text", width: 70 }], rows: OFFICIAL_LIBRARY_PORTALS.map(portal => [portal.title, portal.url, portal.detail]) },
    ],
    sources: [{ label: "Bibliothèque de la société", detail: `Révision ${data.document.revision} · références et dates saisies dans Clair. Les textes et documents restent sur leur site d’origine.`, syncedAt: null, status: "Déclarations de l’utilisateur" }],
    definitions: [{ term: "Référence juridique", definition: "Titre, référence, thème, lien officiel et dates documentaires saisis pour la société. La date de lecture n’est pas une date de mise en vigueur et ne prouve pas l’applicabilité du texte." }, { term: "Favoris", definition: "Sélection personnelle de références dans la société courante. Les favoris d’un autre utilisateur ne sont pas inclus dans le dossier transmis au navigateur ni dans cet export." }],
  };
}
