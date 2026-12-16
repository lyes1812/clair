import { z } from "zod";
import { isMonth } from "@/lib/connectors/months";

export const COUNTER_UNITS_KEY = "rh.payroll.counterUnits.v1" as const;
export const COUNTER_KEYS = ["cpN", "cpN1", "rtt"] as const;
export const CONFIRMED_COUNTER_UNITS = ["jours-ouvres", "jours-ouvrables", "hours"] as const;
export type CounterKey = typeof COUNTER_KEYS[number];
export type ConfirmedCounterUnit = typeof CONFIRMED_COUNTER_UNITS[number];
export type CounterUnitRule = { id: string; counter: CounterKey; unit: ConfirmedCounterUnit; from: string; to: string; active: boolean; confirmedAt: string; confirmedBy: string };
export type CounterUnitsDocument = { version: 1; revision: number; rules: CounterUnitRule[] };

const monthIndex = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
const period = { from: z.string().refine(isMonth), to: z.string().refine(isMonth) };
const ruleSchema = z.object({ id: z.string().uuid(), counter: z.enum(COUNTER_KEYS), unit: z.enum(CONFIRMED_COUNTER_UNITS), ...period, active: z.boolean(), confirmedAt: z.string().datetime(), confirmedBy: z.string().min(1).max(128).regex(/^[^\s\u0000-\u001f\u007f]+$/) }).strict().refine(rule => rule.from <= rule.to && monthIndex(rule.to) - monthIndex(rule.from) < 120, "Période de 120 mois au plus attendue.");
const documentSchema = z.object({ version: z.literal(1), revision: z.number().int().safe().nonnegative().max(Number.MAX_SAFE_INTEGER - 1), rules: z.array(ruleSchema).max(500) }).strict().superRefine((doc, ctx) => {
  if (new Set(doc.rules.map(rule => rule.id.toLowerCase())).size !== doc.rules.length) ctx.addIssue({ code: "custom", message: "Identifiants de règle dupliqués." });
  for (const counter of COUNTER_KEYS) {
    const active = doc.rules.filter(rule => rule.counter === counter && rule.active).sort((a, b) => a.from.localeCompare(b.from));
    if (active.some((rule, index) => index > 0 && active[index - 1].to >= rule.from)) ctx.addIssue({ code: "custom", message: "Les périodes actives d’un compteur se chevauchent." });
  }
});

/** Pas d’unité par défaut : un document vide ne confirme aucun compteur. */
export const emptyCounterUnits = (): CounterUnitsDocument => ({ version: 1, revision: 0, rules: [] });
export function parseCounterUnits(value: unknown): CounterUnitsDocument | null {
  const parsed = documentSchema.safeParse(value); return parsed.success ? parsed.data : null;
}
/** Une règle illisible, hors période ou ambiguë ne constitue jamais une confirmation. */
export function counterRuleForMonth(document: CounterUnitsDocument, counter: CounterKey, month: string): CounterUnitRule | null {
  if (!isMonth(month) || !COUNTER_KEYS.includes(counter)) return null;
  const parsed = parseCounterUnits(document);
  if (!parsed) return null;
  const matching = parsed.rules.filter(rule => rule.active && rule.counter === counter && rule.from <= month && rule.to >= month);
  return matching.length === 1 ? matching[0] : null;
}

export type CounterUnitConfirmation = Pick<CounterUnitRule, "counter" | "unit" | "from" | "to">;
const confirmationSchema = z.object({ counter: z.enum(COUNTER_KEYS), unit: z.enum(CONFIRMED_COUNTER_UNITS), ...period }).strict().refine(rule => rule.from <= rule.to && monthIndex(rule.to) - monthIndex(rule.from) < 120, "Période de 120 mois au plus attendue.");
export function parseCounterUnitConfirmation(value: unknown): CounterUnitConfirmation | null {
  const parsed = confirmationSchema.safeParse(value); return parsed.success ? parsed.data : null;
}
