import { z } from "zod";
import { isIsoDate } from "@/lib/dates";
import { isMonth, monthRange } from "@/lib/connectors/months";
import { computeEqualityIndex, parseCalculationInput, type EqualityCalculationInput } from "./equality-calculation";

export const EQUALITY_KEY = "rh.equality.v1" as const;
export const EQUALITY_SOURCES = [
  { label: "Égapro · aide officielle", url: "https://egapro.travail.gouv.fr/aide-index" },
  { label: "Service Public · Index égalité professionnelle", url: "https://entreprendre.service-public.gouv.fr/vosdroits/F35103" },
] as const;
export const INDICATOR_IDS = ["pay", "raises", "promotions", "maternity", "top-ten"] as const;
export type IndicatorId = typeof INDICATOR_IDS[number];
export type EqualityRegime = "undetermined" | "50-250" | "over-250" | "not-subject";
export const REGIME_LABELS: Record<EqualityRegime, string> = { undetermined: "À déterminer", "50-250": "50 à 250 salariés", "over-250": "Plus de 250 salariés", "not-subject": "Non assujetti déclaré" };
export const INDICATOR_LABELS: Record<IndicatorId, string> = { pay: "Écart de rémunération", raises: "Écart de taux d’augmentations", promotions: "Écart de taux de promotions", maternity: "Augmentations au retour de congé maternité", "top-ten": "Sexe sous-représenté parmi les dix plus hautes rémunérations" };
const payPoints = [40, 39, 38, 37, 36, 35, 34, 33, 31, 29, 27, 25, 23, 21, 19, 17, 14, 11, 8, 5, 2, 0];
export function indicatorDefinitions(regime: EqualityRegime): { id: IndicatorId; label: string; maximum: number; points: number[] }[] {
  if (regime !== "50-250" && regime !== "over-250") return [];
  const rows = [
    { id: "pay" as const, maximum: 40, points: payPoints },
    { id: "raises" as const, maximum: regime === "50-250" ? 35 : 20, points: regime === "50-250" ? [35, 25, 15, 0] : [20, 10, 5, 0] },
    ...(regime === "over-250" ? [{ id: "promotions" as const, maximum: 15, points: [15, 10, 5, 0] }] : []),
    { id: "maternity" as const, maximum: 15, points: [15, 0] },
    { id: "top-ten" as const, maximum: 10, points: [10, 5, 0] },
  ];
  return rows.map(row => ({ ...row, label: INDICATOR_LABELS[row.id] }));
}
const date = z.string().refine(isIsoDate);
const indicatorSchema = z.object({ status: z.enum(["missing", "entered", "not-calculable"]), points: z.number().int().min(0).max(40).nullable(), value: z.string().max(200), source: z.string().max(500), sourceDate: date.nullable(), reason: z.string().max(1500) }).strict();
const indicatorsSchema = z.object({ pay: indicatorSchema, raises: indicatorSchema, promotions: indicatorSchema, maternity: indicatorSchema, "top-ten": indicatorSchema }).strict();
const calculationSchema = z.custom<EqualityCalculationInput>(value => parseCalculationInput(value) !== null);
const campaignSchema = z.object({ id: z.string().uuid(), from: z.string().refine(isMonth), to: z.string().refine(isMonth), regime: z.enum(["undetermined", "50-250", "over-250", "not-subject"]), applicabilityReason: z.string().max(1500), status: z.enum(["preparing", "ready", "declared"]), score: z.number().int().min(0).max(100).nullable(), scoreSource: z.string().max(500), declarationDate: date.nullable(), indicators: indicatorsSchema, calculation: calculationSchema.nullable().default(null), calculationSource: z.string().max(500).default(""), calculationDate: date.nullable().default(null) }).strict();
const settingsSchema = z.object({ version: z.literal(1), revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), campaigns: z.array(campaignSchema).max(50) }).strict();
export type EqualityIndicator = z.infer<typeof indicatorSchema>;
export type EqualityCampaign = z.infer<typeof campaignSchema>;
export type EqualitySettings = z.infer<typeof settingsSchema>;
export class EqualityError extends Error {}
export const emptyEquality = (): EqualitySettings => ({ version: 1, revision: 0, campaigns: [] });
export const emptyIndicator = (): EqualityIndicator => ({ status: "missing", points: null, value: "", source: "", sourceDate: null, reason: "" });
export function newEqualityCampaign(id: string, from: string, to: string, regime: EqualityRegime): EqualityCampaign {
  return { id, from, to, regime, applicabilityReason: "", status: "preparing", score: null, scoreSource: "", declarationDate: null, calculation: null, calculationSource: "", calculationDate: null, indicators: { pay: emptyIndicator(), raises: emptyIndicator(), promotions: emptyIndicator(), maternity: emptyIndicator(), "top-ten": emptyIndicator() } };
}
export function validateEqualityCampaign(campaign: EqualityCampaign): void {
  // Borner avant monthRange : un dossier ne peut demander une plage arbitraire.
  if (campaign.from > campaign.to || Number(campaign.to.slice(0, 4)) - Number(campaign.from.slice(0, 4)) > 1 || monthRange(campaign.from, campaign.to).length !== 12) throw new EqualityError("La période doit comporter douze mois consécutifs.");
  if (campaign.regime === "not-subject" && !campaign.applicabilityReason.trim()) throw new EqualityError("Renseigne le motif de non-assujettissement.");
  for (const id of INDICATOR_IDS) {
    const indicator = campaign.indicators[id];
    if (indicator.status === "missing" && (indicator.points !== null || indicator.value.trim())) throw new EqualityError("Une donnée à renseigner ne porte ni points ni résultat.");
    if (indicator.status === "not-calculable" && (!indicator.reason.trim() || indicator.points !== null || !indicator.source.trim() || !indicator.sourceDate)) throw new EqualityError("Un indicateur non calculable doit porter un motif documenté, une source datée et aucun point.");
  }
  const definitions = indicatorDefinitions(campaign.regime);
  for (const definition of definitions) {
    const indicator = campaign.indicators[definition.id];
    if (indicator.status === "entered" && (indicator.points === null || !definition.points.includes(indicator.points) || !indicator.source.trim() || !indicator.sourceDate)) throw new EqualityError("Vérifie les points du barème, la source et sa date pour chaque résultat saisi.");
  }
  if (campaign.score !== null && (!definitions.length || !campaign.scoreSource.trim())) throw new EqualityError("La note globale doit être reprise d’un résultat Égapro identifié.");
  const allDocumented = definitions.length > 0 && definitions.every(d => campaign.indicators[d.id].status !== "missing");
  const maximum = definitions.reduce((sum, d) => sum + (campaign.indicators[d.id].status === "entered" ? d.maximum : 0), 0);
  if (campaign.score !== null && allDocumented && maximum < 75) throw new EqualityError("Le maximum calculable documenté est inférieur à 75 points : vérifie les statuts et la note reprise d’Égapro.");
  if (campaign.calculation) {
    if (campaign.calculation.regime !== campaign.regime) throw new EqualityError("Le régime des compléments doit correspondre au régime de la campagne. Réinitialise explicitement les compléments avant de changer de régime.");
    if (campaign.calculation.preparedDataConfirmed && (!campaign.calculationSource.trim() || !campaign.calculationDate)) throw new EqualityError("Identifie et date la source des compléments de calcul avant de confirmer leur préparation.");
  }
  if (campaign.status !== "preparing") {
    if (campaign.regime === "undetermined") throw new EqualityError("Choisis le régime avant de terminer le dossier.");
    if (campaign.calculation) {
      if (computeEqualityIndex(campaign.calculation).status === "blocked") throw new EqualityError("Les compléments de calcul restent incomplets ou à vérifier. Termine le calcul avant de marquer le dossier prêt.");
    } else if (definitions.some(d => campaign.indicators[d.id].status === "missing")) throw new EqualityError("Renseigne tous les indicateurs applicables ou leur motif réglementaire de non-calculabilité.");
  }
  if (campaign.status === "declared" && (!campaign.declarationDate || !campaign.scoreSource.trim())) throw new EqualityError("Une déclaration saisie doit comporter une date et une référence Égapro.");
  if (campaign.status === "declared" && campaign.regime === "not-subject") throw new EqualityError("Un dossier déclaré non assujetti ne peut pas être marqué déclaré sur Égapro.");
}
export function parseEquality(value: unknown): EqualitySettings | null {
  const result = settingsSchema.safeParse(value);
  if (!result.success) return null;
  try {
    const ids = new Set<string>(); const periods = new Set<string>();
    for (const campaign of result.data.campaigns) { validateEqualityCampaign(campaign); const period = `${campaign.from}:${campaign.to}`; if (ids.has(campaign.id) || periods.has(period)) return null; ids.add(campaign.id); periods.add(period); }
    return result.data;
  } catch { return null; }
}
export function equalityCoverage(campaign: EqualityCampaign): { entered: number; total: number; calculableMaximum: number | null; complete: boolean } {
  const defs = indicatorDefinitions(campaign.regime);
  const complete = defs.length > 0 && defs.every(d => campaign.indicators[d.id].status !== "missing");
  return { entered: defs.filter(d => campaign.indicators[d.id].status !== "missing").length, total: defs.length, complete, calculableMaximum: complete ? defs.reduce((sum, d) => sum + (campaign.indicators[d.id].status === "entered" ? d.maximum : 0), 0) : null };
}
