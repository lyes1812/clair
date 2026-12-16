import { z } from "zod";
import { isIsoDate, isMonth, monthRange } from "@/lib/connectors/months";
import { RH_PAYSLIP_FIELDS, RH_PAYSLIP_CODES, type RhPayslipExtraction, type RhPayslipObservation } from "./rh-payslip-parser";
import type { PrintedCounters, SeniorityDurationObservation } from "./rh-payslip-supplements";

export type { RhPayslipField } from "./rh-payslip-parser";
export type RhPayslipValue = RhPayslipObservation;
export type RhPayslipRecord = RhPayslipExtraction & { month: string; collaboratorId: string; contractId: string; payslipId: string; pdfHash: string | null; counters?: PrintedCounters; seniorityDuration?: SeniorityDurationObservation };
export type RhPayslipEvidence = Pick<RhPayslipRecord, "month" | "collaboratorId" | "contractId" | "payslipId" | "pdfHash"> & { quarantined: boolean };
export type RhPayslipScan = {
  version: 1; id: string; payrollSyncId: string; companyId: string; from: string; to: string;
  status: "running" | "complete" | "partial" | "failed"; startedAt: string; finishedAt: string | null;
  closedMonths: string[]; unavailableMonths: string[]; totalCollaborators: number; completedCollaborators: number;
  checkedPayslips: number; records: RhPayslipRecord[]; issues: { code: string; count: number }[];
};
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const count = z.number().int().safe().nonnegative();
const month = z.string().refine(isMonth);
const observation = z.object({ status: z.enum(["value", "missing", "review"]), value: z.union([z.number().int().safe(), z.string()]).nullable(), code: z.enum(RH_PAYSLIP_CODES), page: count.min(1).max(20).nullable(), line: count.min(1).max(20_000).nullable(), dayBasis: z.enum(["jours-ouvres", "jours-ouvrables", "jours-non-precises"]).optional() }).strict();
const provenance = { status: z.enum(["value", "missing", "review"]), code: z.enum(RH_PAYSLIP_CODES), page: count.min(1).max(20).nullable(), line: count.min(1).max(20_000).nullable() } as const;
const counterObservation = z.object({ ...provenance, value4: z.number().int().safe().nullable(), unit: z.enum(["days", "hours", "unknown"]), dayBasis: z.enum(["jours-ouvres", "jours-ouvrables", "jours-non-precises"]).optional() }).strict();
const durationObservation = z.object({ ...provenance, years: count.max(80).nullable(), months: count.max(11).nullable(), days: count.max(31).nullable() }).strict();
const qualified = (value: { status: string; code: string }) => value.status === "value" ? value.code === "explicit-value" : value.status === "missing" ? value.code === "not-present" : !["explicit-value", "not-present"].includes(value.code);
const fieldShape = Object.fromEntries(RH_PAYSLIP_FIELDS.map(field => [field, observation])) as Record<typeof RH_PAYSLIP_FIELDS[number], typeof observation>;
const record = z.object({ month, collaboratorId: id, contractId: id, payslipId: id, pdfHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(), parserVersion: z.string().regex(/^[a-z0-9-]{1,80}$/), fields: z.object(fieldShape).strict(), counters: z.object({ cpN: counterObservation, cpN1: counterObservation, rtt: counterObservation }).strict().optional(), seniorityDuration: durationObservation.optional() }).strict().superRefine((row, ctx) => {
  for (const field of RH_PAYSLIP_FIELDS) {
    const v = row.fields[field];
    const balance = ["cpNBalanceDays4", "cpN1BalanceDays4", "rttBalanceDays4"].includes(field);
    if (v.status === "value" && v.code !== "explicit-value" || v.status === "missing" && v.code !== "not-present" || v.status === "review" && ["explicit-value", "not-present"].includes(v.code)) ctx.addIssue({ code: "custom", message: "Qualification du champ incohérente." });
    if (v.status === "value" ? row.pdfHash === null || v.page === null || v.line === null || v.value === null
      || (field === "seniorityDate" ? typeof v.value !== "string" || !isIsoDate(v.value) || v.value > `${row.month}-31` : typeof v.value !== "number" || v.value < 0 && !["cpNBalanceDays4", "cpN1BalanceDays4", "rttBalanceDays4"].includes(field))
      : v.value !== null) ctx.addIssue({ code: "custom", message: "Observation de bulletin incohérente." });
    if (v.status === "value" && balance && v.dayBasis === undefined || !balance && v.dayBasis !== undefined) ctx.addIssue({ code: "custom", message: "Convention de compteur absente ou incohérente." });
  }
  for (const value of Object.values(row.counters ?? {})) {
    if (!qualified(value) || (value.status === "value" ? row.pdfHash === null || value.page === null || value.line === null || value.value4 === null || value.unit === "days" && value.dayBasis === undefined : value.value4 !== null)
      || value.unit !== "days" && value.dayBasis !== undefined) ctx.addIssue({ code: "custom", message: "Compteur imprimé incohérent." });
  }
  const duration = row.seniorityDuration;
  if (duration && (!qualified(duration) || (duration.status === "value" ? row.pdfHash === null || duration.page === null || duration.line === null || [duration.years, duration.months, duration.days].every(value => value === null) : [duration.years, duration.months, duration.days].some(value => value !== null)))) ctx.addIssue({ code: "custom", message: "Durée d’ancienneté imprimée incohérente." });
});
const shape = z.object({ version: z.literal(1), id: z.string().uuid(), payrollSyncId: z.string().uuid(), companyId: id, from: month, to: month,
  status: z.enum(["running", "complete", "partial", "failed"]), startedAt: z.string().datetime(), finishedAt: z.string().datetime().nullable(),
  closedMonths: z.array(month).max(24), unavailableMonths: z.array(month).max(24), totalCollaborators: count.max(1000), completedCollaborators: count.max(1000), checkedPayslips: count.max(24_000), records: z.array(record).max(24_000),
  issues: z.array(z.object({ code: z.string().regex(/^[a-z][a-z0-9-]{0,79}$/), count: count.max(24_000) }).strict()).max(100),
}).strict().superRefine((scan, ctx) => {
  const keys = scan.records.map(r => `${r.collaboratorId}:${r.contractId}:${r.month}:${r.payslipId}`);
  if (scan.from > scan.to || monthRange(scan.from, scan.to).length > 24 || scan.completedCollaborators > scan.totalCollaborators
    || scan.status !== "running" && scan.finishedAt === null || scan.status === "running" && scan.finishedAt !== null
    || ["complete", "partial"].includes(scan.status) && scan.completedCollaborators !== scan.totalCollaborators
    || new Set(scan.closedMonths).size !== scan.closedMonths.length || new Set(scan.unavailableMonths).size !== scan.unavailableMonths.length
    || [...scan.closedMonths, ...scan.unavailableMonths].some(m => m < scan.from || m > scan.to)
    || scan.unavailableMonths.some(m => scan.closedMonths.includes(m)) || scan.records.some(r => !scan.closedMonths.includes(r.month))
    || new Set(keys).size !== keys.length || scan.checkedPayslips > scan.records.length
    || scan.status === "complete" && (scan.issues.length > 0 || scan.unavailableMonths.length > 0 || scan.records.some(r => RH_PAYSLIP_FIELDS.some(f => r.fields[f].status === "review") || Object.values(r.counters ?? {}).some(value => value.status === "review") || r.seniorityDuration?.status === "review"))) ctx.addIssue({ code: "custom", message: "Périmètre de lecture incohérent." });
});
export function parseRhPayslipScan(value: unknown): RhPayslipScan | null {
  const parsed = shape.safeParse(value);
  return parsed.success ? parsed.data as RhPayslipScan : null;
}
const evidenceShape = z.object({ version: z.literal(1), companyId: id, entries: z.array(z.object({ month, collaboratorId: id, contractId: id, payslipId: id, pdfHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(), quarantined: z.boolean() }).strict()).max(24_000) }).strict().refine(value => new Set(value.entries.map(r => `${r.collaboratorId}:${r.contractId}:${r.month}:${r.payslipId}`)).size === value.entries.length);
export function parseRhPayslipEvidence(value: unknown): { version: 1; companyId: string; entries: RhPayslipEvidence[] } | null {
  const parsed = evidenceShape.safeParse(value); return parsed.success ? parsed.data : null;
}
