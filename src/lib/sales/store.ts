import { and, eq, inArray } from "drizzle-orm";
import { sourceRecord, sourceSync } from "@/db/schema";
import { withWorkspace } from "@/db/workspace-scope";
import type { SalesInvoice } from "./parser";
import type { SalesSyncSummary } from "./import";

export type SalesLedger = { syncId: string; filename: string; pending: boolean; appliedAt: Date | null; summary: SalesSyncSummary; invoices: SalesInvoice[] };

/** Factures clients en vigueur (le dernier dépôt appliqué), ou l'aperçu `previewSyncId` pour montrer ce que donnera l'application. */
export async function readSalesInvoices(workspaceId: string, previewSyncId?: string): Promise<SalesLedger | null> {
  return withWorkspace(workspaceId, async (tx) => {
    const where = previewSyncId
      ? and(eq(sourceSync.id, previewSyncId), eq(sourceSync.provider, "sales"), inArray(sourceSync.status, ["preview", "applied"]))
      : and(eq(sourceSync.provider, "sales"), eq(sourceSync.status, "applied"));
    const syncs = await tx.select({ id: sourceSync.id, status: sourceSync.status, summary: sourceSync.summary, decidedAt: sourceSync.decidedAt }).from(sourceSync).where(where);
    const sync = syncs.sort((a, b) => (b.decidedAt?.getTime() ?? 0) - (a.decidedAt?.getTime() ?? 0))[0];
    if (!sync) return null;
    const rows = await tx.select({ data: sourceRecord.data }).from(sourceRecord).where(and(eq(sourceRecord.syncId, sync.id), eq(sourceRecord.collection, "sales_invoices")));
    const summary = sync.summary as SalesSyncSummary;
    const invoices = rows.map((r) => r.data as SalesInvoice).sort((a, b) => a.line - b.line);
    return { syncId: sync.id, filename: summary.files.find((f) => f.status === "read")?.filename ?? "", pending: sync.status !== "applied", appliedAt: sync.decidedAt, summary, invoices };
  });
}
