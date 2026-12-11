import { desc } from "drizzle-orm";
import { workspaceEvent } from "@/db/schema";
import { withWorkspace } from "@/db/workspace-scope";

export type EventKind =
  | "workspace.created"
  | "workspace.renamed"
  | "invitation.created"
  | "member.joined"
  | "member.role_changed"
  | "member.removed"
  | "connector.connected"
  | "connector.disconnected"
  | "source.applied"
  | "source.discarded"
  | "dsn.uploaded"
  | "fec.uploaded"
  | "bank.uploaded"
  | "aged.uploaded"
  | "sales.uploaded"
  | "ia.called"
  | "bank.categorized"
  | "setting.changed"
  | "rh.rebuilt"
  | "rh.rebuild_failed"
  | "budget.scenario_created"
  | "budget.scenario_duplicated"
  | "budget.scenario_frozen"
  | "budget.scenario_deleted"
  | "budget.hypothesis_added"
  | "budget.hypothesis_deleted"
  | "budget.grid_saved"
  | "budget.bulk_departures"
  | "budget.bulk_raises"
  | "budget.hypotheses_imported"
  | "budget.reference_saved"
  | "budget.reference_deleted"
  | "cap13.exported";

export async function recordEvent(
  workspaceId: string,
  actorUserId: string | null,
  kind: EventKind,
  detail: Record<string, unknown> = {},
) {
  const global = kind.startsWith("workspace.") || kind.startsWith("invitation.") || kind.startsWith("member.");
  await withWorkspace(workspaceId, (tx) =>
    tx.insert(workspaceEvent).values({ workspaceId, actorUserId, kind, detail, ...(global ? { companyId: null } : {}) }),
    global ? { allCompanies: true } : undefined,
  );
}

export async function listEvents(workspaceId: string, limit = 50) {
  return withWorkspace(workspaceId, (tx) =>
    tx.select().from(workspaceEvent).orderBy(desc(workspaceEvent.occurredAt)).limit(limit), { allCompanies: true },
  );
}
