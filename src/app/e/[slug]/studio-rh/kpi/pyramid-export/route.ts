import type { NextRequest } from "next/server";
import { hasAtLeast } from "@/lib/roles";
import { requireWorkspace, workspaceDisplayName } from "@/lib/workspace";
import { loadCollabContext, personLabel } from "@/lib/rh/view";
import { contentDisposition, xlsxResponse } from "@/lib/export/response";
import { safeText } from "@/lib/export/safe-text";
import { buildWorkbook } from "@/lib/export/xlsx";
import { loadPyramid } from "../pyramid-data";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { workspace } = await requireWorkspace(slug);
  const query = new URL(request.url).searchParams;
  if (query.get("format") === "modele") {
    if (!hasAtLeast(workspace.role, "editor")) return new Response("Accès réservé aux éditeurs de cette société.", { status: 403, headers: { "cache-control": "no-store" } });
    if (!workspace.company) return new Response("Société à sélectionner.", { status: 422 });
    const ctx = await loadCollabContext(slug);
    if (!ctx.data) return new Response("Référentiel RH indisponible.", { status: 422 });
    const quote = (s: string) => `"${safeText(s).replaceAll('"','""')}"`;
    const rows = [["societe", "personKey", "dateNaissance", "source", "collaborateur"], ...ctx.data.persons.map(p => [workspace.company!.id, p.personKey, "", "", personLabel(p) ?? "Sans nom"])];
    return new Response(`\uFEFF${rows.map(row => row.map(quote).join(";")).join("\r\n")}\r\n`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": contentDisposition("modele-dates-naissance", "csv"), "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  }
  const sp: Record<string, string> = {};
  for (const [key, value] of query) if (!(key in sp)) sp[key] = value;
  const data = await loadPyramid(slug, sp);
  const model = data.model;
  if (model.kind === "nd") return new Response(`n.d. — ${model.reason}`, { status: 422, headers: { "cache-control": "no-store" } });
  const buffer = await buildWorkbook({ title: model.mode === "age" ? "Pyramide des âges renseignés" : "Ancienneté des contrats", workspaceName: workspaceDisplayName(workspace), generatedAt: new Date().toISOString(), filters: [{ label: "Société", value: workspace.company?.name ?? workspace.name }, { label: "Date d’observation", value: model.date }, { label: "Tranches", value: model.mode === "age" ? `${data.width} ans` : "Moins de 1 an ; 1–2 ; 3–4 ; 5–9 ; 10 ans et plus" }, { label: "Nature", value: data.nature || "Natures comptées" }, { label: "Établissement", value: data.establishment || "Tous" }, { label: "Couverture", value: model.reason ?? "Complète" }], sheets: [{ name: "Répartition", columns: [{ header: "Tranche", key: "band", kind: "text" }, { header: model.unit, key: "count", kind: "nombre" }], rows: model.bands.map(b => [b.label, b.count ?? { nd: "Aucune date individuelle exploitable" }]), note: "Répartition de la seule population classée. Les personnes sans date ne sont pas réparties dans les tranches." }, { name: "Couverture", columns: [{ header: "Repère", key: "key", kind: "text" }, { header: "Nombre", key: "value", kind: "nombre" }], rows: [["Population identifiée", model.population ?? { nd: "Population indisponible" }], ["Classés", model.classified], ["Non classés", model.missing], ["Contrats sans personne", model.withoutPerson]] }], sources: [{ label: data.ctx.collab.chosen === "payfit" ? "PayFit" : "DSN", detail: "Effectifs du référentiel de la société sélectionnée.", syncedAt: null, status: model.lowerBound ? "Borne basse" : "Source appliquée" }, ...(model.mode === "age" ? [{ label: "Dates de naissance", detail: `${data.birthSource ?? "Dates de naissance saisies ou importées pour la société et la source retenues."} Aucune date individuelle dans cet export.`, syncedAt: data.birthReadAt ?? null, status: `Source appliquée et compléments — révision ${data.demography?.revision ?? 0}` }] : [])], definitions: [{ term: "Âge", definition: "Années révolues à la date d’observation ; une personne distincte compte une fois. Naissance le 29 février : changement d’année au 1er mars hors année bissextile." }, { term: "Ancienneté du contrat", definition: "Années révolues depuis la date de début du contrat présent. Ce n’est pas l’ancienneté légale par personne." }, { term: "Couverture", definition: "Une date absente reste non classée. Les valeurs affichées n’extrapolent pas la population manquante." }] });
  return xlsxResponse(buffer, `pyramide-${model.mode}-${data.month}`);
}
