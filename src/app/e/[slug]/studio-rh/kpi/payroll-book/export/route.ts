import type { NextRequest } from "next/server";
import { xlsxResponse } from "@/lib/export/response";
import { buildWorkbook } from "@/lib/export/xlsx";
import { PAYROLL_BOOK_DEFINITIONS } from "@/lib/rh/payroll-book";
import { requireWorkspace, workspaceDisplayName } from "@/lib/workspace";
import { loadPayrollBook } from "../../payroll-book-data";
import { payrollBookSheets } from "../../payroll-book-export";

export const dynamic = "force-dynamic";
const plain = (body: string, status: number) => new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { workspace } = await requireWorkspace(slug);
  const detailParam = request.nextUrl.searchParams.get("detail");
  if (detailParam !== null && detailParam !== "0" && detailParam !== "1") return plain("Format de détail invalide.", 400);
  const allowed = workspace.role === "admin" || workspace.role === "editor";
  if (detailParam === "1" && !allowed) return plain("Le détail nominatif est réservé aux éditeurs et administrateurs.", 403);
  const detail = allowed && detailParam !== "0";
  const search: Record<string, string> = {};
  for (const [key, value] of request.nextUrl.searchParams) if (!(key in search)) search[key] = value;
  const data = await loadPayrollBook(slug, search);
  if (data.model.kind === "nd") return plain(`n.d. — ${data.model.reason}`, 422);
  const model = data.model;
  const buffer = await buildWorkbook({ title: "Livre de paie — rémunérations lues", workspaceName: workspaceDisplayName(workspace), generatedAt: new Date().toISOString(),
    filters: [
      { label: "Société", value: workspace.company?.name ?? data.workspaceName }, { label: "Mois clos", value: model.month },
      { label: "Rubrique", value: model.rubrics.find(r => r.key === model.filter.rubricKey)?.label ?? "Toutes · totaux séparés" },
      { label: "Nature du contrat lu", value: model.natures.find(n => n.value === model.filter.nature)?.label ?? "Toutes · lignes non rattachées incluses" },
      { label: "Recherche", value: model.detailsAllowed ? model.filter.q || "Aucune" : "Sans objet · vue agrégée" },
      { label: "Contenu", value: detail ? "Agrégats et détail nominatif" : "Agrégats uniquement" },
      { label: "Vigilance", value: [...data.notices, ...model.notices].join(" ; ") || "Voir les définitions" },
    ], sheets: payrollBookSheets(model, detail),
    sources: [{ label: model.source === "payfit" ? "Journal comptable de paie PayFit" : "Rémunérations DSN S21.G00.51", detail: "Lecture appliquée de la société sélectionnée ; mois clôturé uniquement.", syncedAt: model.readAt, status: "Appliquée" }],
    definitions: [...PAYROLL_BOOK_DEFINITIONS],
  });
  return xlsxResponse(buffer, `livre-paie-${workspace.company?.name ?? workspace.name}-${model.month}${detail ? "-detail" : "-agrege"}`);
}
