import { z } from "zod";
import { isIsoDate } from "@/lib/dates";
import type { SheetSpec } from "@/lib/export/xlsx";

export const BDESE_KEY = "rh.bdese.v1" as const;
export const BDESE_CHAPTERS = [
  { id: "00", label: "Documents" },
  { id: "01", label: "Investissements" },
  { id: "02", label: "Égalité professionnelle" },
  { id: "03", label: "Fonds propres, endettement et impôts" },
  { id: "04", label: "Rémunération des salariés et dirigeants" },
  { id: "05", label: "Activités sociales, culturelles et représentation du personnel" },
  { id: "06", label: "Rémunération des financeurs" },
  { id: "07", label: "Flux financiers à destination de l’entreprise" },
  { id: "08", label: "Partenariats" },
  { id: "09", label: "Transferts entre entités du groupe" },
  { id: "10", label: "Environnement" },
] as const;
export type BdeseChapter = (typeof BDESE_CHAPTERS)[number]["id"];
export const BDESE_REGIMES = [
  { id: "undetermined", label: "À déterminer" },
  { id: "accord", label: "Accord renseigné" },
  { id: "50-299", label: "Supplétif · 50 à 299 salariés" },
  { id: "300+", label: "Supplétif · 300 salariés et plus" },
] as const;
export const BDESE_STATUSES = [
  { id: "missing", label: "À renseigner" },
  { id: "documented", label: "Renseigné" },
  { id: "review", label: "À vérifier" },
  { id: "not_applicable", label: "Non applicable motivé" },
] as const;
export const BDESE_SOURCES = [
  { label: "BDESE · Service Public", href: "https://entreprendre.service-public.gouv.fr/vosdroits/F32193" },
  { label: "Contenu supplétif · Code du travail", href: "https://www.legifrance.gouv.fr/codes/section_lc/LEGITEXT000006072050/LEGISCTA000036411564/?anchor=LEGIARTI000049905537" },
] as const;
export const BDESE_DEFINITION = "Dossier de préparation annuel de la société sélectionnée. Les rubriques organisent le travail ; leur présence ne certifie ni l’assujettissement, ni l’exhaustivité ou la conformité du dossier. Les données RH Clair gardent leur population et leurs définitions propres.";
export const MAX_BDESE_ROWS = 1000;
const chapterIds = BDESE_CHAPTERS.map(c => c.id) as [BdeseChapter, ...BdeseChapter[]];
const referenceYear = z.number().int().min(2000).max(2100);
const text = (max: number) => z.string().trim().max(max);
const rowSchema = z.object({
  id: z.string().uuid(), chapter: z.enum(chapterIds), year: z.number().int().min(1998).max(2103),
  title: text(160).min(1, "Le libellé est requis."), value: text(3000).min(1).nullable(), unit: text(80),
  origin: z.enum(["saisie", "perspective"]), source: text(500), sourceDate: z.string().refine(isIsoDate, "Date de source invalide.").nullable(),
  comment: text(2000), status: z.enum(["missing", "documented", "review", "not_applicable"]), updatedAt: z.string().datetime(), author: text(160).min(1),
}).strict().superRefine((row, ctx) => {
  if (row.status === "documented" && (row.value === null || !row.source)) ctx.addIssue({ code: "custom", message: "Une information renseignée demande une valeur et une référence de source." });
  if (row.status === "not_applicable" && (!row.comment || row.value !== null)) ctx.addIssue({ code: "custom", message: "Une information non applicable demande un motif et aucune valeur." });
  if (row.status === "missing" && row.value !== null) ctx.addIssue({ code: "custom", message: "Choisis « À vérifier » ou « Renseigné » pour conserver une valeur." });
});
const dossierSchema = z.object({
  year: referenceYear, regime: z.enum(["undetermined", "accord", "50-299", "300+"]), agreementReference: text(500), rows: z.array(rowSchema).max(MAX_BDESE_ROWS),
}).strict().superRefine((dossier, ctx) => {
  if (dossier.regime === "accord" && !dossier.agreementReference) ctx.addIssue({ code: "custom", message: "Renseigne la référence de l’accord choisi." });
  const ids = new Set<string>();
  for (const row of dossier.rows) {
    if (ids.has(row.id)) ctx.addIssue({ code: "custom", message: "Une information est présente deux fois." });
    ids.add(row.id);
    if (row.year < dossier.year - 2 || row.year > dossier.year + 3) ctx.addIssue({ code: "custom", message: "L’année doit appartenir à l’horizon du dossier, de N−2 à N+3." });
    if (row.year > dossier.year && row.origin !== "perspective") ctx.addIssue({ code: "custom", message: "Une année après l’année de référence doit être qualifiée de perspective." });
  }
});
const stateSchema = z.object({ version: z.literal(1), revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1), dossiers: z.array(dossierSchema).max(50) }).strict().superRefine((state, ctx) => {
  if (new Set(state.dossiers.map(d => d.year)).size !== state.dossiers.length) ctx.addIssue({ code: "custom", message: "Un dossier existe déjà pour cette année." });
  if (state.dossiers.reduce((n, d) => n + d.rows.length, 0) > 5000) ctx.addIssue({ code: "custom", message: "La limite d’informations de cet espace de travail est atteinte." });
});
export type BdeseRow = z.infer<typeof rowSchema>;
export type BdeseDossier = z.infer<typeof dossierSchema>;
export type BdeseState = z.infer<typeof stateSchema>;
export class BdeseError extends Error { constructor(message: string) { super(message); this.name = "BdeseError"; } }
export const emptyBdeseState = (): BdeseState => ({ version: 1, revision: 0, dossiers: [] });
export function parseBdeseState(value: unknown): BdeseState | null { const parsed = stateSchema.safeParse(value); return parsed.success ? parsed.data : null; }
export function emptyBdeseDossier(year: number): BdeseDossier { if (!referenceYear.safeParse(year).success) throw new BdeseError("Année de dossier invalide."); return { year, regime: "undetermined", agreementReference: "", rows: [] }; }
export function bdeseYear(value: string, fallback: number): number { const year = /^\d{4}$/.test(value) ? Number(value) : NaN; return referenceYear.safeParse(year).success ? year : fallback; }
export function bdeseHorizon(year: number): number[] { emptyBdeseDossier(year); return Array.from({ length: 6 }, (_, i) => year - 2 + i); }
export function bdeseDossier(state: BdeseState, year: number): BdeseDossier { return state.dossiers.find(d => d.year === year) ?? emptyBdeseDossier(year); }
function validateState(value: BdeseState): BdeseState { const parsed = stateSchema.safeParse(value); if (!parsed.success) throw new BdeseError(parsed.error.issues[0]?.message ?? "Dossier invalide."); return parsed.data; }
export function replaceBdeseDossier(state: BdeseState, dossier: BdeseDossier): BdeseState { return validateState({ ...state, dossiers: [...state.dossiers.filter(d => d.year !== dossier.year), dossier].sort((a, b) => a.year - b.year) }); }
export function putBdeseRow(state: BdeseState, year: number, row: BdeseRow, editing: boolean): BdeseState {
  const dossier = bdeseDossier(state, year); const exists = dossier.rows.some(r => r.id === row.id);
  if (editing !== exists) throw new BdeseError(editing ? "Information introuvable dans ce dossier." : "Information déjà présente. Recharge la page.");
  return replaceBdeseDossier(state, { ...dossier, rows: [...dossier.rows.filter(r => r.id !== row.id), row] });
}
export function removeBdeseRow(state: BdeseState, year: number, rowId: string): BdeseState {
  const dossier = bdeseDossier(state, year);
  if (!dossier.rows.some(r => r.id === rowId)) throw new BdeseError("Information introuvable dans ce dossier.");
  return replaceBdeseDossier(state, { ...dossier, rows: dossier.rows.filter(r => r.id !== rowId) });
}
export function rowFromBdeseForm(form: FormData, id: string, now: string, author: string): BdeseRow {
  const field = (name: string) => String(form.get(name) ?? "").trim();
  const parsed = rowSchema.safeParse({ id, chapter: field("chapter"), year: /^\d{4}$/.test(field("rowYear")) ? Number(field("rowYear")) : NaN, title: field("title"), value: field("value") || null, unit: field("unit"), origin: field("origin"), source: field("source"), sourceDate: field("sourceDate") || null, comment: field("comment"), status: field("status"), updatedAt: now, author });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue?.code === "custom") throw new BdeseError(issue.message);
    const labels: Record<string, string> = { chapter: "Choisis un chapitre du dossier.", year: "Choisis une année de l’horizon du dossier.", title: "Le libellé est requis, avec 160 caractères au plus.", value: "La valeur peut contenir 3 000 caractères au plus.", unit: "L’unité peut contenir 80 caractères au plus.", origin: "Choisis une origine proposée.", status: "Choisis un statut proposé.", source: "La référence de source peut contenir 500 caractères au plus.", comment: "Le commentaire peut contenir 2 000 caractères au plus." };
    throw new BdeseError(labels[String(issue?.path[0])] ?? "Information invalide. Recharge la page.");
  }
  return parsed.data;
}
export function bdeseCounts(dossier: BdeseDossier) {
  return Object.fromEntries(BDESE_STATUSES.map(s => [s.id, dossier.rows.filter(r => r.status === s.id).length])) as Record<BdeseRow["status"], number>;
}
export function bdeseSheet(dossier: BdeseDossier): SheetSpec {
  return { name: `BDESE ${dossier.year}`, note: BDESE_DEFINITION, columns: [
    { key: "chapter", header: "Chapitre", kind: "text", width: 35 }, { key: "title", header: "Information", kind: "text", width: 35 },
    { key: "year", header: "Année", kind: "nombre" }, { key: "origin", header: "Origine", kind: "text" }, { key: "value", header: "Valeur saisie", kind: "text", width: 35 },
    { key: "unit", header: "Unité", kind: "text" }, { key: "status", header: "Statut", kind: "text" }, { key: "source", header: "Référence de source", kind: "text", width: 40 },
    { key: "date", header: "Date de source", kind: "date" }, { key: "updated", header: "Enregistré le", kind: "date" }, { key: "author", header: "Auteur de la saisie", kind: "text" }, { key: "observations", header: "Observations", kind: "text", width: 50 },
  ], rows: dossier.rows.map(row => [
    `${row.chapter} · ${BDESE_CHAPTERS.find(c => c.id === row.chapter)!.label}`, row.title, row.year, row.origin === "perspective" ? "Perspective saisie" : "Saisie observée",
    row.value ?? { nd: row.status === "not_applicable" ? `non applicable : ${row.comment}` : "valeur non renseignée" }, row.unit || { nd: "unité non renseignée" },
    BDESE_STATUSES.find(s => s.id === row.status)!.label, row.source || { nd: "référence non renseignée" }, row.sourceDate ?? { nd: "date de source non renseignée" }, row.updatedAt, row.author, row.comment,
  ]) };
}
