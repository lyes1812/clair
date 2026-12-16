import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe,expect,it,vi } from "vitest";
import { CALC_COMPANY_A,calculationCampaign } from "./equality-calculation-fixture";
vi.mock("@/app/e/[slug]/studio-rh/reporting-social/EqualityCalculationForms",()=>({EqualityCalculationForms:()=>createElement("form",{"data-testid":"full-calculation-editor"},"Compléments agrégés")}));
vi.mock("@/app/e/[slug]/studio-rh/reporting-social/PrintAction",()=>({PrintAction:()=>createElement("button",{},"PDF")}));
import { EqualityCalculationPanel } from "@/app/e/[slug]/studio-rh/reporting-social/EqualityCalculationPanel";
const render=(campaign=calculationCampaign(),editor=false)=>renderToStaticMarkup(createElement(EqualityCalculationPanel,{slug:"f",companyId:CALC_COMPANY_A,revision:2,campaign,editor,workspaceName:"Société fictive A"}));
describe("Index : panneau de calcul distinct des résultats externes",()=>{
 it("affiche le résultat calculé et non la note Égapro documentée",()=>{const campaign={...calculationCampaign(),score:77,scoreSource:"Égapro fictif"};const html=render(campaign);expect(html).toContain("95 / 100");expect(html).not.toContain("77 / 100");expect(html).toContain("5,0");expect(html).toContain("Société fictive A");});
 it("garde des inconnus à compléter quand aucun complément n'a été enregistré",()=>{const html=render({...calculationCampaign(),calculation:null,calculationSource:"",calculationDate:null});expect(html).toContain("Aucun complément enregistré");expect(html).toContain("À compléter");expect(html).toContain("n.d.");expect(html).not.toContain("0 / 100");});
 it("réserve les formulaires aux éditeurs et conserve la société dans les liens d'export",()=>{expect(render()).not.toContain('data-testid="full-calculation-editor"');expect(render(calculationCampaign(),true)).toContain('data-testid="full-calculation-editor"');expect(render()).toContain(`societe=${CALC_COMPANY_A}`);});
 it("ne calcule pas un dossier non assujetti ou sans régime déterminé",()=>{for(const regime of["undetermined","not-subject"] as const){const html=render({...calculationCampaign(),regime,calculation:null});expect(html).not.toContain('data-testid="equality-calculated-score"');expect(html).not.toContain("95 / 100");}});
 it("traduit les groupes en français et expose le poids exact de la pondération",()=>{const html=render();expect(html).toContain("Ouvriers · 30 à 39 ans");expect(html).toContain("20/20");expect(html).not.toContain("ouvriers · 30-39");});
});
