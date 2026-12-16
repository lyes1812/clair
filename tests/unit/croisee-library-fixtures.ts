import { emptyLibrary, emptyLibraryFavorites, type LibraryDocument, type LibraryFavorites, type LibraryReference } from "@/lib/croisee/library";
export const COMPANY_A = "a0000000-0000-4000-8000-000000000001";
export const COMPANY_B = "a0000000-0000-4000-8000-000000000002";
export const REF_A = "a0000000-0000-4000-8000-000000000011";
export const REF_B = "a0000000-0000-4000-8000-000000000012";
export const REF_C = "a0000000-0000-4000-8000-000000000013";
export const USER_A = "fictif-acteur-a";
export const USER_B = "fictif-acteur-b";
export function libraryRef(over: Partial<LibraryReference> = {}): LibraryReference {
  return { id: REF_A, title: "Rémunération · référence fictive", theme: "remuneration", reference: "Texte de démonstration", url: "https://www.legifrance.gouv.fr/liste/idcc", versionDate: null, readDate: "2026-11-30", note: "Note documentaire fictive", archived: false, author: "Éditeur fictif", updatedAt: "2026-12-01T10:00:00.000Z", ...over };
}
export function libraryDoc(over: Partial<LibraryDocument> = {}): LibraryDocument { return { ...emptyLibrary(), references: [libraryRef(), libraryRef({ id: REF_B, title: "Temps · référence fictive", theme: "temps" }), libraryRef({ id: REF_C, title: "Archive fictive", archived: true })], ...over }; }
export function favoritesDoc(over: Partial<LibraryFavorites> = {}): LibraryFavorites { return { ...emptyLibraryFavorites(), entries: [{ userId: USER_A, referenceIds: [REF_A] }, { userId: USER_B, referenceIds: [REF_B, REF_C] }], ...over }; }
export const libraryForm = (over: Partial<Record<string, string>> = {}) => { const form = new FormData(); for (const [key, value] of Object.entries({ title: "Nouvelle référence fictive", theme: "rupture", reference: "Document fictif", url: "https://entreprendre.service-public.gouv.fr/vosdroits/N24267", versionDate: "", readDate: "2026-12-01", note: "", ...over })) if (value !== undefined) form.set(key, value); return form; };
