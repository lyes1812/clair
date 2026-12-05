import type { CounterObservation } from "./rh-payslip-supplements";
import { counterRuleForMonth, type CounterKey, type CounterUnitRule, type CounterUnitsDocument, type ConfirmedCounterUnit } from "./counter-unit-settings";

export type ResolvedCounter = {
  status: "value" | "missing" | "unconfirmed" | "conflict";
  value4: number | null;
  unit: ConfirmedCounterUnit | null;
  source: "pdf" | "confirmed-setting" | null;
  rule: CounterUnitRule | null;
};

/** Interprétation documentaire seulement : les valeurs et unités PDF restent immuables. */
export function resolveCounterUnit(observation: CounterObservation | null | undefined, rule: CounterUnitRule | null): ResolvedCounter {
  const selected = rule?.active ? rule : null;
  const empty = (status: ResolvedCounter["status"]): ResolvedCounter => ({ status, value4: null, unit: null, source: null, rule: selected });
  if (!observation || observation.status !== "value" || observation.value4 === null || !Number.isSafeInteger(observation.value4)) return empty("missing");
  const printedUnit: ConfirmedCounterUnit | null = observation.unit === "hours" ? "hours"
    : observation.unit === "days" && observation.dayBasis === "jours-ouvres" ? "jours-ouvres"
      : observation.unit === "days" && observation.dayBasis === "jours-ouvrables" ? "jours-ouvrables" : null;
  if (selected && (printedUnit !== null && printedUnit !== selected.unit || observation.unit === "days" && selected.unit === "hours")) return empty("conflict");
  if (printedUnit) return { status: "value", value4: observation.value4, unit: printedUnit, source: "pdf", rule: selected };
  if (!selected) return empty("unconfirmed");
  return { status: "value", value4: observation.value4, unit: selected.unit, source: "confirmed-setting", rule: selected };
}

export function resolveCounterForMonth(counter: CounterKey, month: string, observation: CounterObservation | null | undefined, document: CounterUnitsDocument | null | undefined): ResolvedCounter {
  return resolveCounterUnit(observation, document ? counterRuleForMonth(document, counter, month) : null);
}

export const COUNTER_TOTAL_UNIT_LABELS: Record<ConfirmedCounterUnit, string> = { "jours-ouvres": "Jours ouvrés", "jours-ouvrables": "Jours ouvrables", hours: "Heures" };

/** Aucune identité de l'auteur n'est exposée dans les tableaux et exports. */
export function counterUnitProvenance(rule: CounterUnitRule): string {
  return `${COUNTER_TOTAL_UNIT_LABELS[rule.unit]} confirmés le ${rule.confirmedAt.slice(0, 10)} pour les bulletins ${rule.from} → ${rule.to}`;
}
