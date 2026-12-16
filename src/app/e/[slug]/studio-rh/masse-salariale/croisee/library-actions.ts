"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/workspace";
import { CompanyDocumentError, loadCompanyDocument, saveCompanyDocument } from "@/lib/reporting/company-document-store";
import { emptyLibrary, emptyLibraryFavorites, LIBRARY_FAVORITES_KEY, LIBRARY_KEY, officialLibraryUrl, parseLibrary, parseLibraryFavorites, toggleLibraryFavorite } from "@/lib/croisee/library";
export type LibraryFormState = { error?: string; ok?: string } | undefined;
const text = (form: FormData, key: string) => typeof form.get(key) === "string" ? String(form.get(key)).trim() : "";
const id = (value: string) => /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
const refresh = (slug: string) => revalidatePath(`/e/${slug}/studio-rh/masse-salariale/croisee`);
const errorState = (error: unknown): LibraryFormState => ({ error: error instanceof CompanyDocumentError ? error.message : "Enregistrement refusé. Recharge la bibliothèque et vérifie les champs renseignés." });
export async function saveLibraryReferenceAction(slug: string, companyId: string, revision: number, referenceId: string | null, _previous: LibraryFormState, form: FormData): Promise<LibraryFormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (!workspace.company || workspace.company.id !== companyId) return { error: "La société de ce formulaire a changé. Recharge la bibliothèque." };
  try {
    const document = await loadCompanyDocument(workspace.id, LIBRARY_KEY, parseLibrary, emptyLibrary);
    if (document.revision !== revision) throw new CompanyDocumentError("La bibliothèque a changé. Recharge la page avant de réessayer.");
    const previous = referenceId ? document.references.find(row => row.id === referenceId) : null;
    if (referenceId && (!id(referenceId) || !previous || previous.archived)) throw new CompanyDocumentError("Référence indisponible pour cette société.");
    const url = officialLibraryUrl(text(form, "url"));
    if (!url) throw new CompanyDocumentError("Utilise un lien HTTPS d’un des sites officiels proposés dans la bibliothèque.");
    const candidate = { id: previous?.id ?? randomUUID(), title: text(form, "title"), theme: text(form, "theme"), reference: text(form, "reference"), url, versionDate: text(form, "versionDate") || null, readDate: text(form, "readDate"), note: text(form, "note"), archived: false, author: session.user.name?.trim() || "Éditeur", updatedAt: new Date().toISOString() };
    const next = { ...document, references: previous ? document.references.map(row => row.id === referenceId ? candidate : row) : [...document.references, candidate] };
    const parsed = parseLibrary(next);
    if (!parsed) throw new CompanyDocumentError("Renseigne un titre, un thème, une référence et une date de lecture valides. Une date de version peut rester vide.");
    await saveCompanyDocument(workspace.id, session.user.id, LIBRARY_KEY, revision, parsed, parseLibrary, { operation: "library-reference-saved", itemCount: next.references.length });
  } catch (error) { return errorState(error); }
  refresh(slug); return { ok: "Référence enregistrée dans la bibliothèque de la société." };
}
export async function archiveLibraryReferenceAction(slug: string, companyId: string, revision: number, referenceId: string, _previous: LibraryFormState, form: FormData): Promise<LibraryFormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (!workspace.company || workspace.company.id !== companyId || !id(referenceId)) return { error: "La société ou la référence de ce formulaire a changé. Recharge la page." };
  try {
    const document = await loadCompanyDocument(workspace.id, LIBRARY_KEY, parseLibrary, emptyLibrary);
    const mode = text(form, "archive");
    if (document.revision !== revision || !["0", "1"].includes(mode)) throw new CompanyDocumentError("La bibliothèque a changé. Recharge la page avant de réessayer.");
    if (!document.references.some(row => row.id === referenceId)) throw new CompanyDocumentError("Référence indisponible pour cette société.");
    const next = { ...document, references: document.references.map(row => row.id === referenceId ? { ...row, archived: mode === "1", author: session.user.name?.trim() || "Éditeur", updatedAt: new Date().toISOString() } : row) };
    await saveCompanyDocument(workspace.id, session.user.id, LIBRARY_KEY, revision, next, parseLibrary, { operation: mode === "1" ? "library-reference-archived" : "library-reference-restored", itemCount: next.references.length });
  } catch (error) { return errorState(error); }
  refresh(slug); return { ok: text(form, "archive") === "1" ? "Référence archivée. Elle peut être restaurée dans les archives." : "Référence restaurée." };
}
export async function saveLibraryConventionAction(slug: string, companyId: string, revision: number, _previous: LibraryFormState, form: FormData): Promise<LibraryFormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (!workspace.company || workspace.company.id !== companyId) return { error: "La société de ce formulaire a changé. Recharge la bibliothèque." };
  try {
    const document = await loadCompanyDocument(workspace.id, LIBRARY_KEY, parseLibrary, emptyLibrary);
    if (document.revision !== revision) throw new CompanyDocumentError("La bibliothèque a changé. Recharge la page avant de réessayer.");
    const next = { ...document, convention: { idcc: text(form, "idcc") || null, title: text(form, "title"), source: text(form, "source"), readDate: text(form, "readDate") || null, note: text(form, "note") } };
    if (!parseLibrary(next)) throw new CompanyDocumentError("Une convention déclarée exige un IDCC de quatre chiffres, une source et sa date de lecture. Laisse tous les champs vides pour retirer la déclaration.");
    await saveCompanyDocument(workspace.id, session.user.id, LIBRARY_KEY, revision, next, parseLibrary, { operation: "library-convention-saved", itemCount: next.references.length });
  } catch (error) { return errorState(error); }
  refresh(slug); return { ok: "Convention déclarée enregistrée pour la société." };
}
export async function toggleLibraryFavoriteAction(slug: string, companyId: string, revision: number, referenceId: string, _previous: LibraryFormState, _form: FormData): Promise<LibraryFormState> {
  const { workspace, session } = await requireWorkspace(slug);
  if (!workspace.company || workspace.company.id !== companyId || !id(referenceId)) return { error: "La société ou la référence de ce formulaire a changé. Recharge la page." };
  try {
    const [library, favorites] = await Promise.all([loadCompanyDocument(workspace.id, LIBRARY_KEY, parseLibrary, emptyLibrary), loadCompanyDocument(workspace.id, LIBRARY_FAVORITES_KEY, parseLibraryFavorites, emptyLibraryFavorites)]);
    if (favorites.revision !== revision) throw new CompanyDocumentError("Les favoris ont changé dans un autre onglet. Recharge la page.");
    if (!library.references.some(row => row.id === referenceId && !row.archived)) throw new CompanyDocumentError("Référence indisponible pour cette société.");
    const next = toggleLibraryFavorite(favorites, session.user.id, referenceId, library.references);
    await saveCompanyDocument(workspace.id, session.user.id, LIBRARY_FAVORITES_KEY, revision, next, parseLibraryFavorites, { operation: "library-favorite-toggled", itemCount: next.entries.find(row => row.userId === session.user.id)?.referenceIds.length ?? 0 });
  } catch (error) { return errorState(error); }
  refresh(slug); return { ok: "Tes favoris ont été actualisés." };
}
