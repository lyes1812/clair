import { requireWorkspace } from "@/lib/workspace";
import { companyAddress } from "@/lib/company-routing";
import "@/styles/collaborator-export.css";
import { formatPayrollItemCents } from "@/lib/rh/payroll-items";
import type { ExportCell, ColumnKind } from "@/lib/export/xlsx";
import { PrintAction } from "../../reporting-social/PrintAction";
import { CollaboratorExportError, loadCollaboratorExport } from "../export-data";
export const dynamic = "force-dynamic";
function text(cell:ExportCell,kind:ColumnKind):string {
 if(typeof cell==="object")return "nd" in cell?`n.d. — ${cell.nd}`:new Intl.NumberFormat("fr-FR",{maximumFractionDigits:20}).format(cell.exact);
 if(typeof cell==="number")return kind==="eur"?formatPayrollItemCents(cell):String(cell);
 return cell;
}
export default async function CollaboratorPrintPage({params,searchParams}:{params:Promise<{slug:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}) {
 const {slug}=await params;const sp=await searchParams;const query=new URLSearchParams();Object.entries(sp).forEach(([key,value])=>{if(value!==undefined)query.set(key,Array.isArray(value)?value[0]:value);});
 try {
  const document=await loadCollaboratorExport(slug,query);const s=document.spec;
  return <article className="collab-export-document" data-testid="collaborateurs-print" data-company={document.companyId}>
   <div className="collab-export-actions"><a className="btn" href={document.backHref}>Retour à la vue</a><PrintAction/></div>
   <header><span className="label">Studio RH · {s.workspaceName}</span><h1>{s.title}</h1><p>{s.filters.find(f=>f.label==="Société")?.value} · Édité le {new Intl.DateTimeFormat("fr-FR",{dateStyle:"short",timeStyle:"short",timeZone:"Europe/Paris"}).format(new Date(s.generatedAt))}</p></header>
   <dl className="collab-export-filters">{s.filters.map((f,i)=><div key={i}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>
   {s.sheets.map((sheet,i)=><section key={i} className="collab-export-section"><h2>{sheet.name}</h2>{sheet.note&&<p>{sheet.note}</p>}<table className="data-table"><thead><tr>{sheet.columns.map((c,j)=><th key={j} scope="col">{c.header}</th>)}</tr></thead><tbody>{sheet.rows.map((row,j)=><tr key={j}>{row.map((cell,k)=><td key={k}>{text(cell,sheet.columns[k]?.kind??"text")}</td>)}</tr>)}{sheet.rows.length===0&&<tr><td colSpan={sheet.columns.length}>Aucune ligne pour les filtres sélectionnés.</td></tr>}</tbody></table></section>)}
   <section className="collab-export-section"><h2>Sources et couverture</h2>{s.sources.map((source,i)=><p key={i}><strong>{source.label} · {source.status}</strong> — {source.detail}{source.syncedAt?` · Lecture du ${new Intl.DateTimeFormat("fr-FR",{dateStyle:"short",timeStyle:"short",timeZone:"Europe/Paris"}).format(new Date(source.syncedAt))}`:""}</p>)}</section>
   <section className="collab-export-section"><h2>Définitions</h2><dl>{s.definitions.map((d,i)=><div key={i}><dt>{d.term}</dt><dd>{d.definition}{d.formula?` · ${d.formula}`:""}</dd></div>)}</dl></section>
  </article>;
 }catch(error){
  if(error instanceof CollaboratorExportError){
   const {workspace}=await requireWorkspace(slug);
   const backHref=companyAddress(`/e/${slug}/studio-rh/collaborateurs`,workspace.company?.id);
   return <section className="panel collab-export-document"><h1>Export indisponible</h1><p>{error.message}</p><a href={backHref}>Retour aux collaborateurs</a></section>;
  }
  throw error;
 }
}
