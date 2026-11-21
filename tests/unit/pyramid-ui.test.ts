import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("@/components/charts",()=>({BarChart:()=>createElement("div",{"data-testid":"pyramid-chart"},"Histogramme agrégé")}));
vi.mock("@/app/e/[slug]/studio-rh/reporting-social/PrintAction",()=>({PrintAction:()=>createElement("button",{},"PDF")}));
import { PyramidView } from "@/app/e/[slug]/studio-rh/kpi/PyramidView";
import type { PyramidData } from "@/app/e/[slug]/studio-rh/kpi/pyramid-data";
const data=()=>({month:"2026-09",months:["2026-09"],mode:"age",width:5,nature:"",establishment:"",notices:[],exportHref:"/e/f/kpi/pyramid-export?societe=A",ctx:{collab:{chosen:"payfit",natures:{codes:["01"]},establishments:[],workspace:{company:{id:"A"}}}},demography:{revision:1,entries:[{birthDate:"1990-01-01",personKey:"payfit:private",sourceLabel:"PRIVATE_DOC"}]},model:{kind:"partial",mode:"age",date:"2026-09-30",reason:"Date de naissance absente",unit:"personnes",population:2,classified:0,missing:2,withoutPerson:0,lowerBound:false,bands:[{key:"30",label:"30 à 34 ans",count:null}],notices:[]}} as unknown as PyramidData);
describe("pyramide agrégée et données absentes",()=>{
 it("ne transmet pas de dates de naissance ou d'identifiants à l'affichage agrégé",()=>{const html=renderToStaticMarkup(createElement(PyramidView,{slug:"f",data:data()}));for(const value of["1990-01-01","payfit:private","PRIVATE_DOC"])expect(html).not.toContain(value);expect(html).toContain('name="societe"');expect(html).toContain('value="A"');});
 it("n'invente pas un histogramme vide pour une population entièrement non renseignée",()=>{const html=renderToStaticMarkup(createElement(PyramidView,{slug:"f",data:data()}));expect(html).toContain('data-testid="pyramid-no-dates"');expect(html).not.toContain('data-testid="pyramid-chart"');expect(html).toContain('n.d.');});
 it("présente un graphique uniquement pour des valeurs classées",()=>{const d=data();d.model.classified=1;d.model.missing=1;d.model.bands[0].count=1;const html=renderToStaticMarkup(createElement(PyramidView,{slug:"f",data:d}));expect(html).toContain('data-testid="pyramid-chart"');expect(html).toContain("Répartition partielle");});
});
