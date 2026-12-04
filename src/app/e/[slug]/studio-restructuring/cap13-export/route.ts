import type { NextRequest } from "next/server";
import { xlsxResponse } from "@/lib/export/response";
import { buildWorkbook } from "@/lib/export/xlsx";
import { loadDashboardContext } from "@/lib/restructuring/crisis/dashboard-context";
import { crisisWorkbook, dossierFingerprint, stampVersion } from "@/lib/restructuring/crisis/export";
import { recordDossierEdition } from "@/lib/restructuring/crisis/versions";
import { requireWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";
// Cap 13 : classeur du dossier de crise. Il nomme les créanciers : réservé aux éditeurs et administrateurs de l'espace.
// Chaque export reçoit un numéro de version et l'empreinte de ses données, journalisés (lot L7).
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { session, workspace } = await requireWorkspace(slug, "editor");
  const headers = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
  const query = Object.fromEntries(request.nextUrl.searchParams);
  const ctx = await loadDashboardContext(slug, query);
  const workbook = crisisWorkbook({ ...ctx, generatedAt: new Date().toISOString() });
  if (!workbook) return new Response("Rien à exporter : aucun FEC appliqué et aucun solde de départ saisi.", { status: 422, headers });
  const version = await recordDossierEdition(workspace.id, session.user.id, { format: "xlsx", fingerprint: dossierFingerprint(workbook), scenario: ctx.scenarioPlan?.kind === "value" ? ctx.scenarioPlan.scenario.name : null });
  const day = ctx.plan.kind === "value" ? ctx.plan.start.date : ctx.asOf ?? "";
  return xlsxResponse(await buildWorkbook(stampVersion(workbook, version)), `cap13-dossier-de-crise-${day}-v${version.number}`);
}
