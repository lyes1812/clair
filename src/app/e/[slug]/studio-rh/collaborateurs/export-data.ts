import { requireWorkspace, type WorkspaceAccess } from "@/lib/workspace";
import { loadCollabContext, personLabel, showCount, timeUnitLabel, MONTH_FLAG_LABELS, type CollabContext } from "@/lib/rh/view";
import { monthlyList, annualList, movements, type Count, type EventRow } from "@/lib/rh/headcount";
import { addMonths, monthsBetween } from "@/lib/dates";
import { isMonth } from "@/lib/connectors/months";
import { contractNatureLabel } from "@/lib/dsn/labels";
import type { WorkbookSpec, ExportCell, SheetSpec, ColumnKind } from "@/lib/export/xlsx";
import { explorationPivot, explorationTree, explorationTimeGap, type ExplorationTreeNode } from "@/lib/rh/exploration";
import { explorationAbsencesForContract } from "@/lib/rh/exploration-absences";
import { filterPayrollItems } from "@/lib/rh/payroll-items";
import { collaboratorExportAccess, isCollaboratorExportView, collaboratorReturnHref, type CollaboratorExportView } from "@/lib/rh/collaborator-export-address";
import { monthlyFilters, filterMonthlyRows, annualFilters, filterAnnualRows, directoryRows, presenceText, endText, one, type CollabSearch } from "./export-selection";
import { loadExplorationData, type Mode } from "./exploration-data";
export class CollaboratorExportError extends Error { constructor(public status: number, message: string) { super(message); } }
const nd = (reason = "Valeur absente de la source"): ExportCell => ({nd:reason});
const known = (value: string | null | undefined, reason?: string): ExportCell => value === null || value === undefined || !value.trim() ? nd(reason) : value;
const exact = (value: number | null, reason?: string | null): ExportCell => value === null ? nd(reason ?? undefined) : {exact:value};
const cols = (headers: (string | [string,ColumnKind])[]): SheetSpec["columns"] => headers.map((header,i)=>({key:`c${i}`,header:typeof header==="string"?header:header[0],kind:typeof header==="string"?"text":header[1],width:typeof header==="string"?30:20}));
const sheet = (name:string, headers:(string|[string,ColumnKind])[], rows:ExportCell[][], note?:string):SheetSpec=>({name,columns:cols(headers),rows,note});
const count = (value:Count):ExportCell => value.kind === "nd" ? nd(value.nd.reason) : value.kind === "lower_bound" ? `${showCount(value).text} — ${showCount(value).foot ?? "borne basse"}` : value.value;
const name = (p: Parameters<typeof personLabel>[0]) => known(personLabel(p),p?.fieldsNd.familyName?.reason ?? "Contrat sans collaborateur rattaché");
const metadata = (ctx:CollabContext, title:string, generatedAt:string):WorkbookSpec=>({title,workspaceName:ctx.workspace.name,generatedAt,filters:[
 {label:"Société",value:ctx.workspace.company?.name ?? "n.d."},{label:"Société — référence",value:ctx.workspace.company?.id ?? "n.d."},
 {label:"Contenu",value:"Toutes les lignes filtrées, hors pagination"}, {label:"Natures comptées dans l’effectif",value:ctx.natures.codes.join(", ")},
],sheets:[],sources:[{label:ctx.chosen === "payfit" ? "PayFit" : ctx.chosen === "dsn" ? "DSN" : "Aucune source",detail:ctx.data ? `Référentiel appliqué ; date de référence ${ctx.data.build.referenceDate} ; empreinte ${ctx.data.build.inputsHash.slice(0,8)}`:"Aucun référentiel disponible",syncedAt:ctx.source.appliedAt?.toISOString() ?? null,status:ctx.data ? "Lecture appliquée" : "n.d."}],definitions:[
 {term:"n.d.",definition:"Donnée indisponible : la raison accompagne la cellule. Zéro est conservé uniquement lorsqu’il est porté par la source ou par le moteur existant."},
 {term:"Population",definition:"Les listes et les comptes sont ceux du référentiel RH appliqué à la société sélectionnée ; les sources PayFit et DSN ne sont pas fusionnées."},
 {term:"Historique PayFit",definition:"Les contrats archivés depuis plus de 12 mois peuvent manquer. Le mode historique et les limites sont identiques à la vue consultée."},
]});
const TITLES:Record<CollaboratorExportView,string>={fiche:"Fiches collaborateurs",tree:"Arborescence collaborateurs",mois:"Liste mensuelle",annee:"Liste annuelle",rubrique:"Collaborateurs par rubrique de paie",pointage:"Pointage des collaborateurs",pivot:"Liste mensuelle croisée",mouvements:"Mouvements des collaborateurs"};
export type CollaboratorExportDocument = { spec:WorkbookSpec; backHref:string; companyId:string; view:CollaboratorExportView; reason:string|null };
export async function loadCollaboratorExport(slug:string, params:URLSearchParams):Promise<CollaboratorExportDocument> {
 const {workspace}=await requireWorkspace(slug);
 const view= params.get("vue") ?? "";
 if(!isCollaboratorExportView(view)) throw new CollaboratorExportError(400,"Vue d’export inconnue.");
 const denied=collaboratorExportAccess(workspace.role,params.get("societe")??"",workspace.company?.id,params.get("detail")??"");
 if(denied) throw new CollaboratorExportError(denied.status,denied.reason);
 const sp:CollabSearch={}; params.forEach((value,key)=>{if(sp[key] === undefined)sp[key]=value;});
 const privileged=workspace.role==="admin"||workspace.role==="editor";
 if(view==="rubrique" && !privileged) sp.q="";
 const advanced=["tree","rubrique","pointage","pivot"].includes(view) ? await loadExplorationData(slug,view as Mode,sp) : null;
 const ctx=advanced?.ctx ?? await loadCollabContext(slug);
 if(ctx.workspace.id!==workspace.id || ctx.workspace.company?.id!==workspace.company?.id || ctx.workspace.role!==workspace.role) throw new CollaboratorExportError(409,"La société sélectionnée a changé. Relancez l’export depuis la vue.");
 const spec=buildCollaboratorExport(ctx,view,sp,advanced,new Date().toISOString());
 return {spec,backHref:collaboratorReturnHref(slug,view,params,workspace.company!.id),companyId:workspace.company!.id,view,reason:spec.sheets.length?null:"Aucune donnée disponible pour cette vue."};
}
// Mêmes moteurs, mêmes sélections que les écrans. Aucune pagination ni nouvel appel aux sources.
export function buildCollaboratorExport(ctx:CollabContext,view:CollaboratorExportView,sp:CollabSearch,advanced:Awaited<ReturnType<typeof loadExplorationData>>|null,generatedAt:string):WorkbookSpec {
 const spec=metadata(ctx,`Collaborateurs — ${TITLES[view]}`,generatedAt); const d=ctx.data;
 if(!d && !advanced?.payroll) { spec.sheets=[sheet("Lecture",["Disponibilité"],[[nd("Aucun référentiel RH appliqué disponible")]])]; return spec; }
 const filter=(label:string,value:string)=>spec.filters.push({label,value:value||"Tous"});
 if(view==="mois" && d){
  const f=monthlyFilters(ctx,sp);filter("Mois",f.month??"");filter("Établissement",f.etab);filter("Nature",f.nature);filter("État",f.etat);filter("Recherche",f.q);
  if(!f.month){spec.sheets=[sheet("Liste mensuelle",["Disponibilité"],[[nd("Aucun mois couvert")]])];return spec;}
  const ml=monthlyList(d,f.month,{natures:ctx.natures.codes,establishments:f.etab?[f.etab]:undefined});
  const rows=filterMonthlyRows(ml.rows,d.build.source,f);
  spec.sheets.push(sheet("Liste mensuelle",["Collaborateur","Matricule","Contrat","Établissement","Nature",["Début","date"],"Fin / motif","État",["ETP à la lecture","etp"],["Quotité du contrat","etp"],["Quotité de référence","etp"],"Unité de quotité",["Temps payé","etp"],["Temps travaillé","etp"],"Unité de temps","Statut / versements","Observations"],rows.map(r=>[
   name(r.person),known(r.person?.employeeNumber,r.person?.fieldsNd.employeeNumber?.reason),r.contract.externalId,r.month.establishmentId,known(r.contract.nature===null?null:contractNatureLabel(r.contract.nature),r.contract.fieldsNd.nature?.reason),known(r.contract.startDate,r.contract.fieldsNd.startDate?.reason),endText(r.contract),r.state.label,
   d.build.source==="payfit"?exact(r.contract.fteAtRead,r.contract.fieldsNd.fteAtRead?.reason):"",d.build.source==="dsn"?exact(r.month.contractQuota,r.month.fieldsNd.contractQuota?.reason):"",d.build.source==="dsn"?exact(r.month.referenceQuota,r.month.fieldsNd.referenceQuota?.reason):"",d.build.source==="dsn"?timeUnitLabel(r.month.quotaUnit,"dsn"):"",
   exact(r.month.paidTime,r.month.fieldsNd.paidTime?.reason),exact(r.month.workedTime,r.month.fieldsNd.workedTime?.reason),r.month.timeUnit?timeUnitLabel(r.month.timeUnit,d.build.source):nd("Unité absente"),d.build.source==="payfit"?known(r.contract.statusSource):r.month.paymentCount===null?nd(r.month.fieldsNd.paymentCount?.reason):r.month.paymentCount,r.month.flags.map(f=>MONTH_FLAG_LABELS[f]??f).join(" ; ")]),ml.gate?.reason));
  if(ml.gate) spec.sources.push({label:"Couverture du mois",detail:ml.gate.reason,syncedAt:null,status:"n.d."});
 }
 if(view==="annee" && d){
  const f=annualFilters(ctx,sp);filter("Année",String(f.year??"n.d."));filter("Établissement",f.etab);filter("Nature",f.nature);filter("Recherche",f.q);
  if(!f.year){spec.sheets.push(sheet("Liste annuelle",["Disponibilité"],[[nd("Aucune année couverte")]]));return spec;}
  const al=annualList(d,f.year,{natures:ctx.natures.codes,establishments:f.etab?[f.etab]:undefined});
  spec.sheets.push(sheet("Liste annuelle",["Collaborateur","Matricule","Contrats / natures","Présence au 1er janvier","Présence au 31 décembre","Entrées","Sorties",["Mois présents","nombre"],["Mois couverts","nombre"],"Établissements",...Array.from({length:12},(_,i)=>`${f.year}-${String(i+1).padStart(2,"0")}`)],filterAnnualRows(al.rows,f).map(r=>[name(r.person),known(r.person.employeeNumber,r.person.fieldsNd.employeeNumber?.reason),r.contracts.map(c=>`${c.externalId} · ${c.nature===null?"nature n.d.":contractNatureLabel(c.nature)}`).join(" ; "),presenceText(r.presentJan1),presenceText(r.presentDec31),r.entries.map(e=>e.date).join(" ; ")||"—",r.exits.map(e=>e.date).join(" ; ")||"—",r.monthsPresent,r.monthsCovered,r.establishments.join(" ; "),...r.strip.map(c=>c.state==="nd"?nd(c.reason??"Mois non couvert"):c.state==="present"?"Présent":"Absent")])));
 }
 if(view==="annee" && d && spec.sheets.length){
  const f=annualFilters(ctx,sp);if(f.year){const al=annualList(d,f.year,{natures:ctx.natures.codes,establishments:f.etab?[f.etab]:undefined});if(al.uncovered.length)spec.sheets.push(sheet("Couverture annuelle",["Mois","Limite"],al.uncovered.map(c=>[c.month,c.reason])));}
 }
 if(view==="fiche" && d){
  const q=one(sp.q).trim().slice(0,80);filter("Recherche",q);
  spec.sheets.push(sheet("Collaborateurs",["Collaborateur","Matricule","Contrats / nature / dates"],directoryRows(d,q).map(r=>[r.p?name(r.p):nd("Contrat sans collaborateur rattaché"),known(r.p?.employeeNumber,r.p?.fieldsNd.employeeNumber?.reason),r.contracts.map(c=>`${c.externalId} · ${c.nature===null?"nature n.d.":contractNatureLabel(c.nature)} · ${c.startDate??`n.d. — ${c.fieldsNd.startDate?.reason??"Date absente"}`} → ${endText(c)}`).join(" ; ")])));
 }
 if(view==="mouvements" && d){
  const coverage=[...new Set(d.coverage.map(c=>c.month))].sort();const first=d.build.presenceFrom??coverage[0];const last=d.build.presenceTo??coverage.at(-1);
  if(!first||!last){spec.sheets.push(sheet("Mouvements",["Disponibilité"],[[nd("Aucun mois couvert")]]));return spec;}
  const within=(m:string)=>m<first?first:m>last?last:m;let from=within(isMonth(one(sp.de))?one(sp.de):addMonths(last,-11)<first?first:addMonths(last,-11));let to=within(isMonth(one(sp.a))?one(sp.a):last);if(from>to)[from,to]=[to,from];
  const etab=ctx.establishments.some(e=>e.id===one(sp.etab))?one(sp.etab):"";const opts={natures:ctx.natures.codes,establishments:etab?[etab]:undefined};const mv=movements(d,from,to,opts);
  filter("Du mois",from);filter("Au mois",to);filter("Établissement",etab);
  spec.sheets.push(sheet("Mouvements mensuels",["Mois",["Entrées","nombre"],["Sorties","nombre"]],monthsBetween(from,to).map(m=>{const ml=monthlyList(d,m,opts);return[m,count(ml.entriesCount),count(ml.exitsCount)];})));
  const events=(label:string,rows:EventRow[])=>sheet(label,["Collaborateur","Contrat",["Date","date"],"Nature","Observations"],rows.map(r=>[name(r.person),r.contract.externalId,r.event.date,r.contract.nature===null?nd("Nature absente"):contractNatureLabel(r.contract.nature),r.event.flags.join(" ; ")]));
  spec.sheets.push(events("Entrées",mv.entries),events("Sorties",mv.exits),events("Échéances à venir",mv.upcoming));
  const persons=new Map(d.persons.map(p=>[p.personKey,p]));
  spec.sheets.push(sheet("Contrats à vérifier",["Collaborateur","Contrat","Situation"],[...mv.unplaced.map(c=>[name(persons.get(c.personKey??"")),c.externalId,"Contrat non positionnable"]),...mv.disappeared.map(c=>[name(persons.get(c.personKey??"")),c.externalId,"Contrat disparu de la lecture"])]));
  if(mv.notes.length) spec.sheets.push(sheet("Couverture",["Mois","Limite"],mv.notes.map(n=>[n.month,n.reason])));
 }
 if(advanced){appendExplorationExport(spec,ctx,view,advanced);}
 return spec;
}
function appendExplorationExport(spec:WorkbookSpec,ctx:CollabContext,view:CollaboratorExportView,data:Awaited<ReturnType<typeof loadExplorationData>>) {
 const f=data.filters; const filter=(label:string,value:string)=>spec.filters.push({label,value:value||"Tous"});
 const privileged=ctx.workspace.role==="admin"||ctx.workspace.role==="editor";
 filter("Mois",f.month);filter("Établissement",f.establishment);filter("Nature",f.nature);filter("Équipe",f.team);
 filter("Recherche",view==="rubrique"&&!privileged?"Non appliquée pour les lecteurs (agrégats uniquement)":f.q);
 data.notices.forEach(detail=>spec.sources.push({label:"Vigilance",detail,syncedAt:null,status:"À prendre en compte"}));
 if(view==="rubrique") {
  const payroll=data.payroll;const selected=payroll?.rubrics.find(r=>r.key===f.rubric);
  filter("Rubrique",selected?.label??f.rubric);filter("Contenu paie",privileged?"Lignes source nominatives de la rubrique sélectionnée":"Agrégat de la rubrique sélectionnée uniquement");
  spec.definitions.push({term:"Types DSN",definition:"Chaque type de rémunération est conservé séparément. Aucun total entre types DSN, ni total inter-rubriques, n’est produit."}, {term:"Montants",definition:"Centimes de la source, sans arrondi intermédiaire. Les corrections négatives et les valeurs nulles restent distinctes des données absentes."});
  if(!payroll||payroll.kind==="nd"||!selected){spec.sheets.push(sheet("Rubrique",["Disponibilité"],[[nd(payroll?.reason??(f.rubric?"Rubrique absente de la source pour ce mois":"Choisir une rubrique dans la vue avant l’export"))]]));return;}
  const filtered=filterPayrollItems(payroll,{q:privileged?f.q:"",rubricKey:selected.key});
  spec.sheets.push(sheet("Total de la rubrique",["Rubrique",["Montant","eur"]],filtered.totals.map(t=>[t.label,t.amount.kind==="value"?t.amount.cents:nd(t.amount.reason)]),filtered.coverage.reason??undefined));
  if(privileged)spec.sheets.push(sheet("Lignes source",["Collaborateur","Contrat","Rubrique","Compte","Libellé du compte",["Montant","eur"],["Date d’opération","date"],["Versement","date"],["Début de période","date"],["Fin de période","date"],"Rattachement"],filtered.rows.map(r=>[
   known(r.personLabel,"Collaborateur non rattaché"),known(r.contractLabel,"Contrat non rattaché"),r.rubricLabel,r.accountId??"",r.accountLabel??"",r.amount.kind==="value"?r.amount.cents:nd(r.amount.reason),r.operationDate??"",r.paymentDate??"",r.startDate??"",r.endDate??"",r.attachment==="linked"?"Rattachée":r.attachment==="no-contract"?"Sans contrat":"Non rattachée"])),);
  return;
 }
 const model=data.exploration;
 if(!model){spec.sheets.push(sheet("Lecture",["Disponibilité"],[[nd("Aucun référentiel disponible")]]));return;}
 if(model.gate){spec.sheets.push(sheet("Lecture",["Disponibilité"],[[nd(model.gate.reason)]]));return;}
 spec.definitions.push({term:"Comptes distincts",definition:"Personnes et contrats sont dédupliqués par le moteur de la vue. Les totaux distincts ne sont pas la somme des cellules : une personne peut apparaître dans plusieurs catégories."});
 if(view==="tree"){
  const rows:ExportCell[][]=[];const visit=(node:ExplorationTreeNode,path:string[])=>{const current=node.category?[...path,node.category.label]:path; rows.push([current.join(" → ")||"Total distinct",node.count.persons,node.count.contracts,node.count.withoutPerson,node.count.observations]);node.children.forEach(child=>visit(child,current));};visit(explorationTree(model),[]);
  spec.sheets.push(sheet("Arborescence",["Équipe → nature",["Personnes distinctes","nombre"],["Contrats distincts","nombre"],["Contrats sans personne","nombre"],["Observations source","nombre"]],rows));
 }
 if(view==="pivot"){
  const pivot=explorationPivot(model,f.rowAxis,f.colAxis);const measure=f.measure;filter("Lignes",f.rowAxis);filter("Colonnes",f.colAxis);filter("Mesure",measure==="contracts"?"Contrats distincts":"Personnes distinctes");
  const rows:ExportCell[][]=pivot.rowCategories.map(row=>[row.label,...pivot.columnCategories.map(col=>pivot.cells.find(c=>c.rowKey===row.key&&c.columnKey===col.key)?.[measure]??0),pivot.rowTotals.find(t=>t.key===row.key)?.[measure]??0]);
  rows.push(["Total distinct",...pivot.columnCategories.map(col=>pivot.columnTotals.find(t=>t.key===col.key)?.[measure]??0),pivot.total[measure]]);
  spec.sheets.push(sheet("Liste croisée",[f.rowAxis,...pivot.columnCategories.map(c=>[c.label,"nombre"] as [string,ColumnKind]),["Total distinct","nombre"]],rows));
 }
 const pointage=view==="pointage";
 spec.sheets.push(sheet(pointage?"Temps et absences":"Collaborateurs du périmètre",["Collaborateur","Contrat","Équipe","Nature","Établissement","État","Dans l’effectif",...(pointage?[["Temps payé","etp"] as [string,ColumnKind],["Temps travaillé","etp"] as [string,ColumnKind],["Écart travaillé − payé","etp"] as [string,ColumnKind],"Unité de temps","Absences"]:[]),"Observations"],model.rows.map(r=>{
  const gap=explorationTimeGap(r);const abs=explorationAbsencesForContract(data.absences,r.contractKey);
  return[known(r.personName,"Nom non renseigné"),r.contractLabel,r.team.value===null?nd("Équipe non renseignée dans la source"):r.team.label,r.nature.value===null?nd("Nature non renseignée"):r.nature.label,r.establishment.label,r.state.label,r.inScope?"Oui":"Non",...(pointage?[exact(r.paidTime.value,r.paidTime.reason),exact(r.workedTime.value,r.workedTime.reason),exact(gap.value,gap.reason),r.timeUnitLabel||nd("Unité absente"),abs.kind==="nd"?nd(abs.reason??undefined):`${abs.label}${abs.reason?` — ${abs.reason}`:""}`]:[]),r.notes.join(" ; ")];
 })));
 if(pointage){
  spec.definitions.push({term:"Temps et absences",definition:"Les temps restent dans leur unité source. L’écart travaillé moins payé utilise uniquement des sources et périodes concordantes. Les événements d’absence conservent leurs bornes source, sans déduire une durée, des jours ou un taux."});
  if(data.absences){
   const keys=new Set(model.rows.map(r=>r.contractKey));const events=[...data.absences.contracts.filter(c=>keys.has(c.contractKey)).flatMap(c=>[...c.events,...c.unpositioned]),...data.absences.unlinked,...data.absences.unpositioned];
   const unique=[...new Map(events.map(e=>[e.id,e])).values()];
   spec.sheets.push(sheet("Événements d’absence",["Collaborateur","Contrat","Motif","Statut",["Début","date"],"Moment de début",["Fin","date"],"Moment de fin","Rattachement au mois","Contexte","Observations"],unique.map(e=>[known(e.personName,"Collaborateur non rattaché"),known(e.contractLabel,"Contrat non rattaché"),e.typeLabel,e.statusLabel,known(e.start.date,"Date de début non renseignée"),e.start.momentLabel,known(e.end.date,"Date de fin non renseignée"),e.end.momentLabel,e.position==="overlap"?"Chevauche le mois":"Période non déterminée",e.context==="observed"?"Contrat du périmètre":e.context==="outside-observed"?"Hors contrats affichés":"Non rattaché",e.notes.join(" ; ")])));
  }
 }
}
