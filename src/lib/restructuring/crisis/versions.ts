import { and, desc, eq, sql } from "drizzle-orm";
import { workspaceEvent } from "@/db/schema";
import { withWorkspace } from "@/db/workspace-scope";
import type { DossierVersion } from "./export";

// Cap 13, lot L7 : chaque édition du dossier de crise (Excel ou PDF) reçoit un numéro de version propre à la société,
// horodaté et journalisé avec l'empreinte de ses données. Le verrou transactionnel évite deux éditions du même numéro.
export const DOSSIER_EVENT = "cap13.exported";
export type DossierFormat = "xlsx" | "pdf";

export async function recordDossierEdition(workspaceId: string, actorUserId: string | null, input: { format: DossierFormat; fingerprint: string; scenario: string | null }): Promise<DossierVersion> {
  return withWorkspace(workspaceId, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${DOSSIER_EVENT}:${workspaceId}:`} || current_setting('app.company_id', true)))`);
    const previous = await tx.select({ detail: workspaceEvent.detail }).from(workspaceEvent)
      .where(and(eq(workspaceEvent.workspaceId, workspaceId), eq(workspaceEvent.kind, DOSSIER_EVENT))).orderBy(desc(workspaceEvent.occurredAt));
    const numbers = previous.map((e) => Number(e.detail.version)).filter((n) => Number.isSafeInteger(n) && n > 0);
    const number = (numbers.length ? Math.max(...numbers) : 0) + 1;
    // Première version éditée avec les mêmes données.
    const same = previous.filter((e) => e.detail.fingerprint === input.fingerprint).map((e) => Number(e.detail.version)).filter((n) => Number.isSafeInteger(n) && n > 0);
    const sameAs = same.length ? Math.min(...same) : null;
    await tx.insert(workspaceEvent).values({ workspaceId, actorUserId, kind: DOSSIER_EVENT, detail: { version: number, format: input.format, fingerprint: input.fingerprint, scenario: input.scenario } });
    return { number, fingerprint: input.fingerprint, sameAs };
  });
}
