import { z } from "zod";
import { isIsoDate } from "@/lib/dates";

export const LIBRARY_KEY = "rh.croisee.library.v1" as const;
export const LIBRARY_FAVORITES_KEY = "rh.croisee.favorites.v1" as const;
export const LIBRARY_THEMES = [
  { id: "contrats", label: "Contrats et convention collective" },
  { id: "remuneration", label: "Rémunération et cotisations" },
  { id: "temps", label: "Temps de travail" },
  { id: "absences", label: "Absences et congés" },
  { id: "rupture", label: "Ruptures et restructuration" },
  { id: "egalite", label: "Égalité professionnelle" },
  { id: "collectif", label: "Relations collectives" },
  { id: "autre", label: "Autre référence" },
] as const;
export type LibraryTheme = (typeof LIBRARY_THEMES)[number]["id"];
export const OFFICIAL_LIBRARY_PORTALS = [
  { title: "Conventions collectives · Légifrance", url: "https://www.legifrance.gouv.fr/liste/idcc", detail: "Recherche d’une convention collective par nom ou numéro IDCC." },
  { title: "Trouver une convention · Code du travail numérique", url: "https://code.travail.gouv.fr/outils/convention-collective/convention", detail: "Recherche officielle ; aucune convention n’est attribuée automatiquement par Clair." },
  { title: "Ressources humaines · Service Public", url: "https://entreprendre.service-public.gouv.fr/vosdroits/N24267", detail: "Accès aux fiches officielles pour les entreprises." },
] as const;
export const OFFICIAL_LIBRARY_HOSTS = ["legifrance.gouv.fr", "www.legifrance.gouv.fr", "code.travail.gouv.fr", "travail-emploi.gouv.fr", "service-public.gouv.fr", "www.service-public.gouv.fr", "entreprendre.service-public.gouv.fr", "boss.gouv.fr", "urssaf.fr", "www.urssaf.fr"] as const;
export function officialLibraryUrl(raw: string): string | null {
  try { const url = new URL(raw.trim()); return url.protocol === "https:" && !url.username && !url.password && !url.port && (OFFICIAL_LIBRARY_HOSTS as readonly string[]).includes(url.hostname.toLowerCase()) ? url.href : null; }
  catch { return null; }
}
const text = (max: number) => z.string().max(max).refine(value => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value));
const required = (max: number) => text(max).refine(value => value.trim().length > 0);
const date = z.string().refine(isIsoDate);
const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
const refSchema = z.object({
  id: z.string().uuid(), title: required(200), theme: z.enum(LIBRARY_THEMES.map(x => x.id) as [LibraryTheme, ...LibraryTheme[]]),
  reference: required(300), url: required(2000).refine(value => officialLibraryUrl(value) !== null),
  versionDate: date.nullable(), readDate: date, note: text(3000), archived: z.boolean(),
  author: required(200), updatedAt: z.string().datetime(),
}).strict();
const conventionSchema = z.object({ idcc: z.string().regex(/^\d{4}$/).nullable(), title: text(200), source: text(500), readDate: date.nullable(), note: text(2000) }).strict().superRefine((row, ctx) => {
  if ((row.idcc || row.title.trim() || row.source.trim() || row.note.trim() || row.readDate) && (!row.idcc || !row.source.trim() || !row.readDate)) ctx.addIssue({ code: "custom", message: "Une convention déclarée exige un IDCC de quatre chiffres, une source et sa date de lecture." });
});
const documentSchema = z.object({ version: z.literal(1), revision, convention: conventionSchema, references: z.array(refSchema).max(500) }).strict().superRefine((doc, ctx) => {
  if (new Set(doc.references.map(row => row.id)).size !== doc.references.length) ctx.addIssue({ code: "custom", message: "Référence en double." });
});
const favoriteSchema = z.object({ version: z.literal(1), revision, entries: z.array(z.object({ userId: required(128), referenceIds: z.array(z.string().uuid()).max(500) }).strict()).max(1000) }).strict().superRefine((doc, ctx) => {
  if (new Set(doc.entries.map(row => row.userId)).size !== doc.entries.length || doc.entries.some(row => new Set(row.referenceIds).size !== row.referenceIds.length)) ctx.addIssue({ code: "custom", message: "Favoris en double." });
});
export type LibraryReference = z.infer<typeof refSchema>;
export type LibraryConvention = z.infer<typeof conventionSchema>;
export type LibraryDocument = z.infer<typeof documentSchema>;
export type LibraryFavorites = z.infer<typeof favoriteSchema>;
export const emptyLibrary = (): LibraryDocument => ({ version: 1, revision: 0, convention: { idcc: null, title: "", source: "", readDate: null, note: "" }, references: [] });
export const emptyLibraryFavorites = (): LibraryFavorites => ({ version: 1, revision: 0, entries: [] });
export function parseLibrary(value: unknown): LibraryDocument | null { const parsed = documentSchema.safeParse(value); return parsed.success ? parsed.data : null; }
export function parseLibraryFavorites(value: unknown): LibraryFavorites | null { const parsed = favoriteSchema.safeParse(value); return parsed.success ? parsed.data : null; }
export const libraryThemeLabel = (id: LibraryTheme) => LIBRARY_THEMES.find(item => item.id === id)!.label;
const normalized = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
export function filterLibrary(references: readonly LibraryReference[], query: { q?: string; theme?: string; favoritesOnly?: boolean }, favoriteIds: readonly string[]): LibraryReference[] {
  const q = normalized((query.q ?? "").trim().slice(0, 120));
  const theme = LIBRARY_THEMES.some(item => item.id === query.theme) ? query.theme : "";
  const favorites = new Set(favoriteIds);
  return references.filter(row => !row.archived && (!theme || row.theme === theme) && (!query.favoritesOnly || favorites.has(row.id)) && (!q || normalized([row.title, row.reference, row.note, row.url, libraryThemeLabel(row.theme)].join(" ")).includes(q)))
    .sort((a, b) => a.title.localeCompare(b.title, "fr") || a.id.localeCompare(b.id));
}
export function currentLibraryFavorites(document: LibraryFavorites, userId: string, references: readonly LibraryReference[]): string[] {
  const allowed = new Set(references.filter(row => !row.archived).map(row => row.id));
  return (document.entries.find(row => row.userId === userId)?.referenceIds ?? []).filter(id => allowed.has(id));
}
export function toggleLibraryFavorite(document: LibraryFavorites, userId: string, referenceId: string, references: readonly LibraryReference[]): LibraryFavorites {
  if (!references.some(row => row.id === referenceId && !row.archived)) throw new Error("Référence indisponible pour cette société.");
  const own = document.entries.find(row => row.userId === userId)?.referenceIds ?? [];
  const next = own.includes(referenceId) ? own.filter(id => id !== referenceId) : [...own, referenceId];
  return { ...document, entries: [...document.entries.filter(row => row.userId !== userId), { userId, referenceIds: next }] };
}
