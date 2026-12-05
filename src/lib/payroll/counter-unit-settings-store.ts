import { randomUUID } from "node:crypto";
import { currentCompanyId, withCompanyScope } from "@/db/workspace-scope";
import { CompanyDocumentError, loadCompanyDocument, saveCompanyDocument } from "@/lib/reporting/company-document-store";
import { COUNTER_UNITS_KEY, emptyCounterUnits, parseCounterUnits, parseCounterUnitConfirmation, type CounterUnitConfirmation, type CounterUnitsDocument } from "./counter-unit-settings";

export class CounterUnitSettingsError extends Error {}
export { CompanyDocumentError };
const validActor = (value: string) => typeof value === "string" && /^[^\s\u0000-\u001f\u007f]{1,128}$/.test(value);
const validRevision = (value: number) => Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER - 1;
const validId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const idMatches = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
async function loadInCompany(workspaceId: string): Promise<CounterUnitsDocument> {
  return loadCompanyDocument(workspaceId, COUNTER_UNITS_KEY, parseCounterUnits, emptyCounterUnits);
}
/** Capture le périmètre avant les accès au dossier, même si l’onglet change de société. */
export async function loadCounterUnits(workspaceId: string): Promise<CounterUnitsDocument> {
  const companyId = await currentCompanyId(workspaceId);
  return withCompanyScope(workspaceId, companyId, () => loadInCompany(workspaceId));
}
async function currentDocument(workspaceId: string, actor: string, expectedRevision: number): Promise<CounterUnitsDocument> {
  if (!validActor(actor) || !validRevision(expectedRevision)) throw new CounterUnitSettingsError("Auteur ou révision invalide. Recharge la page avant de réessayer.");
  const current = await loadInCompany(workspaceId);
  if (current.revision !== expectedRevision) throw new CounterUnitSettingsError("Ces unités ont changé dans un autre onglet. Recharge la page avant de réessayer.");
  return current;
}
async function save(workspaceId: string, actor: string, expectedRevision: number, next: CounterUnitsDocument, operation: "counter-unit-confirmed" | "counter-unit-disabled"): Promise<CounterUnitsDocument> {
  const revision = await saveCompanyDocument(workspaceId, actor, COUNTER_UNITS_KEY, expectedRevision, next, parseCounterUnits, { operation, itemCount: next.rules.length });
  return { ...next, revision };
}

/** Confirmation documentaire ; aucune observation PDF ni valeur de compteur n’est modifiée. */
export async function confirmCounterUnit(workspaceId: string, actor: string, expectedRevision: number, input: CounterUnitConfirmation, replaceId?: string): Promise<CounterUnitsDocument> {
  const companyId = await currentCompanyId(workspaceId);
  return withCompanyScope(workspaceId, companyId, async () => {
    const parsed = parseCounterUnitConfirmation(input);
    if (!parsed) throw new CounterUnitSettingsError("Choisis un compteur, une unité et une période valide de 120 mois au plus.");
    if (replaceId !== undefined && !validId(replaceId)) throw new CounterUnitSettingsError("La confirmation à remplacer est invalide. Recharge la page.");
    const current = await currentDocument(workspaceId, actor, expectedRevision);
    if (current.rules.length >= 500) throw new CounterUnitSettingsError("La limite de 500 confirmations est atteinte. Aucune règle remplacée.");
    const previous = replaceId === undefined ? undefined : current.rules.find(rule => idMatches(rule.id, replaceId));
    if (replaceId !== undefined && (!previous || !previous.active || previous.counter !== parsed.counter)) throw new CounterUnitSettingsError("La confirmation à remplacer n’est plus active pour ce compteur. Recharge la page.");
    const retained = current.rules.map(rule => previous && idMatches(rule.id, previous.id) ? { ...rule, active: false } : rule);
    if (retained.some(rule => rule.active && rule.counter === parsed.counter && rule.from <= parsed.to && rule.to >= parsed.from)) throw new CounterUnitSettingsError("Une unité est déjà confirmée pour ce compteur sur une partie de cette période. Modifie cette confirmation ou choisis une autre période.");
    const next = parseCounterUnits({ version: 1, revision: expectedRevision, rules: [...retained, { ...parsed, id: randomUUID(), active: true, confirmedAt: new Date().toISOString(), confirmedBy: actor }] });
    if (!next) throw new CounterUnitSettingsError("Confirmation invalide. Aucune unité remplacée.");
    return save(workspaceId, actor, expectedRevision, next, "counter-unit-confirmed");
  });
}

export async function disableCounterUnit(workspaceId: string, actor: string, expectedRevision: number, id: string): Promise<CounterUnitsDocument> {
  const companyId = await currentCompanyId(workspaceId);
  return withCompanyScope(workspaceId, companyId, async () => {
    if (!validId(id)) throw new CounterUnitSettingsError("La confirmation à désactiver est invalide. Recharge la page.");
    const current = await currentDocument(workspaceId, actor, expectedRevision);
    const previous = current.rules.find(rule => idMatches(rule.id, id));
    if (!previous || !previous.active) throw new CounterUnitSettingsError("Cette confirmation n’est plus active. Recharge la page.");
    const next = { ...current, rules: current.rules.map(rule => idMatches(rule.id, previous.id) ? { ...rule, active: false } : rule) };
    return save(workspaceId, actor, expectedRevision, next, "counter-unit-disabled");
  });
}
