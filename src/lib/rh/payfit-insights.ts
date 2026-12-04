import { and, eq, inArray } from "drizzle-orm";
import { sourceRecord } from "@/db/schema";
import { withWorkspace } from "@/db/workspace-scope";
import { activeSync } from "@/lib/connectors/sync";
import { isIsoDate } from "@/lib/dates";
import type { PersonDraft } from "./referential/types";
import { z } from "zod";

// Lecture serveur des seuls champs complémentaires explicitement normalisés par
// le connecteur. La lecture active doit être celle du référentiel utilisé : aucun
// rapprochement entre sociétés, sources ou photographies de paie différentes.
export const PAYFIT_INSIGHT_FIELDS = ["birthDate", "gender", "probationEndDate", "motifRuptureDeContratDsn", "statutConventionnelDsn", "idcc"] as const;
export type PayfitInsightField = typeof PAYFIT_INSIGHT_FIELDS[number];
export type PayfitInsightCollaborator = {
  id: string;
  birthDate: string | null;
  gender: "male" | "female" | "other" | null;
  fieldsRead: { birthDate: boolean; gender: boolean };
  insightIssues: PayfitInsightField[];
};
export type PayfitInsightContract = {
  contractId: string;
  collaboratorId: string | null;
  probationEndDate: string | null;
  motifRuptureDeContratDsn: string | null;
  statutConventionnelDsn: string | null;
  idcc: string | null;
  fieldsRead: { probationEndDate: boolean; motifRuptureDeContratDsn: boolean; statutConventionnelDsn: boolean; idcc: boolean };
  insightIssues: PayfitInsightField[];
};
export type PayfitInsightSnapshot = {
  kind: "value";
  syncId: string;
  readAt: string;
  companyId: string | null;
  collaborators: PayfitInsightCollaborator[];
  contracts: PayfitInsightContract[];
};
export type PayfitInsights = PayfitInsightSnapshot | { kind: "nd"; reason: string };
export type PayfitInsightRecord = { collection: string; key: string; data: Record<string, unknown> };

const id = (value: unknown): string | null => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : null;
const has = (record: Record<string, unknown>, field: PayfitInsightField) => Object.hasOwn(record, field);
const date = (value: unknown) => typeof value === "string" && isIsoDate(value) ? value : null;
const issuesOf = (record: Record<string, unknown>): PayfitInsightField[] => Array.isArray(record.insightIssues)
  ? PAYFIT_INSIGHT_FIELDS.filter(field => (record.insightIssues as unknown[]).includes(field)) : [];

const safeId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const issueList = z.array(z.enum(PAYFIT_INSIGHT_FIELDS)).max(PAYFIT_INSIGHT_FIELDS.length).refine(values => new Set(values).size === values.length);
const collaboratorSchema = z.object({ id: safeId, birthDate: z.string().refine(isIsoDate).nullable(), gender: z.enum(["male", "female", "other"]).nullable(), fieldsRead: z.object({ birthDate: z.boolean(), gender: z.boolean() }).strict(), insightIssues: issueList }).strict().superRefine((row, ctx) => {
  if (row.insightIssues.some(field => field !== "birthDate" && field !== "gender") || (["birthDate", "gender"] as const).some(field => row[field] !== null && (!row.fieldsRead[field] || row.insightIssues.includes(field)))) ctx.addIssue({ code: "custom", message: "Métadonnées de lecture incohérentes." });
});
const contractSchema = z.object({ contractId: safeId, collaboratorId: safeId.nullable(), probationEndDate: z.string().refine(isIsoDate).nullable(), motifRuptureDeContratDsn: z.string().regex(/^\d{3}$/).nullable(), statutConventionnelDsn: z.string().regex(/^(?:0[1-9]|10)$/).nullable(), idcc: z.string().regex(/^\d{4}$/).nullable(), fieldsRead: z.object({ probationEndDate: z.boolean(), motifRuptureDeContratDsn: z.boolean(), statutConventionnelDsn: z.boolean(), idcc: z.boolean() }).strict(), insightIssues: issueList }).strict().superRefine((row, ctx) => {
  if (row.insightIssues.some(field => field === "birthDate" || field === "gender") || (["probationEndDate", "motifRuptureDeContratDsn", "statutConventionnelDsn", "idcc"] as const).some(field => row[field] !== null && (!row.fieldsRead[field] || row.insightIssues.includes(field)))) ctx.addIssue({ code: "custom", message: "Métadonnées de lecture incohérentes." });
});
const snapshotSchema = z.object({ kind: z.literal("value"), syncId: z.string().uuid(), readAt: z.string().datetime({ offset: true }), companyId: safeId.nullable(), collaborators: z.array(collaboratorSchema).max(10_000), contracts: z.array(contractSchema).max(10_000) }).strict().superRefine((snapshot, ctx) => {
  if (new Set(snapshot.collaborators.map(row => row.id)).size !== snapshot.collaborators.length || new Set(snapshot.contracts.map(row => row.contractId)).size !== snapshot.contracts.length) ctx.addIssue({ code: "custom", message: "Identifiants source ambigus." });
});
export function parsePayfitInsightSnapshot(value: unknown): PayfitInsightSnapshot | null { const result = snapshotSchema.safeParse(value); return result.success ? result.data : null; }

export function buildPayfitInsights(input: { syncId: string; readAt: string; companyId: string | null; records: PayfitInsightRecord[] }): PayfitInsights {
  const collaborators: PayfitInsightCollaborator[] = [], contracts: PayfitInsightContract[] = [];
  const peopleIds = new Set<string>(), contractIds = new Set<string>();
  for (const record of input.records) {
    const raw = record.data;
    if (record.collection === "collaborators") {
      const personId = id(raw.id);
      if (!personId || peopleIds.has(personId)) return { kind: "nd", reason: "Identifiants collaborateurs absents ou ambigus dans la lecture PayFit ; aucune attribution supposée." };
      peopleIds.add(personId);
      const issues = new Set(issuesOf(raw));
      const birthDate = date(raw.birthDate);
      const gender = raw.gender === "female" || raw.gender === "male" || raw.gender === "other" ? raw.gender : null;
      if (raw.birthDate !== undefined && raw.birthDate !== null && birthDate === null) issues.add("birthDate");
      if (raw.gender !== undefined && raw.gender !== null && gender === null) issues.add("gender");
      collaborators.push({ id: personId, birthDate: issues.has("birthDate") ? null : birthDate, gender: issues.has("gender") ? null : gender,
        fieldsRead: { birthDate: has(raw, "birthDate"), gender: has(raw, "gender") }, insightIssues: [...issues] });
    }
    if (record.collection === "contracts") {
      const contractId = id(raw.contractId);
      if (!contractId || contractIds.has(contractId)) return { kind: "nd", reason: "Identifiants contrats absents ou ambigus dans la lecture PayFit ; aucune attribution supposée." };
      contractIds.add(contractId);
      const issues = new Set(issuesOf(raw));
      const probationEndDate = date(raw.probationEndDate);
      const motif = typeof raw.motifRuptureDeContratDsn === "string" && /^\d{3}$/.test(raw.motifRuptureDeContratDsn) ? raw.motifRuptureDeContratDsn : null;
      const status = typeof raw.statutConventionnelDsn === "string" && /^(?:0[1-9]|10)$/.test(raw.statutConventionnelDsn) ? raw.statutConventionnelDsn : null;
      // L'API décrit une chaîne : seuls les IDCC documentaires de quatre chiffres
      // sont montrés ici. Une autre valeur n'est jamais affichée comme texte libre.
      const idcc = typeof raw.idcc === "string" && /^\d{4}$/.test(raw.idcc) ? raw.idcc : null;
      for (const [field, value] of [["probationEndDate", probationEndDate], ["motifRuptureDeContratDsn", motif], ["statutConventionnelDsn", status], ["idcc", idcc]] as const) {
        if (raw[field] !== undefined && raw[field] !== null && value === null) issues.add(field);
      }
      contracts.push({ contractId, collaboratorId: id(raw.collaboratorId),
        probationEndDate: issues.has("probationEndDate") ? null : probationEndDate,
        motifRuptureDeContratDsn: issues.has("motifRuptureDeContratDsn") ? null : motif,
        statutConventionnelDsn: issues.has("statutConventionnelDsn") ? null : status,
        idcc: issues.has("idcc") ? null : idcc,
        fieldsRead: { probationEndDate: has(raw, "probationEndDate"), motifRuptureDeContratDsn: has(raw, "motifRuptureDeContratDsn"), statutConventionnelDsn: has(raw, "statutConventionnelDsn"), idcc: has(raw, "idcc") }, insightIssues: [...issues] });
    }
  }
  return { kind: "value", syncId: input.syncId, readAt: input.readAt, companyId: input.companyId, collaborators, contracts };
}

export async function loadPayfitInsights(workspaceId: string, expectedSyncId: string): Promise<PayfitInsights> {
  const current = await activeSync(workspaceId, "payfit");
  if (!current || current.id !== expectedSyncId) return { kind: "nd", reason: "La lecture PayFit active diffère du référentiel affiché ; recharge les données avant de rapprocher les champs complémentaires." };
  const summary = current.summary as { company?: { id?: unknown } };
  const companyId = id(summary.company?.id);
  const stored = await (await import("./payfit-insights-store")).loadStoredPayfitInsights(workspaceId);
  const auxiliary = stored.snapshot;
  if (auxiliary && auxiliary.syncId === expectedSyncId && auxiliary.companyId !== null && auxiliary.companyId === companyId) {
    const latest = await activeSync(workspaceId, "payfit");
    if (latest?.id !== expectedSyncId) return { kind: "nd", reason: "La lecture PayFit a changé pendant le chargement ; aucune donnée de deux lectures n’est mélangée." };
    return auxiliary;
  }
  const records = await withWorkspace(workspaceId, tx => tx.select({ collection: sourceRecord.collection, key: sourceRecord.recordKey, data: sourceRecord.data })
    .from(sourceRecord).where(and(eq(sourceRecord.syncId, current.id), inArray(sourceRecord.collection, ["collaborators", "contracts"]))).orderBy(sourceRecord.collection, sourceRecord.recordKey));
  const latest = await activeSync(workspaceId, "payfit");
  if (latest?.id !== expectedSyncId) return { kind: "nd", reason: "La lecture PayFit a changé pendant le chargement ; aucune donnée de deux lectures n’est mélangée." };
  return buildPayfitInsights({ syncId: current.id, readAt: current.startedAt.toISOString(), companyId, records });
}

export function payfitInsightBirthDates(snapshot: PayfitInsights, persons: readonly Pick<PersonDraft, "personKey" | "externalId">[]): Map<string, string> {
  if (snapshot.kind !== "value") return new Map();
  const byId = new Map(snapshot.collaborators.map(person => [person.id, person]));
  const eligible = persons.filter(person => person.personKey === `payfit:${person.externalId}`);
  const duplicateIds = new Set<string>();
  const seen = new Set<string>();
  for (const person of eligible) { if (seen.has(person.externalId)) duplicateIds.add(person.externalId); seen.add(person.externalId); }
  return new Map(eligible.flatMap(person => {
    const source = byId.get(person.externalId);
    return person.personKey === `payfit:${person.externalId}` && !duplicateIds.has(person.externalId) && source?.fieldsRead.birthDate && source.birthDate
      ? [[person.personKey, source.birthDate] as [string, string]] : [];
  }));
}
