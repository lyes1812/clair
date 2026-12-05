import { z } from "zod";
import { isIsoDate, isMonth, monthRange } from "@/lib/connectors/months";

// Compléments documentaires : ils ne modifient jamais les sources, les calculs
// de paie ou les scénarios. Une absence n'est pas un zéro et un brouillon n'est
// pas une donnée validée. Les codes sont stables pour les imports et exports.
export const COMPLEMENT_KEY = "rh.croisee.complements.v1" as const;
export const COMPLEMENT_UNITS = ["eur", "nombre", "jours", "heures", "etp", "pourcent", "annees", "texte"] as const;
export type ComplementUnit = typeof COMPLEMENT_UNITS[number];
export const COMPLEMENT_UNIT_LABELS: Record<ComplementUnit, string> = { eur: "€", nombre: "nombre", jours: "jours", heures: "heures", etp: "ETP", pourcent: "%", annees: "années", texte: "texte" };
export type ComplementChapter = "synthese" | "effectifs" | "absences" | "fixe-variable" | "budget" | "paie-compta" | "effets";
export type ComplementDefinition = { id: string; chapter: ComplementChapter; label: string; definition: string; units: readonly ComplementUnit[]; sensitive: boolean };
const metric = (id: string, chapter: ComplementChapter, label: string, definition: string, units: readonly ComplementUnit[], sensitive = true): ComplementDefinition => ({ id, chapter, label, definition, units, sensitive });
export const COMPLEMENT_DEFINITIONS: readonly ComplementDefinition[] = [
  metric("commentaire", "synthese", "Commentaire du mois", "Commentaire de gestion daté, relatif au mois et au service sélectionnés. Aucune donnée individuelle dans le texte.", ["texte"], false),
  metric("effectifs-sexe", "effectifs", "Femmes et hommes", "Répartition agrégée selon la définition et le périmètre explicités par la source. Une catégorie par ligne.", ["nombre"]),
  metric("effectifs-csp", "effectifs", "Cadres, non-cadres et catégories socioprofessionnelles", "Classification professionnelle documentée. Le caractère cadre dirigeant ne définit pas la population cadre.", ["nombre"]),
  metric("effectifs-anciennete-legale", "effectifs", "Ancienneté reconnue", "Ancienneté reconnue par la source, avec définition de la continuité et des reprises. Distincte de la durée du contrat calculée ci-dessus.", ["annees", "nombre"]),
  metric("effectifs-etp-budget", "effectifs", "ETP budgétés et écart", "ETP budgétés : préciser fin de mois ou moyenne, population et source. Un écart doit utiliser la même convention que le réel ; la saisie n'est pas rapprochée automatiquement.", ["etp"]),
  metric("effectifs-postes", "effectifs", "Postes ouverts non pourvus", "Postes autorisés et ouverts à la date de référence, non pourvus, hors candidatures. Définir les quotités et le périmètre.", ["nombre", "etp"]),
  metric("effectifs-essai", "effectifs", "Fins de période d’essai", "Nombre agrégé d'échéances d'essai documentées, renouvellements pris en compte selon la définition source. Ne pas saisir de noms.", ["nombre"]),
  metric("effectifs-motifs", "effectifs", "Motifs de sortie", "Nombre de sorties par motif documenté. Ne jamais inférer le motif à partir d'une indemnité ou d'un libellé de contrat.", ["nombre"]),
  metric("absences-arrets", "absences", "Statistiques d’arrêts sur douze mois glissants", "Définir explicitement la fenêtre, la fusion des épisodes, le seuil d'arrêt court et les unités. Aucun diagnostic ou détail nominatif.", ["nombre", "jours", "heures", "pourcent"]),
  metric("absences-soldes", "absences", "Soldes de congés et RTT", "Solde à date en jours, selon le compteur et la convention de décompte de la source. Une provision en euros n'est pas un solde en jours.", ["jours"]),
  metric("fixe-variable-iccp", "fixe-variable", "Indemnités compensatrices de congés payés", "Montant explicitement identifié par la source. Préciser brut ou coût chargé ; ne pas ajouter à la masse réelle si déjà inclus.", ["eur"]),
  metric("fixe-variable-calendrier", "fixe-variable", "Calendrier des primes", "Montants et mois de versement des primes selon un calendrier documenté ; distinguer constaté et prévisionnel dans le libellé.", ["eur"]),
  metric("fixe-variable-heures-sup", "fixe-variable", "Heures supplémentaires", "Volume ou montant explicitement qualifié par la source. Une lecture de bulletin exige une rubrique et une colonne identifiées sans ambiguïté. Préciser brut ou chargé pour les euros.", ["heures", "eur"]),
  metric("fixe-variable-fixe-contractuel", "fixe-variable", "Fixe contractuel et rapprochement du brut", "Base fixe contractuelle et écart au brut selon une définition documentée (quotité, période, rappels, absences). Aucune assimilation du brut au fixe.", ["eur"]),
  metric("fixe-variable-rigidite", "fixe-variable", "Rigidité de la rémunération", "Fixe et avantages obligatoires rapportés à un dénominateur explicite, selon une classification documentée. Aucun ratio calculé sans cette définition.", ["eur", "pourcent"]),
  metric("budget-conges-retours", "budget", "Plan de congés et retours", "Plan agrégé documenté des congés et retours. Les hypothèses d'absence et changements du scénario sont affichées séparément ; aucune date de retour n'est inférée.", ["nombre", "etp"]),
  metric("paie-compta-decaissements", "paie-compta", "Décaissements par créancier", "Montant de règlement par créancier et échéance, selon une source de trésorerie ou une grille de comptes explicitée. Ne pas assimiler cotisation et paiement.", ["eur"], false),
  metric("paie-compta-decaissements-estimes", "paie-compta", "Estimation des décaissements à venir", "Hypothèse de règlement datée par créancier avec base de calcul, échéance et auteur de la source. Aucune moyenne historique automatique.", ["eur"], false),
  metric("paie-compta-provisions-rtt-primes", "paie-compta", "Provisions RTT et primes", "Provision sourcée en euros à date, nature, méthode et brut/chargé explicités. Ne remplace pas les provisions CP lues dans le journal.", ["eur"]),
  metric("effets-structure", "effets", "Effet de structure professionnelle", "Effet documenté à conventions constantes à partir de catégories et dates sourcées. Les changements de service/quotité du scénario ne sont pas un effet CSP.", ["eur", "pourcent", "etp"]),
  metric("effets-hausses", "effets", "Hausses de base observées", "Hausse du salaire de base constatée à population et quotité comparables. La variation de brut n'est pas une hausse de base.", ["eur", "pourcent"]),
];
export const complementDefinition = (id: string) => COMPLEMENT_DEFINITIONS.find(d => d.id === id);
export const complementScope = (service: string | null | undefined) => service === undefined ? "all" : service === null ? "unassigned" : `service:${service}`;
export const scopeSchema = z.object({ from: z.string().refine(isMonth), to: z.string().refine(isMonth), service: z.string().min(1).max(500) }).strict().refine(s => s.from <= s.to && monthRange(s.from, s.to).length <= 120 && (s.service === "all" || s.service === "unassigned" || /^service:.+/.test(s.service)), "Période ou service invalide.");
export type ComplementScope = z.infer<typeof scopeSchema>;
const decimal = /^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,4})?$/;
export function exactDecimal(value: string, scale: number): number | null {
  if (!decimal.test(value)) return null;
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  const digits = String(scale).length - 1;
  if (fraction.length > digits) return null;
  const n = (BigInt(whole) * BigInt(scale) + BigInt(fraction.padEnd(digits, "0") || "0")) * (value.startsWith("-") ? -1n : 1n);
  return n > BigInt(Number.MAX_SAFE_INTEGER) || n < BigInt(Number.MIN_SAFE_INTEGER) ? null : Number(n);
}
const entrySchema = z.object({
  id: z.string().uuid(), metric: z.string().max(80), scope: scopeSchema,
  label: z.string().trim().min(1).max(120), value: z.string().trim().max(1600).nullable(), unit: z.enum(COMPLEMENT_UNITS),
  definition: z.string().trim().min(1).max(1200), source: z.string().trim().max(240), sourceDate: z.string(),
  status: z.enum(["draft", "documented"]), population: z.number().int().safe().nonnegative().nullable(),
  updatedAt: z.string().datetime(),
}).strict().superRefine((entry, ctx) => {
  const d = complementDefinition(entry.metric);
  if (!d || !d.units.includes(entry.unit)) ctx.addIssue({ code: "custom", message: "Indicateur ou unité invalide." });
  if (entry.value !== null && entry.unit !== "texte" && (!decimal.test(entry.value) || (entry.unit === "eur" && exactDecimal(entry.value, 100) === null) || (entry.unit === "nombre" && exactDecimal(entry.value, 1) === null) || (["etp", "pourcent", "jours", "heures", "annees"].includes(entry.unit) && exactDecimal(entry.value, 10_000) === null))) ctx.addIssue({ code: "custom", message: "Valeur invalide ou trop précise pour l’unité." });
  if (entry.value !== null && ["nombre", "annees"].includes(entry.unit) && Number(entry.value) < 0) ctx.addIssue({ code: "custom", message: "Un nombre de personnes ou une ancienneté ne peut pas être négatif." });
  if (entry.sourceDate && !isIsoDate(entry.sourceDate)) ctx.addIssue({ code: "custom", message: "Date de source invalide." });
  if (entry.status === "documented" && (entry.value === null || entry.value === "" || !entry.source || !isIsoDate(entry.sourceDate))) ctx.addIssue({ code: "custom", message: "Une donnée documentée exige valeur, source et date de source." });
  if (entry.metric === "commentaire" && entry.scope.from !== entry.scope.to) ctx.addIssue({ code: "custom", message: "Le commentaire porte sur un seul mois." });
});
const documentSchema = z.object({ version: z.literal(1), revision: z.number().int().safe().nonnegative(), entries: z.array(entrySchema).max(500) }).strict().refine(d => new Set(d.entries.map(e => e.id)).size === d.entries.length, "Identifiants dupliqués.");
export type ComplementEntry = z.infer<typeof entrySchema>;
export type ComplementDocument = z.infer<typeof documentSchema>;
export const emptyComplements = (): ComplementDocument => ({ version: 1, revision: 0, entries: [] });
export const parseComplements = (value: unknown): ComplementDocument | null => { const r = documentSchema.safeParse(value); return r.success ? r.data : null; };
export const parseComplementEntry = (value: unknown): ComplementEntry | null => { const r = entrySchema.safeParse(value); return r.success ? r.data : null; };
export function selectedComplements(doc: ComplementDocument, chapter: string, scope: ComplementScope): ComplementEntry[] {
  return doc.entries.filter(e => complementDefinition(e.metric)?.chapter === chapter && e.scope.service === scope.service && e.scope.from === (e.metric === "commentaire" ? scope.to : scope.from) && e.scope.to === scope.to);
}
export function complementVisibility(entry: ComplementEntry, canEdit: boolean, threshold: number | null): string | null {
  if (entry.status === "draft") return "Brouillon : donnée non validée.";
  if (!complementDefinition(entry.metric)?.sensitive || canEdit) return null;
  if (threshold === null) return "Seuil de confidentialité non défini.";
  if (entry.population === null) return "Population du complément non documentée : contrôle de confidentialité impossible.";
  return entry.population < threshold ? "Population sous le seuil de confidentialité." : null;
}
// Une saisie peut décrire un total et ses sous-groupes. Aucune partition n'étant
// prouvée, masquer une seule cellule laisserait retrouver le petit groupe par
// différence entre services ou entre périodes. Cette fonction reçoit donc le
// document complet de la société AVANT tout filtre. Tout l'indicateur est masqué
// dès qu'une de ses lignes sensibles n'est pas publiable, sur tous les périmètres.
export function complementGroupVisibility(entries: ComplementEntry[], canEdit: boolean, threshold: number | null): Map<string, string | null> {
  const result = new Map(entries.map(e => [e.id, complementVisibility(e, canEdit, threshold)]));
  if (canEdit) return result;
  const group = (e: ComplementEntry) => e.metric;
  const hiddenGroups = new Set(entries.filter(e => complementDefinition(e.metric)?.sensitive && result.get(e.id) !== null).map(group));
  for (const e of entries) if (hiddenGroups.has(group(e))) result.set(e.id, "Confidentialité : ensemble de cet indicateur masqué sur toutes les périodes et tous les services pour éviter une déduction entre total et sous-groupes.");
  return result;
}

// CSV volontairement explicite et borné. Aucun champ manquant n'est remplacé
// par une valeur implicite ; pas de détection par nom de rubrique.
export const COMPLEMENT_CSV_HEADER = "societe;indicateur;de;a;service;libelle;valeur;unite;definition;source;date_source;statut;population";
function csvRows(text: string): string[][] {
  if (text.length > 200_000) throw new Error("Import trop volumineux.");
  const rows: string[][] = []; let row: string[] = [], cell = "", quoted = false, closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') { quoted = false; closed = true; } else cell += c; continue; }
    if (closed && ![";", "\r", "\n"].includes(c)) throw new Error("Guillemets CSV invalides après fermeture.");
    if (c === '"') { if (cell || closed) throw new Error("Guillemets CSV invalides."); quoted = true; }
    else if (c === ";" || c === "\n") { row.push(cell.replace(/\r$/, "")); cell = ""; closed = false; if (c === "\n") { if (row.some(Boolean)) rows.push(row); row = []; } }
    else cell += c;
  }
  if (quoted) throw new Error("Guillemets CSV non fermés.");
  row.push(cell.replace(/\r$/, "")); if (row.some(Boolean)) rows.push(row);
  if (rows.length > 201) throw new Error("Limite : 200 lignes par import.");
  return rows;
}
export function parseComplementCsv(text: string, company: string, scope: ComplementScope, chapter: string, ids: () => string, now: string): ComplementEntry[] {
  const rows = csvRows(text.replace(/^\uFEFF/, ""));
  if (rows.shift()?.join(";") !== COMPLEMENT_CSV_HEADER) throw new Error("En-tête CSV attendu : " + COMPLEMENT_CSV_HEADER);
  if (!rows.length) throw new Error("Aucune ligne à importer.");
  return rows.map((r, i) => {
    if (r.length !== 13 || r[0] !== company || r[2] !== scope.from || r[3] !== scope.to || r[4] !== scope.service || complementDefinition(r[1])?.chapter !== chapter) throw new Error(`Ligne ${i + 2} : société, période, service ou indicateur différent du formulaire.`);
    const entry = parseComplementEntry({ id: ids(), metric: r[1], scope, label: r[5], value: r[6] === "" ? null : r[6].replace(",", "."), unit: r[7], definition: r[8], source: r[9], sourceDate: r[10], status: r[11], population: r[12] === "" ? null : /^\d+$/.test(r[12]) ? Number(r[12]) : NaN, updatedAt: now });
    if (!entry) throw new Error(`Ligne ${i + 2} : valeur, définition, unité ou source invalide.`);
    return entry;
  });
}
