import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { COLLAB_EXPORT_VIEWS } from "@/lib/rh/collaborator-export-address";
const state=vi.hoisted(()=>({path:"/e/fiction/studio-rh/collaborateurs",search:"mois=2026-09&page=5&taille=10",load:vi.fn(),workspace:vi.fn()}));
vi.mock("@/lib/workspace",()=>({requireWorkspace:(...args:unknown[])=>state.workspace(...args)}));
vi.mock("next/navigation",()=>({usePathname:()=>state.path,useSearchParams:()=>new URLSearchParams(state.search)}));
vi.mock("@/app/e/[slug]/studio-rh/collaborateurs/export-data",()=>({loadCollaboratorExport:(...args:unknown[])=>state.load(...args),CollaboratorExportError:class extends Error{status=400;}}));
import { CollaboratorExportActions } from "@/app/e/[slug]/studio-rh/collaborateurs/CollaboratorExportActions";
import { CollaboratorExportError } from "@/app/e/[slug]/studio-rh/collaborateurs/export-data";
import PrintPage from "@/app/e/[slug]/studio-rh/collaborateurs/print/page";
const COMPANY="10000000-0000-4000-8000-000000000001";
beforeEach(()=>{state.workspace.mockReset().mockResolvedValue({workspace:{company:{id:COMPANY}}});state.load.mockReset();state.search="mois=2026-09&page=5&taille=10";});
describe("Collaborateurs — actions et document PDF",()=>{
 it("conserve dans le retour d’erreur la société validée côté serveur, sans reprendre l’identifiant inconnu de l’adresse",async()=>{
  state.load.mockRejectedValue(new CollaboratorExportError(400,"Société inconnue"));
  const html=renderToStaticMarkup(await PrintPage({params:Promise.resolve({slug:"fiction"}),searchParams:Promise.resolve({societe:"societe-inconnue",vue:"mois"})}));
  expect(state.workspace).toHaveBeenCalledWith("fiction");expect(html).toContain(`href="/e/fiction/studio-rh/collaborateurs?societe=${COMPANY}"`);expect(html).not.toContain("societe-inconnue");
 });

 it.each(COLLAB_EXPORT_VIEWS)("propose Excel et PDF dans %s avec la société et les filtres",view=>{
  state.path=`/e/fiction/studio-rh/collaborateurs${view==="mois"?"":`/${view}`}`;const html=renderToStaticMarkup(createElement(CollaboratorExportActions,{slug:"fiction",companyId:COMPANY}));expect(html).toContain("Excel (.xlsx)");expect(html).toContain("Préparer le PDF");expect(html).toContain(`societe=${COMPANY}`);expect(html).toContain(`vue=${view}`);expect(html).toContain("page=5");
 });
 it("prépare toutes les lignes et les raisons n.d., avec retour et impression accessibles",async()=>{
  state.load.mockResolvedValue({companyId:COMPANY,view:"pointage",backHref:`/e/fiction/studio-rh/collaborateurs/pointage?societe=${COMPANY}&page=5`,spec:{title:"Pointage fictif",workspaceName:"Espace fictif",generatedAt:"2026-10-21T10:00:00Z",filters:[{label:"Société",value:"Société fictive A"}],sheets:[{name:"Temps source",columns:[{header:"Collaborateur",kind:"text"},{header:"Temps",kind:"etp"},{header:"Montant",kind:"eur"}],rows:Array.from({length:51},(_,i)=>[`FICTIF ${i}`,i===0?{nd:"Unité absente"}:{exact:150.125},-12345])}],sources:[{label:"DSN fictive",detail:"Lecture fictive appliquée",syncedAt:null,status:"Appliqué"}],definitions:[{term:"Temps",definition:"Dans l’unité source"}]}});
  const html=renderToStaticMarkup(await PrintPage({params:Promise.resolve({slug:"fiction"}),searchParams:Promise.resolve({societe:COMPANY,vue:"pointage",page:"5"})}));
  expect(html).toContain("12:00");expect(html).toContain("FICTIF 50");expect(html).toContain("n.d. — Unité absente");expect(html).toContain("150,125");expect(html).toContain("−123,45");expect(html).toContain("Société fictive A");expect(html).toContain("Sources et couverture");expect(html).toContain("Définitions");expect(html).toContain("Imprimer / Enregistrer en PDF");expect(html).toContain("page=5");expect(html).not.toContain('data-testid="fiche-pager"');
 });
});
