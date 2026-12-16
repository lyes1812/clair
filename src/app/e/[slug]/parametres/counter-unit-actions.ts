"use server";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/workspace";
import { isMonth, monthRange } from "@/lib/connectors/months";
import { confirmCounterUnit, disableCounterUnit, CounterUnitSettingsError, CompanyDocumentError } from "@/lib/payroll/counter-unit-settings-store";
import type { CounterKey, ConfirmedCounterUnit } from "@/lib/payroll/counter-unit-settings";

export type CounterUnitState = { error?: string; ok?: string } | undefined;
const wrongCompany = "La société de ce formulaire a changé. Recharge les paramètres avant de réessayer.";
const errorText = (error: unknown) => error instanceof CounterUnitSettingsError || error instanceof CompanyDocumentError ? error.message : "Enregistrement des unités indisponible. Aucune confirmation remplacée.";
function refresh(slug: string) {
  revalidatePath(`/e/${slug}/parametres`);
  revalidatePath(`/e/${slug}/studio-rh`, "layout");
}
export async function saveCounterUnit(slug: string, companyId: string, revision: number, counter: CounterKey, replaceId: string | undefined, _previous: CounterUnitState, form: FormData): Promise<CounterUnitState> {
  const { workspace, session } = await requireWorkspace(slug, "admin");
  if (!workspace.company || workspace.company.id !== companyId) return { error: wrongCompany };
  if (form.get("confirmed") !== "on") return { error: "Confirme l’unité et la période de ce compteur avant d’enregistrer." };
  const unit = form.get("unit"), from = form.get("from"), to = form.get("to");
  if (!["cpN", "cpN1", "rtt"].includes(counter) || !["jours-ouvres", "jours-ouvrables", "hours"].includes(String(unit)) || !isMonth(from) || !isMonth(to) || from > to || monthRange(from, to).length > 120) return { error: "Choisis une unité et une période valide de 120 mois au plus." };
  try { await confirmCounterUnit(workspace.id, session.user.id, revision, { counter, unit: unit as ConfirmedCounterUnit, from, to }, replaceId); }
  catch (error) { return { error: errorText(error) }; }
  refresh(slug);
  return { ok: "Unité confirmée pour ce compteur et cette période. Les totaux disponibles sont actualisés dans Croisée." };
}
export async function revokeCounterUnit(slug: string, companyId: string, revision: number, id: string, _previous: CounterUnitState, _form: FormData): Promise<CounterUnitState> {
  const { workspace, session } = await requireWorkspace(slug, "admin");
  if (!workspace.company || workspace.company.id !== companyId) return { error: wrongCompany };
  try { await disableCounterUnit(workspace.id, session.user.id, revision, id); }
  catch (error) { return { error: errorText(error) }; }
  refresh(slug);
  return { ok: "Confirmation retirée. Son historique est conservé ; les unités absentes redeviennent non confirmées." };
}
