import { z } from "zod";
import { currentCompanyId, withCompanyScope } from "@/db/workspace-scope";
import { activeSync, configuredPayfitClient, getConnection } from "@/lib/connectors/sync";
import { normalizeCollaborator, normalizeContract, PAYFIT_SCOPES } from "@/lib/connectors/payfit/client";
import { CompanyDocumentError, loadCompanyDocument, saveCompanyDocument } from "@/lib/reporting/company-document-store";
import { buildPayfitInsights, parsePayfitInsightSnapshot, type PayfitInsightSnapshot } from "./payfit-insights";

export const PAYFIT_INSIGHTS_KEY = "rh.payfit.insights.v1" as const;
export type PayfitInsightsDocument = { version: 1; revision: number; snapshot: PayfitInsightSnapshot | null };
export class PayfitInsightsError extends Error {}
const safeId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const uuid = z.string().uuid();
const documentShape = z.object({ version: z.literal(1), revision: z.number().int().safe().nonnegative().max(Number.MAX_SAFE_INTEGER - 1), snapshot: z.unknown() }).strict();
export const emptyPayfitInsights = (): PayfitInsightsDocument => ({ version: 1, revision: 0, snapshot: null });
export function parsePayfitInsightsDocument(value: unknown): PayfitInsightsDocument | null {
  const parsed = documentShape.safeParse(value);
  if (!parsed.success) return null;
  if (parsed.data.snapshot === null) return { version: 1, revision: parsed.data.revision, snapshot: null };
  const snapshot = parsePayfitInsightSnapshot(parsed.data.snapshot);
  if (!snapshot || !uuid.safeParse(snapshot.syncId).success || !safeId(snapshot.companyId) || snapshot.collaborators.length > 10_000 || snapshot.contracts.length > 10_000) return null;
  return { version: 1, revision: parsed.data.revision, snapshot };
}
export function loadStoredPayfitInsights(workspaceId: string): Promise<PayfitInsightsDocument> {
  return loadCompanyDocument(workspaceId, PAYFIT_INSIGHTS_KEY, parsePayfitInsightsDocument, emptyPayfitInsights);
}

const companyOf = (source: Awaited<ReturnType<typeof activeSync>>) => {
  const value = (source?.summary as { company?: { id?: unknown } } | undefined)?.company?.id;
  return safeId(value) ? value : null;
};
const versionOf = (connection: Awaited<ReturnType<typeof getConnection>>) => connection?.updatedAt.toISOString() ?? "";

/** Complète la photographie RH seulement. Aucun journal, source_sync, scan RC ou scénario n’est remplacé. */
export async function refreshStoredPayfitInsights(workspaceId: string, actorUserId: string, expectedRevision: number): Promise<PayfitInsightsDocument> {
  const companyId = await currentCompanyId(workspaceId);
  return withCompanyScope(workspaceId, companyId, async () => {
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= Number.MAX_SAFE_INTEGER - 1) throw new PayfitInsightsError("Révision invalide. Recharge la page avant de réessayer.");
    const [document, source, connection] = await Promise.all([loadStoredPayfitInsights(workspaceId), activeSync(workspaceId, "payfit"), getConnection(workspaceId, "payfit")]);
    if (document.revision !== expectedRevision) throw new PayfitInsightsError("Ces données RH ont changé dans un autre onglet. Recharge la page avant de réessayer.");
    const sourceCompany = companyOf(source);
    if (!source || !sourceCompany || !connection?.externalCompanyId) throw new PayfitInsightsError("Applique d’abord une lecture PayFit de cette société pour y rattacher les données RH.");
    const credentialVersion = versionOf(connection);
    const configured = await configuredPayfitClient(workspaceId);
    const identity = await configured.client.introspect();
    if (identity.companyId !== configured.companyId || identity.companyId !== sourceCompany || identity.companyId !== connection.externalCompanyId) throw new PayfitInsightsError("La société PayFit ne correspond pas à la lecture active. Vérifie sa connexion.");
    if (!identity.scopes.includes(PAYFIT_SCOPES.collaborators) || !identity.scopes.includes(PAYFIT_SCOPES.contracts)) throw new PayfitInsightsError("Les droits PayFit collaborators:read et contracts:read sont nécessaires pour compléter les données RH.");
    const readAt = new Date().toISOString();
    const collaborators = await configured.client.paginate(identity.companyId, "collaborators", "collaborators", row => {
      if (!safeId(row.id)) throw new PayfitInsightsError("Identifiant de collaborateur non conforme dans la réponse PayFit.");
      return row.id;
    });
    const contracts = await configured.client.paginate(identity.companyId, "contracts-fr", "contracts", row => {
      if (!safeId(row.contractId)) throw new PayfitInsightsError("Identifiant de contrat non conforme dans la réponse PayFit.");
      return row.contractId;
    }, { includeInProgressContracts: "true" });
    const snapshot = buildPayfitInsights({ syncId: source.id, companyId: identity.companyId, readAt,
      records: [...collaborators.map(normalizeCollaborator), ...contracts.map(row => normalizeContract(row, identity.scopes.includes(PAYFIT_SCOPES.contractTime)))] });
    if (snapshot.kind !== "value") throw new PayfitInsightsError("Les réponses RH de PayFit sont ambiguës. Aucune donnée complémentaire remplacée.");
    const next = parsePayfitInsightsDocument({ version: 1, revision: expectedRevision, snapshot });
    if (!next) throw new PayfitInsightsError("La réponse RH de PayFit dépasse le format autorisé. Aucune donnée complémentaire remplacée.");
    const [latestSource, latestConnection] = await Promise.all([activeSync(workspaceId, "payfit"), getConnection(workspaceId, "payfit")]);
    if (latestSource?.id !== source.id || companyOf(latestSource) !== sourceCompany || latestConnection?.externalCompanyId !== identity.companyId || versionOf(latestConnection) !== credentialVersion) throw new PayfitInsightsError("La lecture ou la connexion PayFit a changé pendant le chargement. Relance depuis la société affichée.");
    const revision = await saveCompanyDocument(workspaceId, actorUserId, PAYFIT_INSIGHTS_KEY, expectedRevision, next, parsePayfitInsightsDocument, { operation: "payfit-insights-read", itemCount: snapshot.collaborators.length + snapshot.contracts.length });
    return { ...next, revision };
  });
}

export type PayfitInsightsAvailability = { label: string; available: number; total: number };
export function payfitInsightsAvailability(snapshot: PayfitInsightSnapshot): PayfitInsightsAvailability[] {
  return [
    { label: "Dates de naissance", available: snapshot.collaborators.filter(row => row.fieldsRead.birthDate && row.birthDate !== null && !row.insightIssues.includes("birthDate")).length, total: snapshot.collaborators.length },
    { label: "Genres déclarés", available: snapshot.collaborators.filter(row => row.fieldsRead.gender && row.gender !== null && !row.insightIssues.includes("gender")).length, total: snapshot.collaborators.length },
    ...([ ["probationEndDate", "Dates de fin d’essai"], ["motifRuptureDeContratDsn", "Motifs de sortie DSN"], ["statutConventionnelDsn", "Statuts conventionnels DSN"], ["idcc", "Identifiants de convention collective"] ] as const).map(([field, label]) => ({ label, available: snapshot.contracts.filter(row => row.fieldsRead[field] && row[field] !== null && !row.insightIssues.includes(field)).length, total: snapshot.contracts.length })),
  ];
}

export { CompanyDocumentError };
