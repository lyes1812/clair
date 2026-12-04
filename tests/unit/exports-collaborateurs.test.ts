import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { NextRequest } from "next/server";
import type { CollabContext } from "@/lib/rh/view";
import type { PayrollItemsModel, PayrollItemRow } from "@/lib/rh/payroll-items";
import { dsnFixtureBuild } from "./helpers/rh";
import { monthlyList, annualList } from "@/lib/rh/headcount";
import { buildExploration } from "@/lib/rh/exploration";
import { buildWorkbook } from "@/lib/export/xlsx";
import { COLLAB_EXPORT_VIEWS, collaboratorExportLinks, collaboratorReturnHref } from "@/lib/rh/collaborator-export-address";
const mocks=vi.hoisted(()=>({workspace: {} as Record<string,unknown>,context:vi.fn(),exploration:vi.fn()}));
vi.mock("@/lib/workspace",()=>({requireWorkspace:async()=>({workspace:mocks.workspace})}));
vi.mock("@/app/e/[slug]/studio-rh/collaborateurs/exploration-data",()=>({loadExplorationData:(...args:unknown[])=>mocks.exploration(...args)}));
vi.mock("@/lib/rh/view",async(importOriginal)=>({...await importOriginal<typeof import("@/lib/rh/view")>(),loadCollabContext:(...args:unknown[])=>mocks.context(...args)}));
import { buildCollaboratorExport, loadCollaboratorExport } from "@/app/e/[slug]/studio-rh/collaborateurs/export-data";
import { filterAnnualRows, filterMonthlyRows, monthlyFilters } from "@/app/e/[slug]/studio-rh/collaborateurs/export-selection";
import { GET } from "@/app/e/[slug]/studio-rh/collaborateurs/export/route";
const COMPANY="10000000-0000-4000-8000-000000000001";
const DATE="2026-10-21T10:00:00Z";
function context(role="editor"):CollabContext {
 const d=dsnFixtureBuild(["2026-08","2026-09"]);
 return {slug:"fiction",workspace:{id:"espace-fictif",name:"Espace fictif",role,company:{id:COMPANY,name:"Société fictive A"}},chosen:"dsn",source:{chosen:"dsn",appliedAt:new Date(DATE)},natures:{codes:["01","02","29"]},data:{...d,build:{...d.build,inputsHash:"empreinte-fictive",builtAt:new Date(DATE)}},establishments:[...new Set(d.coverage.map(c=>c.establishmentId))].map(id=>({id,label:id})),payfitHistory:null} as unknown as CollabContext;
}
const params={params:Promise.resolve({slug:"fiction"})};
const request=(q="")=>new NextRequest(`https://clair.example/e/fiction/studio-rh/collaborateurs/export?vue=mois&societe=${COMPANY}&mois=2026-09${q}`);
beforeEach(()=>{const ctx=context();mocks.workspace=ctx.workspace;mocks.context.mockReset().mockResolvedValue(ctx);mocks.exploration.mockReset();});
describe("Collaborateurs — contrat des 8 exports",()=>{
 it.each(COLLAB_EXPORT_VIEWS)("lie %s à la société affichée et conserve les filtres et le retour paginé",view=>{
  const path=`/e/fiction/studio-rh/collaborateurs${view==="mois"?"":`/${view}`}`;
  const links=collaboratorExportLinks("fiction",path,"societe=etrangere&mois=2026-09&etab=A&nature=02&etat=entres&q=Fictif&page=3&taille=10&lignes=state&colonnes=team&mesure=contracts",COMPANY)!;
  for(const href of [links.excel,links.pdf]){const u=new URL(href,"https://clair.example");expect(u.searchParams.get("societe")).toBe(COMPANY);expect(u.searchParams.get("vue")).toBe(view);expect(u.searchParams.get("q")).toBe("Fictif");expect(u.searchParams.get("page")).toBe("3");expect(u.searchParams.get("lignes")).toBe("state");expect(u.searchParams.get("mesure")).toBe("contracts");}
  const back=collaboratorReturnHref("fiction",view,new URL(links.pdf,"https://clair.example").searchParams,COMPANY);expect(back).toContain("page=3");expect(back).not.toContain("vue=");
 });
 it("ne crée pas d’export involontaire pour une fiche ou une route voisine",()=>{expect(collaboratorExportLinks("fiction","/e/fiction/studio-rh/collaborateurs/p/payfit:P","",COMPANY)).toBeNull();expect(collaboratorExportLinks("fiction","/e/fiction/studio-rh/collaborateurs-autre","",COMPANY)).toBeNull();});
 it("refuse une société étrangère avant tout chargement",async()=>{
  const response=await GET(new NextRequest(`https://clair.example/export?vue=mois&societe=autre`),params);expect(response.status).toBe(400);expect(mocks.context).not.toHaveBeenCalled();expect(mocks.exploration).not.toHaveBeenCalled();
 });
 it("exige une société explicite et une vue valide",async()=>{
  expect((await GET(new NextRequest("https://clair.example/export?vue=mois"),params)).status).toBe(400);
  expect((await GET(new NextRequest(`https://clair.example/export?vue=inconnue&societe=${COMPANY}`),params)).status).toBe(400);expect(mocks.context).not.toHaveBeenCalled();
 });
 it("détecte un changement de société pendant le chargement",async()=>{
  const ctx=context();ctx.workspace.company!.id="autre";mocks.context.mockResolvedValue(ctx);
  await expect(loadCollaboratorExport("fiction",new URL(request().url).searchParams)).rejects.toMatchObject({status:409});
 });
 it("un lecteur ne peut pas forcer le détail nominatif de paie",async()=>{
  mocks.workspace={...mocks.workspace,role:"reader"};const response=await GET(request("&detail=1"),params);expect(response.status).toBe(403);expect(mocks.context).not.toHaveBeenCalled();
 });
 it("exporte le vrai classeur sans cache et protège les textes contre les formules",async()=>{
  const response=await GET(request(),params);expect(response.status).toBe(200);expect(response.headers.get("content-type")).toContain("spreadsheetml");expect(response.headers.get("cache-control")).toBe("no-store");
  const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(await response.arrayBuffer()) as unknown as ExcelJS.Buffer);
  expect(book.worksheets.map(s=>s.name)).toEqual(["Liste mensuelle","Filtres","Sources","Définitions"]);
  const content=JSON.stringify(book.worksheets.map(s=>s.getSheetValues()));expect(content).toContain("Société fictive A");expect(content).not.toContain("identifierKind");
 });
});
describe("Collaborateurs — mêmes sélections sans pagination",()=>{
 it("exporte chaque ligne mensuelle filtrée même avec une taille de page inférieure",()=>{
  const ctx=context();const sp={mois:"2026-09",taille:"1",page:"20",nature:"01",q:""};const f=monthlyFilters(ctx,sp);const rows=filterMonthlyRows(monthlyList(ctx.data!,f.month!,{natures:ctx.natures.codes}).rows,"dsn",f);
  const spec=buildCollaboratorExport(ctx,"mois",sp,null,DATE);expect(rows.length).toBeGreaterThan(1);expect(spec.sheets[0].rows).toHaveLength(rows.length);expect(spec.sheets[0].rows.map(r=>r[2])).toEqual(rows.map(r=>r.contract.externalId));
 });
 it("conserve un mois demandé hors couverture et ses n.d., sans recycler septembre",()=>{
  const ctx=context();const spec=buildCollaboratorExport(ctx,"mois",{mois:"2023-01"},null,DATE);expect(spec.filters).toContainEqual({label:"Mois",value:"2023-01"});expect(JSON.stringify(spec)).toContain("n.d.");expect(spec.sources.some(s=>s.status==="n.d.")).toBe(true);
 });
 it("recherche et état reprennent exactement le filtre de la liste mensuelle",()=>{
  const ctx=context();const f=monthlyFilters(ctx,{mois:"2026-09",etat:"sortis",q:"n.d."});const expected=filterMonthlyRows(monthlyList(ctx.data!,"2026-09",{natures:ctx.natures.codes}).rows,"dsn",f);const spec=buildCollaboratorExport(ctx,"mois",{mois:"2026-09",etat:"sortis",q:"n.d."},null,DATE);expect(spec.sheets[0].rows.map(r=>r[2])).toEqual(expected.map(r=>r.contract.externalId));
 });
 it("conserve les douze mois annuels et leurs raisons de non couverture",()=>{
  const ctx=context();const expected=filterAnnualRows(annualList(ctx.data!,2026,{natures:ctx.natures.codes}).rows,{nature:"",q:""});const spec=buildCollaboratorExport(ctx,"annee",{annee:"2026",nature:"",page:"100",taille:"1"},null,DATE);expect(spec.sheets[0].rows).toHaveLength(expected.length);expect(spec.sheets[0].columns).toHaveLength(22);expect(JSON.stringify(spec.sheets[0].rows)).toContain('"nd"');
 });
 it("l’annuaire est trié comme la vue et n’exporte aucun NIR, identifiant gouvernemental ou naissance",()=>{
  const ctx=context();const spec=buildCollaboratorExport(ctx,"fiche",{page:"999",taille:"1"},null,DATE);expect(spec.sheets[0].rows.length).toBeGreaterThan(1);const json=JSON.stringify(spec);for(const p of ctx.data!.persons)expect(json).not.toContain(p.externalId);expect(json).not.toMatch(/birthDate|identifierKind|personKey/);
 });
 it("le pivot garde les vrais totaux distincts plutôt que la somme des cellules",()=>{
  const ctx=context();const exploration=buildExploration(ctx.data!,"2026-09",{natures:ctx.natures.codes});const advanced={ctx,mode:"pivot",filters:{month:"2026-09",q:"",establishment:"",nature:"",team:"",rowAxis:"nature",colAxis:"state",measure:"persons",rubric:""},options:{months:[],establishments:[],natures:[],teams:[]},exploration,notices:[]} as unknown as Awaited<ReturnType<typeof import("@/app/e/[slug]/studio-rh/collaborateurs/exploration-data").loadExplorationData>>;
  const spec=buildCollaboratorExport(ctx,"pivot",{},advanced,DATE);expect(spec.sheets[0].rows.at(-1)?.at(-1)).toBe(exploration.total.persons);expect(spec.sheets[1].rows).toHaveLength(exploration.rows.length);
 });
});
function payroll():PayrollItemsModel{
 const row=(id:string,rubricKey:string,cents:number):PayrollItemRow=>({id,attachment:"linked",personKey:"dsn:secret-fictif",personLabel:"=NOM FICTIF",contractKey:"dsn:contrat-fictif",contractLabel:"CONTRAT FICTIF",rubricKey,rubricLabel:rubricKey,amount:{kind:"value",cents},operationDate:null,paymentDate:null,startDate:null,endDate:null,accountId:null,accountLabel:null,provenance:[]});
 return{source:"dsn",month:"2026-09",kind:"value",reason:null,readAt:DATE,currency:"EUR",coverage:{status:"complete",reason:null},rubrics:[{key:"dsn:001",label:"Salaire brut fictif",role:"dsn"},{key:"dsn:002",label:"Autre type fictif",role:"dsn"}],rows:[row("1","dsn:001",-12345),row("2","dsn:001",0),row("3","dsn:002",999999)],totals:[],notices:[],sourceRows:3,filter:{q:"",rubricKey:""}};
}
function rubricData(ctx:CollabContext,q=""){
 return{ctx,mode:"rubrique",filters:{month:"2026-09",q,establishment:"",nature:"",team:"",rowAxis:"team",colAxis:"nature",measure:"persons",rubric:"dsn:001"},options:{months:[],establishments:[],natures:[],teams:[]},payroll:payroll(),notices:[]} as unknown as Awaited<ReturnType<typeof import("@/app/e/[slug]/studio-rh/collaborateurs/exploration-data").loadExplorationData>>;
}
describe("Rubriques — rôles, centimes et types DSN",()=>{
 it("le lecteur reçoit seulement le total sélectionné, sans filtrage nominatif ni mélange de types",async()=>{
  const ctx=context("reader");mocks.workspace=ctx.workspace;mocks.exploration.mockImplementation(async(_slug,_view,sp)=>rubricData(ctx,sp.q));
  const result=await loadCollaboratorExport("fiction",new URLSearchParams({vue:"rubrique",societe:COMPANY,rubrique:"dsn:001",q:"Introuvable"}));expect(mocks.exploration.mock.calls[0][2].q).toBe("");expect(result.spec.sheets).toHaveLength(1);expect(result.spec.sheets[0].rows).toEqual([["Salaire brut fictif",-12345]]);expect(JSON.stringify(result.spec)).not.toContain("NOM FICTIF");expect(JSON.stringify(result.spec)).not.toContain("secret-fictif");expect(JSON.stringify(result.spec)).not.toContain("999999");
 });
 it("l’éditeur exporte les corrections, le vrai zéro et des nombres monétaires Excel exacts",async()=>{
  const ctx=context();const spec=buildCollaboratorExport(ctx,"rubrique",{},rubricData(ctx),DATE);expect(spec.sheets[1].rows.map(r=>r[5])).toEqual([-12345,0]);const book=new ExcelJS.Workbook();await book.xlsx.load(await buildWorkbook(spec) as unknown as ExcelJS.Buffer);const values=book.getWorksheet("Lignes source")!.getSheetValues();expect(JSON.stringify(values)).toContain("'=NOM FICTIF");let amounts:unknown[]=[];book.getWorksheet("Lignes source")!.eachRow(row=>{if(row.getCell(1).value==="'=NOM FICTIF")amounts.push(row.getCell(6).value);});expect(amounts).toEqual([-123.45,0]);
 });
 it("ne choisit aucune rubrique à la place de l’utilisateur",()=>{
  const ctx=context();const data=rubricData(ctx);data.filters.rubric="";const spec=buildCollaboratorExport(ctx,"rubrique",{},data,DATE);expect(spec.sheets).toHaveLength(1);expect(JSON.stringify(spec.sheets)).toContain("Choisir une rubrique");expect(JSON.stringify(spec.sheets)).not.toContain("NOM FICTIF");
 });
});
describe("Pointage et mouvements — données source et limites",()=>{
 it("conserve zéro, décimales, unité et n.d. des temps sans inventer d’absence",async()=>{
  const ctx=context();const exploration=buildExploration(ctx.data!,"2026-09",{natures:ctx.natures.codes});expect(exploration.rows.length).toBeGreaterThan(0);
  exploration.rows[0].paidTime={value:150.125,reason:null,trace:null};exploration.rows[0].workedTime={value:null,reason:"Temps travaillé absent du transport fictif",trace:null};exploration.rows[0].timeUnit="10";exploration.rows[0].timeUnitLabel="h";
  if(exploration.rows[1])exploration.rows[1].paidTime={value:0,reason:null,trace:null};
  const advanced={ctx,mode:"pointage",filters:{month:"2026-09",q:"",establishment:"",nature:"",team:"",rowAxis:"team",colAxis:"nature",measure:"persons",rubric:""},options:{months:[],establishments:[],natures:[],teams:[]},exploration,notices:[]} as unknown as Awaited<ReturnType<typeof import("@/app/e/[slug]/studio-rh/collaborateurs/exploration-data").loadExplorationData>>;
  const spec=buildCollaboratorExport(ctx,"pointage",{},advanced,DATE);expect(spec.sheets[0].rows[0][7]).toEqual({exact:150.125});expect(spec.sheets[0].rows[0][8]).toEqual({nd:"Temps travaillé absent du transport fictif"});expect(spec.sheets[0].rows[0][10]).toBe("h");expect(spec.sheets[0].rows[0][11]).toMatchObject({nd:expect.any(String)});
  const book=new ExcelJS.Workbook();await book.xlsx.load(await buildWorkbook(spec) as unknown as ExcelJS.Buffer);let found=false;book.getWorksheet("Temps et absences")!.eachRow(row=>{if(row.getCell(2).value===exploration.rows[0].contractLabel){found=true;expect(row.getCell(8).value).toBe(150.125);expect(row.getCell(9).value).toBe("n.d.");expect(row.getCell(9).note).toBeDefined();}});expect(found).toBe(true);
 });
 it("borne et inverse une période de mouvements comme l’écran",()=>{
  const ctx=context();const spec=buildCollaboratorExport(ctx,"mouvements",{de:"2099-12",a:"1900-01"},null,DATE);expect(spec.filters).toContainEqual({label:"Du mois",value:"2026-08"});expect(spec.filters).toContainEqual({label:"Au mois",value:"2026-09"});expect(spec.sheets[0].rows.map(r=>r[0])).toEqual(["2026-08","2026-09"]);
 });
 it("prend la première valeur des paramètres répétés, comme les pages de listes",async()=>{
  const query=new URLSearchParams({vue:"mois",societe:COMPANY});query.append("mois","2026-08");query.append("mois","2026-09");const document=await loadCollaboratorExport("fiction",query);expect(document.spec.filters).toContainEqual({label:"Mois",value:"2026-08"});
 });
});
