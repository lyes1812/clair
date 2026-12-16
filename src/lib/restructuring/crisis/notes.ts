import { z } from "zod/v4";
import { canonicalJson, sha256 } from "@/lib/crypto";
import { formatDate } from "@/lib/dates";
import { formatEuros } from "@/lib/money";
import { WEEK_COUNT, type PlanValue, type ScenarioPlan } from "./cashplan";
import { claimsByRank, type ClaimsView } from "./claims";
import type { AvailableAssets, CrisisRatio } from "./dashboard";
import type { CrisisPosition } from "./model";

// Cap 13, lot L7b : notes rédigées par l'IA (Mistral) et pièces à joindre par procédure.
// Règle : l'IA ne reçoit que des agrégats, aucun nom de créancier, de salarié ni de scénario (décision de Lyes du 05/12/2026).
// Elle écrit le texte avec des balises {balise} ; Clair remplace chaque balise par la valeur de l'Excel. Un chiffre écrit
// par le modèle hors balise fait rejeter la note : aucune valeur n'est tapée par l'IA.

export const PROCEDURES = [
  { id: "mandat_ad_hoc", label: "Mandat ad hoc", article: "R.611-18" },
  { id: "conciliation", label: "Conciliation", article: "R.611-22" },
  { id: "sauvegarde", label: "Sauvegarde", article: "R.621-1" },
] as const;
export type ProcedureId = typeof PROCEDURES[number]["id"];
export const NOTE_KINDS = [{ id: "synthese", label: "Note de synthèse" }, ...PROCEDURES.map((p) => ({ id: p.id, label: `Exposé pour la demande de ${p.label.toLowerCase()}` }))] as const;
export type NoteKind = "synthese" | ProcedureId;
export const isProcedure = (v: unknown): v is ProcedureId => PROCEDURES.some((p) => p.id === v);
export const isNoteKind = (v: unknown): v is NoteKind => v === "synthese" || isProcedure(v);

// --- Pièces à joindre (référentiel validé par Lyes le 04/12/2026, articles du Code de commerce) ---------------------------
/** produces : la pièce que Clair établit lui-même ; « partial » = Clair en donne une partie, le reste est à fournir. */
export type Piece = { id: string; ref: string; label: string; clair: "oui" | "partie" | "non"; where: string | null; needs?: "plan" | "claims" };
export const PIECES: Record<ProcedureId, Piece[]> = {
  mandat_ad_hoc: [
    { id: "demande", ref: "1", label: "Demande écrite exposant les raisons", clair: "partie", where: "Notes validées de Cap 13, à reprendre par le dirigeant ou son conseil" },
    { id: "mandataire", ref: "2", label: "Identité et adresse du mandataire proposé (facultatif)", clair: "non", where: null },
    { id: "usuelles", ref: "3", label: "Pièces usuelles des greffes : situation de trésorerie, état des dettes, derniers comptes", clair: "partie", where: "Plan 13 semaines et état des créances ; comptes annuels à fournir", needs: "plan" },
  ],
  conciliation: [
    { id: "siren", ref: "1°", label: "Numéro unique d’identification (SIREN)", clair: "non", where: null },
    { id: "creances", ref: "2°", label: "État des créances et des dettes avec échéancier, et liste des principaux créanciers", clair: "oui", where: "Annexes 2 et 3, dix premiers créanciers", needs: "claims" },
    { id: "suretes", ref: "3°", label: "État actif et passif des sûretés, et engagements hors bilan", clair: "partie", where: "Annexe 5 (sûretés saisies par créance) ; hors bilan à fournir", needs: "claims" },
    { id: "comptes", ref: "4°", label: "Comptes annuels, tableau de financement, actif réalisable et disponible et passif exigible des trois derniers exercices", clair: "partie", where: "Actif disponible et passif exigible à la date d’arrêté ; comptes des trois exercices à fournir", needs: "claims" },
    { id: "attestation", ref: "5°", label: "Attestation sur l’honneur : pas de conciliation dans les trois mois précédant la requête", clair: "non", where: null },
    { id: "frais", ref: "6°", label: "Prise en charge éventuelle des frais par un tiers", clair: "non", where: null },
    { id: "autres", ref: "—", label: "Le cas échéant : ordre ou autorité d’une profession libérale réglementée ; conciliateur proposé", clair: "non", where: null },
  ],
  sauvegarde: [
    { id: "comptes", ref: "—", label: "Comptes annuels du dernier exercice", clair: "non", where: null },
    { id: "siren", ref: "1°", label: "Numéro unique d’identification", clair: "non", where: null },
    { id: "tresorerie", ref: "2°", label: "Situation de trésorerie", clair: "oui", where: "Annexe 1 (plan 13 semaines), date de départ à moins de 7 jours de la demande", needs: "plan" },
    { id: "previsionnel", ref: "3°", label: "Compte de résultat prévisionnel", clair: "non", where: null },
    { id: "effectif", ref: "4°", label: "Nombre de salariés et chiffre d’affaires du dernier exercice", clair: "non", where: null },
    { id: "creances", ref: "5°", label: "État chiffré des créances et des dettes : créanciers, montants à payer et à recouvrer", clair: "partie", where: "Annexes 2 et 3 ; adresses des créanciers et créances clients à fournir", needs: "claims" },
    { id: "suretes", ref: "6°", label: "État actif et passif des sûretés, et engagements hors bilan", clair: "partie", where: "Annexe 5 ; hors bilan à fournir", needs: "claims" },
    { id: "inventaire", ref: "7°", label: "Inventaire sommaire des biens du débiteur", clair: "non", where: null },
    { id: "cse", ref: "8°", label: "Nom et adresse des représentants du CSE", clair: "non", where: null },
    { id: "attestation", ref: "9°", label: "Attestation sur l’honneur : pas de mandat ad hoc ni de conciliation dans les 18 mois", clair: "non", where: null },
    { id: "liberale", ref: "10°", label: "Profession libérale réglementée : ordre ou autorité", clair: "non", where: null },
    { id: "icpe", ref: "11°", label: "Installation classée : copie de l’autorisation, de l’enregistrement ou de la déclaration", clair: "non", where: null },
    { id: "administrateur", ref: "12°", label: "Administrateur proposé : identité et adresse", clair: "non", where: null },
  ],
};
export type PieceStatus = "fournie" | "sans_objet";
export const PIECE_STATUS_LABEL = { fournie: "Fournie", sans_objet: "Sans objet", a_fournir: "À fournir" } as const;
export type PieceRow = Piece & { status: "produite" | "nd" | PieceStatus | "a_fournir"; detail: string };

/** État de chaque pièce : « produite » d'office quand Clair l'établit et que ses données existent ; sinon la saisie. */
export function pieceRows(procedure: ProcedureId, saisies: Record<string, PieceStatus>, data: { plan: boolean; claims: boolean; planReason: string | null; claimsReason: string | null }): PieceRow[] {
  return PIECES[procedure].map((p) => {
    const ok = p.needs === "plan" ? data.plan : p.needs === "claims" ? data.claims : true;
    const reason = p.needs === "plan" ? data.planReason : data.claimsReason;
    if (p.clair === "oui") return ok ? { ...p, status: "produite", detail: `Produite par Clair : ${p.where}` } : { ...p, status: "nd", detail: `n.d. — ${reason ?? "données absentes"}` };
    const s = saisies[p.id];
    const part = p.clair === "partie" ? (ok ? `Clair en produit une partie : ${p.where}.` : `n.d. — ${reason ?? "données absentes"}.`) : "";
    return { ...p, status: s ?? "a_fournir", detail: part };
  });
}

// --- Balises : agrégats seulement ---------------------------------------------------------------------------------------
const MEASURE_LABEL = { report: "report de décaissement", etalement: "étalement", moratoire: "moratoire", delais: "délais URSSAF ou fiscaux", encaissement: "encaissement exceptionnel" } as const;
export type Fact = { tag: string; label: string; text: string };
const eur = (cents: number) => formatEuros(cents);
const nd = (reason: string) => `n.d. (${reason})`;
const amount = (a: { cents: number | null; reason: string | null }) => a.cents === null ? nd(a.reason ?? "valeur absente") : eur(a.cents);

export type NoteSource = {
  asOf: string | null; position: CrisisPosition; plan: { kind: "nd"; reason: string } | PlanValue; claims: ClaimsView;
  assets: AvailableAssets; ratio: CrisisRatio; scenarioPlans: ScenarioPlan[] | null; overdraftCents: number | null;
  creditors: { count: number; topCents: number; totalCents: number } | null;
};

/** Valeurs que la note peut citer, chacune sous une balise. Aucun nom de tiers, de salarié ni de scénario. */
export function noteFacts(s: NoteSource): Fact[] {
  const f: Fact[] = [];
  const add = (tag: string, label: string, text: string) => f.push({ tag, label, text });
  add("horizon", "Horizon du plan de trésorerie", `${WEEK_COUNT} semaines`);
  add("date_arrete", "Date d’arrêté des comptes lus", s.asOf ? formatDate(s.asOf) : nd("aucun FEC appliqué"));
  if (s.position.kind === "value") {
    add("disponibilites", "Disponibilités à la date d’arrêté", amount(s.position.cash.available));
    add("dettes_comptabilisees", "Dettes comptabilisées (échues et non échues)", amount(s.position.totalDebt));
    for (const n of s.position.natures) add(`dettes_${n.id}`, `Dettes comptabilisées : ${n.label.toLowerCase()}`, amount(n.debt));
  } else add("disponibilites", "Disponibilités à la date d’arrêté", nd(s.position.reason));
  if (s.plan.kind === "value") {
    const p = s.plan;
    add("solde_depart", "Solde de trésorerie de départ", eur(p.start.cents));
    add("date_depart", "Date de départ du plan", formatDate(p.start.date));
    add("decouvert_autorise", "Découvert autorisé", s.overdraftCents === null ? nd("non saisi") : eur(s.overdraftCents));
    add("point_bas", "Point bas du plan de base", eur(p.lowPoint.cents));
    add("semaine_point_bas", "Semaine du point bas", `semaine ${p.lowPoint.week}`);
    add("date_point_bas", "Fin de la semaine du point bas", formatDate(p.weeks[p.lowPoint.week - 1].to));
    add("rupture", "Rupture de trésorerie du plan de base", p.rupture ? `semaine ${p.rupture.week} (du ${formatDate(p.rupture.from)} au ${formatDate(p.rupture.to)})` : `aucune rupture sur ${WEEK_COUNT} semaines`);
    add("solde_fin_horizon", "Solde à la fin de l’horizon", eur(p.weeks[WEEK_COUNT - 1].closing));
  } else add("point_bas", "Point bas du plan de base", nd(s.plan.reason));
  if (s.claims.kind === "value") {
    const t = s.claims.totals;
    add("passif_exigible", "Passif exigible (hors charges à payer et factures payées depuis)", eur(t.exigibleCents));
    add("passif_echu", "Passif exigible échu à la date d’arrêté", eur(t.echuCents));
    add("passif_a_echoir_horizon", `Passif à échoir dans les ${WEEK_COUNT} semaines`, eur(t.weeks.reduce((a, b) => a + b, 0)));
    add("passif_au_dela", `Passif à échoir au-delà de ${WEEK_COUNT} semaines`, eur(t.auDelaCents));
    add("passif_sans_echeance", "Passif sans échéance connue", eur(t.ndCents));
    const r = claimsByRank(s.claims.claims);
    for (const rank of r.totals) add(`passif_rang_${rank.id}`, `Passif exigible de rang ${rank.label.toLowerCase()}`, eur(rank.cents));
    add("passif_rang_non_choisi", "Passif exigible sans rang choisi", eur(r.unrankedCents));
  } else add("passif_exigible", "Passif exigible", nd(s.claims.reason));
  add("actif_disponible", "Actif disponible (disponibilités et découvert autorisé non tiré)", s.assets.kind === "value" ? eur(s.assets.totalCents) : nd(s.assets.reason));
  add("ratio_actif_passif_echu", "Actif disponible / passif exigible échu (indicateur)", s.ratio.kind === "value" ? (s.ratio.hundredths / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : nd(s.ratio.reason));
  if (s.creditors) {
    add("nombre_creanciers", "Nombre de créanciers du passif exigible", String(s.creditors.count));
    add("dix_premiers_creanciers", "Montant dû aux dix premiers créanciers", eur(s.creditors.topCents));
  }
  (s.scenarioPlans ?? []).forEach((sp, i) => {
    const k = i + 1;
    if (sp.kind === "nd") { add(`scenario_${k}_point_bas`, `Scénario ${k} : point bas`, nd(sp.reason)); return; }
    const kinds = [...new Set(sp.scenario.measures.map((m) => MEASURE_LABEL[m.kind]))].join(", ");
    add(`scenario_${k}_mesures`, `Scénario ${k} : types de mesures`, kinds || "aucune mesure");
    add(`scenario_${k}_point_bas`, `Scénario ${k} : point bas`, eur(sp.plan.lowPoint.cents));
    add(`scenario_${k}_rupture`, `Scénario ${k} : rupture`, sp.plan.rupture ? `semaine ${sp.plan.rupture.week}` : `aucune rupture sur ${WEEK_COUNT} semaines`);
    add(`scenario_${k}_reporte`, `Scénario ${k} : décaissements reportés après l’horizon`, eur(sp.beyondCents));
  });
  return f;
}
export const factsFingerprint = (facts: Fact[]) => sha256(canonicalJson(facts.map((x) => [x.tag, x.text])));

// --- Rédaction ----------------------------------------------------------------------------------------------------------
export const NOTE_PROMPT_VERSION = "note-v1";
const PURPOSE: Record<NoteKind, string> = {
  synthese: "une note de synthèse destinée au dirigeant et à son conseil : situation de trésorerie, passif exigible et ses échéances, principaux scénarios.",
  mandat_ad_hoc: "le projet d'exposé des raisons d'une demande de désignation d'un mandataire ad hoc : difficultés rencontrées, situation de trésorerie, passif, et ce que la négociation doit permettre.",
  conciliation: "le projet d'exposé d'une requête en conciliation : situation économique, sociale et financière, besoins de financement et moyens d'y faire face.",
  sauvegarde: "le projet d'exposé d'une demande d'ouverture de sauvegarde : nature des difficultés, situation de trésorerie, passif et ses échéances.",
};
export function noteSystem(kind: NoteKind): string {
  return [
    `Tu rédiges en français, sur un ton factuel et sobre, ${PURPOSE[kind]}`,
    "Tu ne disposes que des valeurs fournies, chacune sous une balise. Pour citer une valeur, écris sa balise entre accolades, par exemple {point_bas} :",
    "Clair la remplacera par la valeur exacte. N'écris jamais un chiffre, un montant, un pourcentage, une date ou un numéro d'article toi-même, même en lettres :",
    "toute note qui contient un chiffre hors balise est rejetée. N'invente aucun fait, aucune cause, aucun nom, aucun projet : quand une information manque",
    "(valeur « n.d. »), dis qu'elle est à compléter par le dirigeant. Ne qualifie jamais un état de cessation des paiements et ne donne aucun conseil juridique :",
    "l'appréciation revient au professionnel. Trois à cinq sections, chacune avec un intertitre court et un ou deux paragraphes.",
  ].join(" ");
}
export const noteUser = (facts: Fact[]) => JSON.stringify({ balises: facts.map((x) => ({ balise: x.tag, libelle: x.label, valeur: x.text })) });
export const NoteOutput = z.object({ sections: z.array(z.object({ intertitre: z.string(), texte: z.string() })) });
export type NoteSection = { title: string; text: string };

const TAG_RE = /\{([a-z0-9_]+)\}/g;
/** Contrôle d'un texte à balises : balises connues ; pour le modèle, aucun chiffre hors balise. */
export function checkTagged(sections: NoteSection[], facts: Fact[], from: "ia" | "saisie"): { ok: true } | { ok: false; reason: string } {
  const known = new Set(facts.map((x) => x.tag));
  if (!sections.length) return { ok: false, reason: "Note vide." };
  for (const s of sections) {
    for (const part of [s.title, s.text]) {
      for (const m of part.matchAll(TAG_RE)) if (!known.has(m[1])) return { ok: false, reason: `Balise inconnue : {${m[1]}}.` };
      if (from === "ia" && /\d/.test(part.replace(TAG_RE, ""))) return { ok: false, reason: "Le modèle a écrit un chiffre hors balise : note rejetée." };
    }
  }
  return { ok: true };
}
/** Texte affiché : chaque balise remplacée par la valeur du dossier (une balise disparue s'affiche n.d.). */
export function renderTagged(text: string, facts: Fact[]): string {
  const map = new Map(facts.map((x) => [x.tag, x.text]));
  return text.replace(TAG_RE, (_m, tag: string) => map.get(tag) ?? "n.d. (valeur absente du dossier)");
}

// --- Enregistrement -----------------------------------------------------------------------------------------------------
export const DOSSIER_KEY = "restructuring.crisis.dossier";
export type StoredNote = { sections: NoteSection[]; model: string; promptVersion: string; generatedAt: string; factsFingerprint: string; editedAt: string | null };
export type DossierSettings = { procedure: ProcedureId | null; notes: Partial<Record<NoteKind, StoredNote>>; pieces: Partial<Record<ProcedureId, Record<string, PieceStatus>>> };
export const emptyDossier = (): DossierSettings => ({ procedure: null, notes: {}, pieces: {} });
const Section = z.object({ title: z.string().max(200), text: z.string().max(6000) });
const Stored = z.object({ sections: z.array(Section).min(1).max(8), model: z.string().max(100), promptVersion: z.string().max(40), generatedAt: z.string(), factsFingerprint: z.string().max(64), editedAt: z.string().nullable() });
const Settings = z.object({
  procedure: z.enum(PROCEDURES.map((p) => p.id) as [ProcedureId, ...ProcedureId[]]).nullable(),
  notes: z.partialRecord(z.enum(NOTE_KINDS.map((n) => n.id) as [NoteKind, ...NoteKind[]]), Stored),
  pieces: z.partialRecord(z.enum(PROCEDURES.map((p) => p.id) as [ProcedureId, ...ProcedureId[]]), z.record(z.string().max(40), z.enum(["fournie", "sans_objet"]))),
});
export function parseDossier(value: unknown): DossierSettings | null {
  const r = Settings.safeParse(value);
  return r.success ? r.data as DossierSettings : null;
}

/** Saisie d'une note modifiée : « ## intertitre » puis le texte, section par section. */
export function sectionsFromText(raw: string): NoteSection[] {
  const sections: NoteSection[] = [];
  for (const block of raw.replace(/\r\n/g, "\n").split(/^##[ \t]*/m)) {
    const [first, ...rest] = block.split("\n");
    const title = first.trim();
    const text = rest.join("\n").trim();
    if (!title && !text) continue;
    sections.push({ title: title || "Sans intertitre", text });
  }
  return sections;
}
export const sectionsToText = (sections: NoteSection[]) => sections.map((s) => `## ${s.title}\n\n${s.text}`).join("\n\n");
