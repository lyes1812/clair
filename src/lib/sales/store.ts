import { and, eq, inArray } from "drizzle-orm";
import { sourceRecord, sourceSync } from "@/db/schema";
import { withWorkspace } from "@/db/workspace-scope";
import { normalizeLabel } from "@/lib/bank/model";
import type { SalesInvoice } from "./parser";
import type { SalesSyncSummary } from "./import";

/** Un fichier de factures en vigueur (ou en aperçu). */
export type SalesFileInForce = { syncId: string; filename: string; appliedAt: Date | null; summary: SalesSyncSummary; invoiceCount: number };
/** Facture lue, avec le fichier dont elle vient (plusieurs fichiers peuvent être en vigueur, un par période). */
export type SalesLedgerInvoice = SalesInvoice & { source: string };
export type SalesLedger = {
  /** Lecture la plus récemment appliquée (ou l'aperçu demandé). */
  syncId: string;
  /** Nom du fichier, ou des fichiers en vigueur séparés par « + ». */
  filename: string;
  pending: boolean;
  appliedAt: Date | null;
  /** Synthèse : un seul fichier, son compte rendu ; plusieurs, les totaux et les colonnes de tous les fichiers. */
  summary: SalesSyncSummary;
  /** Fichiers en vigueur, du plus ancien au plus récent par période facturée. */
  files: SalesFileInForce[];
  invoices: SalesLedgerInvoice[];
};

const byPeriod = (a: SalesFileInForce, b: SalesFileInForce) => (a.summary.firstDate ?? "").localeCompare(b.summary.firstDate ?? "") || (a.appliedAt?.getTime() ?? 0) - (b.appliedAt?.getTime() ?? 0);

/** Compte rendu commun à plusieurs fichiers : rien n'est recalculé sur les factures, seulement additionné ou réuni. */
export function mergeSummaries(files: SalesFileInForce[]): SalesSyncSummary {
  if (files.length === 1) return files[0].summary;
  const s = files.map((f) => f.summary);
  const dates = (k: "firstDate" | "lastDate") => s.map((x) => x[k]).filter((d): d is string => Boolean(d)).sort();
  // Colonnes de tous les fichiers, une seule fois quand seule la casse ou les accents diffèrent (« Echeance » = « echeance »).
  const seen = new Set<string>();
  const attributes = s.flatMap((x) => x.profile?.attributes ?? []).filter((a) => !seen.has(normalizeLabel(a)) && Boolean(seen.add(normalizeLabel(a))));
  const first = s.find((x) => x.profile)?.profile ?? null;
  return {
    ...s[s.length - 1],
    files: s.flatMap((x) => x.files),
    invoiceCount: s.reduce((t, x) => t + x.invoiceCount, 0),
    htCents: s.reduce((t, x) => t + x.htCents, 0),
    firstDate: dates("firstDate")[0] ?? null,
    lastDate: dates("lastDate").at(-1) ?? null,
    profile: first ? { ...first, attributes, sheet: undefined } : null,
    anomalies: s.flatMap((x) => x.anomalies),
    anomalyCount: s.reduce((t, x) => t + x.anomalyCount, 0),
    months: [...new Set(s.flatMap((x) => x.months ?? []))].sort(),
  };
}

/** Factures clients en vigueur (tous les fichiers appliqués), ou l'aperçu `previewSyncId` pour montrer ce que donnera l'application. */
export async function readSalesInvoices(workspaceId: string, previewSyncId?: string): Promise<SalesLedger | null> {
  return withWorkspace(workspaceId, async (tx) => {
    const where = previewSyncId
      ? and(eq(sourceSync.id, previewSyncId), eq(sourceSync.provider, "sales"), inArray(sourceSync.status, ["preview", "applied"]))
      : and(eq(sourceSync.provider, "sales"), eq(sourceSync.status, "applied"));
    const syncs = await tx.select({ id: sourceSync.id, status: sourceSync.status, summary: sourceSync.summary, decidedAt: sourceSync.decidedAt }).from(sourceSync).where(where);
    if (!syncs.length) return null;
    const rows = await tx.select({ syncId: sourceRecord.syncId, data: sourceRecord.data }).from(sourceRecord)
      .where(and(inArray(sourceRecord.syncId, syncs.map((s) => s.id)), eq(sourceRecord.collection, "sales_invoices")));
    const files: SalesFileInForce[] = syncs.map((s) => {
      const summary = s.summary as SalesSyncSummary;
      return { syncId: s.id, filename: summary.files.find((f) => f.status === "read")?.filename ?? "", appliedAt: s.decidedAt, summary, invoiceCount: 0 };
    }).sort(byPeriod);
    const nameOf = new Map(files.map((f) => [f.syncId, f.filename]));
    const count = new Map<string, number>();
    const invoices = rows.map((r) => {
      count.set(r.syncId, (count.get(r.syncId) ?? 0) + 1);
      return { ...(r.data as SalesInvoice), source: nameOf.get(r.syncId) ?? "" };
    });
    for (const f of files) f.invoiceCount = count.get(f.syncId) ?? 0;
    const order = new Map(files.map((f, i) => [f.filename, i]));
    invoices.sort((a, b) => (order.get(a.source) ?? 0) - (order.get(b.source) ?? 0) || a.line - b.line);
    const latest = [...syncs].sort((a, b) => (b.decidedAt?.getTime() ?? 0) - (a.decidedAt?.getTime() ?? 0))[0];
    const latestFile = files.find((f) => f.syncId === latest.id)!;
    return {
      syncId: latest.id,
      filename: files.map((f) => f.filename).join(" + "),
      pending: latest.status !== "applied",
      appliedAt: latestFile.appliedAt,
      summary: mergeSummaries(files),
      files,
      invoices,
    };
  });
}
