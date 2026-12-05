import type { RhPayslipCode, RhPayslipDayBasis } from "./rh-payslip-parser";

type Observation = { status: "value" | "missing" | "review"; code: RhPayslipCode; page: number | null; line: number | null };
/** Nombre imprimé à précision 10^-4 ; son unité n'est jamais présumée. */
export type CounterObservation = Observation & { value4: number | null; unit: "days" | "hours" | "unknown"; dayBasis?: RhPayslipDayBasis };
export type PrintedCounters = { cpN: CounterObservation; cpN1: CounterObservation; rtt: CounterObservation };
/** Les composantes absentes restent nulles ; aucune date de départ n'est reconstituée. */
export type SeniorityDurationObservation = Observation & { years: number | null; months: number | null; days: number | null };
