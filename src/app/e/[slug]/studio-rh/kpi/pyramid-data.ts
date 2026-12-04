import { isMonth, monthBounds } from "@/lib/connectors/months";
import { hasAtLeast } from "@/lib/roles";
import { companyAddress } from "@/lib/company-routing";
import { loadKpiContext, type KpiContext } from "@/lib/rh/kpi-context";
import { closedMonths } from "@/lib/rh/kpi/period";
import { getDemography } from "@/lib/rh/demography-store";
import { loadPyramidBirthDates } from "@/lib/rh/pyramid-birth-dates";
import { DemographyError, pyramidOf, pyramidUnavailable, type DemographySettings, type PyramidMode, type PyramidModel } from "@/lib/rh/pyramid";

export type PyramidSearch = Record<string, string | string[] | undefined>;
export type PyramidData = { ctx: KpiContext; month: string; months: string[]; mode: PyramidMode; width: 5 | 10; nature: string; establishment: string; model: PyramidModel; demography: DemographySettings | null; editable: boolean; notices: string[]; href: string; exportHref: string; birthSource?: string; birthReadAt?: string | null };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
export async function loadPyramid(slug: string, sp: PyramidSearch): Promise<PyramidData> {
  const ctx = await loadKpiContext(slug, {});
  const data = ctx.collab.data;
  const source = ctx.collab.chosen;
  const notices: string[] = [];
  const mode: PyramidMode = one(sp.type) === "anciennete" ? "tenure" : "age";
  const width = one(sp.tranches) === "10" ? 10 : 5;
  const months = data ? closedMonths(data, ctx.input?.openMonths ?? []).filter(isMonth) : [];
  const month = sp.mois === undefined ? months.at(-1) ?? "" : one(sp.mois).slice(0, 32);
  const nature = one(sp.nature).slice(0, 16);
  const establishment = one(sp.etab).slice(0, 160);
  const editable = hasAtLeast(ctx.collab.workspace.role, "editor");
  let demography: DemographySettings | null = null;
  try { demography = await getDemography(ctx.collab.workspace.id); }
  catch (e) { notices.push(e instanceof DemographyError ? e.message : "Compléments de naissance indisponibles."); }
  const date = isMonth(month) ? monthBounds(month).end : "";
  let reason = !data || !source ? "Aucun référentiel RH disponible pour la société et la source sélectionnées." : !isMonth(month) || !months.includes(month) ? "Mois absent, invalide ou non clos à la date de référence. Choisis un mois couvert." : nature && !ctx.collab.natures.codes.includes(nature) ? "Nature non comptée dans les paramètres de la société." : establishment && !ctx.collab.establishments.some(e => e.id === establishment) ? "Établissement absent du référentiel de cette société." : null;
  if (sp.type !== undefined && !["age", "anciennete"].includes(one(sp.type))) reason ??= "Répartition inconnue. Choisis Âges ou Ancienneté des contrats.";
  if (sp.tranches !== undefined && !["5", "10"].includes(one(sp.tranches))) reason ??= "Tranches d’affichage invalides. Choisis 5 ou 10 ans.";
  if (mode === "age" && !demography) reason ??= "Compléments de naissance indisponibles ou illisibles.";
  const birthData = mode === "age" && data && source && demography ? await loadPyramidBirthDates({ workspaceId: ctx.collab.workspace.id, source, inputs: data.build.inputs, persons: data.persons, settings: demography }) : null;
  if (mode === "age" && birthData?.notice) notices.push(birthData.notice);
  if (mode === "age" && birthData?.conflicts) notices.push("Des dates déclarées diffèrent de PayFit : les corrections documentées de Clair sont conservées.");
  const births = birthData?.dates ?? new Map<string, string>();
  const model = reason || !data ? pyramidUnavailable(mode, date, reason ?? "Référentiel RH indisponible.") : pyramidOf(data, date, { natures: nature ? [nature] : ctx.collab.natures.codes, ...(establishment ? { establishments: [establishment] } : {}) }, mode, births, width);
  const query = new URLSearchParams({ vue: "pyramide", type: mode === "age" ? "age" : "anciennete", mois: month, tranches: String(width) });
  if (nature) query.set("nature", nature);
  if (establishment) query.set("etab", establishment);
  const href = companyAddress(`/e/${slug}/studio-rh/kpi?${query}`, ctx.collab.workspace.company?.id);
  const exportHref = companyAddress(`/e/${slug}/studio-rh/kpi/pyramid-export?${query}`, ctx.collab.workspace.company?.id);
  return { ctx, month, months, mode, width, nature, establishment, model, demography, editable, notices, href, exportHref, birthSource: birthData?.sourceLabel, birthReadAt: birthData?.readAt };
}
