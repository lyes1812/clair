import { newEqualityCampaign, type EqualityCampaign } from "@/lib/reporting/equality";
import { emptyCalculationInput, type EqualityCalculationInput } from "@/lib/reporting/equality-calculation";
export const CALC_COMPANY_A = "10000000-0000-4000-8000-000000000001";
export const CALC_COMPANY_B = "10000000-0000-4000-8000-000000000002";
export const CALC_CAMPAIGN = "20000000-0000-4000-8000-000000000001";
export const CALC_SOURCE = "Dossier annuel fictif ÉQTP";
export function calculationFixture(): EqualityCalculationInput {
  const input=emptyCalculationInput("50-250");input.preparedDataConfirmed=true;input.population={women:10,men:10};
  input.pay={grouping:"csp",cseConsulted:null,groups:[{category:"ouvriers",ageBand:"30-39",women:10,men:10,womenTotalCents:45000000,menTotalCents:50000000}],fallbackCspGroups:[]};
  input.raisesSmall={periodMonths:12,womenIncreased:5,menIncreased:5};input.maternity={eligibleReturns:2,increasedReturns:2};input.topTen={women:5,men:5,selectionReviewed:true};return input;
}
export function calculationCampaign(): EqualityCampaign {
  return {...newEqualityCampaign(CALC_CAMPAIGN,"2025-01","2025-12","50-250"),calculation:calculationFixture(),calculationSource:CALC_SOURCE,calculationDate:"2026-01-20"};
}
export function calculationForm(): FormData {
  const f=new FormData();for(const [key,value]of Object.entries({preparedDataConfirmed:"on",populationWomen:"10",populationMen:"10",grouping:"csp",cseConsulted:"",'pay-count':"1",'fallback-count':"0",'pay-0-category':"ouvriers",'pay-0-ageBand':"30-39",'pay-0-women':"10",'pay-0-men':"10",'pay-0-womenTotal':"450000,00",'pay-0-menTotal':"500000,00",raisesPeriod:"12",raisesWomen:"5",raisesMen:"5",maternityEligible:"2",maternityIncreased:"2",topWomen:"5",topMen:"5",selectionReviewed:"on",calculationSource:CALC_SOURCE,calculationDate:"2026-01-20"}))f.set(key,value);return f;
}
export const CALC_CSV_HEADER="societe;debut;fin;jeu;categorie;age;effectifF;effectifH;remunerationF;remunerationH;source";
export function calculationCsv(company=CALC_COMPANY_A):string{return `${CALC_CSV_HEADER}\n${company};2025-01;2025-12;principal;ouvriers;30-39;10;10;450000,00;500000,00;${CALC_SOURCE}\n`;}
