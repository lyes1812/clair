import { and, eq } from "drizzle-orm";
import { sourceRecord, sourceSync } from "@/db/schema";
import { currentCompanyId, withCompanyScope, withWorkspace } from "@/db/workspace-scope";
import { recordEvent } from "@/lib/events";
import { digestOf, knownFileHashes, listSourceFiles, safeFilename, storeSourceFiles, type FileOutcome } from "@/lib/connectors/files";
import { contentHash, type SyncSummary } from "@/lib/connectors/sync";
import type { CollectionOutcome, SourceRecordInput } from "@/lib/connectors/types";
import { parseSalesFile, SALES_MAX_FILES, SalesError, type SalesAnomaly, type SalesProfile } from "./parser";

// Dépôt des factures clients : une lecture (fournisseur « sales ») par dépôt. Plusieurs fichiers peuvent être en vigueur
// s'ils couvrent des périodes distinctes (un export par exercice) ; appliquer un fichier remplace ceux qui chevauchent sa période.
export type SalesUpload = { filename: string; bytes: Uint8Array };
export type SalesSyncSummary = SyncSummary & {
  mode: "additive";
  files: FileOutcome[];
  invoiceCount: number;
  htCents: number;
  firstDate: string | null;
  lastDate: string | null;
  profile: SalesProfile | null;
  anomalies: SalesAnomaly[];
  anomalyCount: number;
  collections: CollectionOutcome[];
  /** Revenus complémentaires (partenariats, frais de transaction…) : s'ajoutent aux factures du back-office sans les
   *  remplacer et n'étendent pas la période couverte. Absent : fichier de factures du back-office. */
  complement?: boolean;
};

export async function importSalesFiles(workspaceId: string, uploads: SalesUpload[], actorUserId: string, options: { complement?: boolean } = {}): Promise<string> {
  const companyId = await currentCompanyId(workspaceId);
  return withCompanyScope(workspaceId, companyId, () => importForCompany(workspaceId, uploads, actorUserId, options.complement === true));
}

async function importForCompany(workspaceId: string, uploads: SalesUpload[], actorUserId: string, complement: boolean): Promise<string> {
  if (uploads.length === 0) throw new SalesError("Aucun fichier.");
  if (uploads.length > SALES_MAX_FILES) throw new SalesError("Un fichier de factures par dépôt.");
  const files: FileOutcome[] = [];
  const records: SourceRecordInput[] = [];
  const warnings: string[] = [];
  let profile: SalesProfile | null = null;
  let anomalies: SalesAnomaly[] = [];
  let anomalyCount = 0;
  let htCents = 0;
  let firstDate: string | null = null;
  let lastDate: string | null = null;
  let stored: { filename: string; sha256: string; sizeBytes: number; encoding: string; bytes: Uint8Array } | null = null;
  const known = await knownFileHashes(workspaceId);
  const [u] = uploads;
  const filename = safeFilename(u.filename, "factures-clients");
  const digest = digestOf(u.bytes);
  const prior = known.get(digest);
  if (prior) files.push({ filename, status: "duplicate", sha256: digest, importedAt: prior.createdAt.toISOString() });
  else {
    try {
      const parsed = await parseSalesFile(u.bytes);
      profile = parsed.profile;
      anomalies = parsed.anomalies;
      anomalyCount = parsed.anomalyCount;
      for (const inv of parsed.invoices) {
        htCents += inv.htCents;
        if (!firstDate || inv.date < firstDate) firstDate = inv.date;
        if (!lastDate || inv.date > lastDate) lastDate = inv.date;
        records.push({ collection: "sales_invoices", key: `${filename}#${String(inv.line).padStart(6, "0")}`, period: inv.date.slice(0, 7), data: { ...inv } });
      }
      if (!Number.isSafeInteger(htCents)) throw new SalesError("Total hors des centimes entiers sûrs.");
      for (const w of parsed.warnings) warnings.push(`${filename} : ${w}`);
      files.push({ filename, status: "read", sha256: digest, sizeBytes: u.bytes.length, encoding: parsed.encoding, detail: `${parsed.invoices.length} facture(s) du ${firstDate!.split("-").reverse().join("/")} au ${lastDate!.split("-").reverse().join("/")}` });
      stored = { filename, sha256: digest, sizeBytes: u.bytes.length, encoding: parsed.encoding, bytes: u.bytes };
    } catch (e) {
      records.length = 0;
      files.push({ filename, status: "rejected", reason: e instanceof SalesError ? e.message : "Fichier illisible." });
    }
  }

  const status = stored ? "preview" : files[0].status === "rejected" ? "failed" : "unchanged";
  const { hash, hashes } = contentHash(records);
  const months = [...new Set(records.map((r) => r.period!))].sort();
  // Plusieurs fichiers peuvent être en vigueur ensemble (un par exercice, par exemple 2025 et 2026) : un nouveau fichier ne
  // remplace que les fichiers appliqués dont la période (premier au dernier mois facturé) chevauche la sienne.
  const replaces = stored ? (await withWorkspace(workspaceId, (tx) => tx.select({ id: sourceSync.id, summary: sourceSync.summary }).from(sourceSync).where(and(eq(sourceSync.provider, "sales"), eq(sourceSync.status, "applied")))))
    .filter((s) => sameKind(s.summary as SalesSyncSummary, complement) && overlaps(s.summary as SalesSyncSummary, firstDate, lastDate)).map((s) => s.id) : [];
  const summary: SalesSyncSummary = {
    mode: "additive", files, invoiceCount: records.length, htCents, firstDate, lastDate, profile, anomalies, anomalyCount, replaces, months,
    collections: [{ collection: "sales_invoices", status: "read", count: records.length }],
    ...(complement ? { complement: true } : {}),
  };
  const syncId = await withWorkspace(workspaceId, async (tx) => {
    const [row] = await tx.insert(sourceSync).values({
      workspaceId, provider: "sales", status, scope: { files: files.map((f) => f.filename), months },
      contentHash: stored ? hash : null, summary, warnings, requestedBy: actorUserId, finishedAt: new Date(),
      errorCode: status === "failed" ? "invalid_file" : null,
      errorMessage: status === "failed" ? files.map((f) => (f.status === "rejected" ? `${f.filename} : ${f.reason}` : "")).join(" ").trim() : null,
    }).returning({ id: sourceSync.id });
    if (stored) {
      const rows = records.map((r) => ({ workspaceId, syncId: row.id, collection: r.collection, recordKey: r.key, period: r.period, data: r.data, recordHash: hashes.get(`${r.collection}\u0000${r.key}`)! }));
      for (let i = 0; i < rows.length; i += 2000) await tx.insert(sourceRecord).values(rows.slice(i, i + 2000));
      await storeSourceFiles(tx, workspaceId, row.id, "sales", [stored]);
    }
    return row.id;
  });
  await recordEvent(workspaceId, actorUserId, "sales.uploaded", { syncId, files: files.length, read: stored ? 1 : 0 });
  return syncId;
}

/** Un fichier ne remplace que ceux de même nature : factures du back-office entre elles, revenus complémentaires entre eux. */
export const sameKind = (prior: Pick<SalesSyncSummary, "complement">, complement: boolean) => (prior.complement === true) === complement;

/** Vrai si la période du fichier appliqué (mois de sa première à sa dernière facture) chevauche [first, last]. */
export function overlaps(prior: Pick<SalesSyncSummary, "firstDate" | "lastDate">, first: string | null, last: string | null): boolean {
  if (!prior.firstDate || !prior.lastDate || !first || !last) return true;
  return prior.firstDate.slice(0, 7) <= last.slice(0, 7) && first.slice(0, 7) <= prior.lastDate.slice(0, 7);
}

export const listSalesFiles = (workspaceId: string) => listSourceFiles(workspaceId, "sales");
