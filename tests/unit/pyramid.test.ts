import { describe, expect, it } from "vitest";
import { completedYears, demographyCsv, parseDemography, pyramidOf } from "@/lib/rh/pyramid";
import type { RhBuildData, PersonDraft, ContractDraft, ContractMonthDraft } from "@/lib/rh/referential/types";
const traced = { fieldsNd: {}, provenance: {} };
const person = (key: string): PersonDraft => ({ ...traced, personKey: key, externalId: key, identifierKind: "payfit", siren: null, establishmentIds: ["E"], familyName: "Fictif", givenNames: key, usageName: null, employeeNumber: null, teamName: null, hasContract: true, firstDeclaredMonth: null, lastDeclaredMonth: null });
const contract = (key: string, p: string | null, start = "2020-09-30"): ContractDraft => ({ ...traced, contractKey: key, externalId: key, personKey: p, establishmentId: "E", startDate: start, endDate: null, endReason: null, endStatus: "none_cdi", nature: "01", statusSource: "ACTIVE", fteAtRead: 1, weeklyHoursAtRead: 35, isFullTimeAtRead: true, modalityAtRead: null, executive: false, firstDeclaredMonth: null, lastDeclaredMonth: null });
const data = (): RhBuildData => ({ build: { source: "payfit", referenceDate: "2026-10-15", presenceFrom: "2026-09", presenceTo: "2026-09", unavailableReason: null }, persons: [person("payfit:p1"), person("payfit:p2"), person("payfit:p3")], contracts: [contract("payfit:c1", "payfit:p1"), contract("payfit:c2", "payfit:p1"), contract("payfit:c3", "payfit:p2", "2025-10-01"), contract("payfit:c4", "payfit:p3", "2010-09-30")], months: [], events: [], coverage: [{ establishmentId: "E", month: "2026-09", presenceStatus: "complete", presenceReason: null, timeStatus: "read", timeReason: null, declarationKeys: [], provenance: {} }], findings: [] });
const opts = { natures: ["01"] };
const A = "10000000-0000-4000-8000-000000000001";
const B = "10000000-0000-4000-8000-000000000002";

describe("pyramide : années calendaires et population de référence", () => {
  it("change d'âge le jour anniversaire, sans arrondi de durée", () => {
    expect(completedYears("1990-09-30", "2026-09-29")).toBe(35);
    expect(completedYears("1990-09-30", "2026-09-30")).toBe(36);
  });
  it("définit explicitement le 29 février hors année bissextile", () => {
    expect(completedYears("2000-02-29", "2025-02-28")).toBe(24);
    expect(completedYears("2000-02-29", "2025-03-01")).toBe(25);
    expect(completedYears("2000-02-29", "2024-02-29")).toBe(24);
  });
  it("refuse une date invalide, absente ou future", () => {
    for (const birth of ["", "1990-02-30", "2026-10-01"]) expect(completedYears(birth, "2026-09-30")).toBeNull();
  });
  it("dédoublonne les personnes et garde les dates absentes hors des barres", () => {
    const m = pyramidOf(data(), "2026-09-30", opts, "age", new Map([["payfit:p1", "1990-09-30"], ["payfit:p2", "2000-10-01"]]));
    expect(m).toMatchObject({ kind: "partial", population: 3, classified: 2, missing: 1, unit: "personnes" });
    expect(m.bands.find(b => b.key === "35")?.count).toBe(1);
    expect(m.bands.find(b => b.key === "25")?.count).toBe(1);
    expect(m.bands.reduce((s,b)=>s+(b.count??0),0)).toBe(2);
  });
  it("n'affiche pas des zéros lorsque toutes les dates manquent", () => {
    const m = pyramidOf(data(), "2026-09-30", opts, "age", new Map());
    expect(m).toMatchObject({ kind: "partial", population: 3, missing: 3, classified: 0 });
    expect(m.bands.every(b => b.count === null)).toBe(true);
  });
  it("compte chaque contrat d'ancienneté, sans ancienneté personne reconstituée", () => {
    const m = pyramidOf(data(), "2026-09-30", opts, "tenure", new Map());
    expect(m).toMatchObject({ kind: "value", population: 4, classified: 4, unit: "contrats" });
    expect(m.bands.map(b=>b.count)).toEqual([1,0,0,2,1]);
  });
  it("traite une population couverte vide comme zéro explicite", () => {
    const m = pyramidOf(data(), "2026-09-30", { natures: ["02"] }, "age", new Map());
    expect(m).toMatchObject({ kind: "value", population: 0, classified: 0, missing: 0 });
    expect(m.bands.every(b=>b.count===0)).toBe(true);
  });
  it("signale les contrats sans personne sans inventer un nombre de personnes", () => {
    const d = data(); d.contracts.push(contract("payfit:no-person", null));
    const m = pyramidOf(d, "2026-09-30", opts, "age", new Map());
    expect(m).toMatchObject({ kind: "partial", population: 3, withoutPerson: 1 });
  });
  it("conserve les gardes de couverture et date de référence", () => {
    const d = data(); d.coverage[0].presenceStatus="incomplete";d.coverage[0].presenceReason="Fraction fictive absente";
    expect(pyramidOf(d,"2026-09-30",opts,"tenure",new Map())).toMatchObject({kind:"nd",reason:"Fraction fictive absente"});
    expect(pyramidOf(data(),"2026-10-31",opts,"age",new Map()).kind).toBe("nd");
    expect(pyramidOf(data(),"date-invalide",opts,"age",new Map()).kind).toBe("nd");
  });
  it("conserve la borne basse PayFit, sans extrapoler les personnes disparues", () => {
    const d=data();d.build.referenceDate="2028-01-01";d.coverage[0].presenceStatus="lower_bound";d.coverage[0].presenceReason="Historique incomplet";
    expect(pyramidOf(d,"2026-09-30",opts,"tenure",new Map())).toMatchObject({kind:"partial",lowerBound:true,population:4});
  });
  it("dédoublonne un contrat DSN déclaré dans deux établissements", () => {
    const d=data();d.build.source="dsn";d.contracts=[d.contracts[0]];
    const row={...traced,contractKey:d.contracts[0].contractKey,month:"2026-09",establishmentId:"E",presenceBasis:"declared",presentAnyDay:true,presentMonthEnd:true,nature:"01",referenceQuota:null,contractQuota:null,quotaUnit:null,modality:null,paidTime:null,workedTime:null,timeUnit:null,paymentCount:null,flags:[]} as ContractMonthDraft;
    d.months=[row,{...row,establishmentId:"F"}];d.coverage.push({...d.coverage[0],establishmentId:"F"});
    expect(pyramidOf(d,"2026-09-30",opts,"tenure",new Map()).population).toBe(1);
  });
  it("respecte les bornes exactes des tranches de 10 ans", () => {
    const m=pyramidOf(data(),"2026-09-30",opts,"age",new Map([["payfit:p1","1996-09-30"],["payfit:p2","1926-09-30"],["payfit:p3","2006-10-01"]]),10);
    expect(m.bands.find(b=>b.key==="30")?.count).toBe(1);expect(m.bands.find(b=>b.key==="10")?.count).toBe(1);expect(m.bands.find(b=>b.key==="100")?.count).toBe(1);
  });
});

describe("CSV de compléments : société explicite et dates sourcées", () => {
  const header="societe;personKey;dateNaissance;source";
  it("lit BOM, CRLF, sources avec guillemets et séparateurs",()=>{
    expect(demographyCsv(`\uFEFF${header}\r\n${A};payfit:p1;1990-01-01;"RH; vérifié ""fictif"""\r\n`,A)).toEqual([{personKey:"payfit:p1",birthDate:"1990-01-01",sourceLabel:'RH; vérifié "fictif"'}]);
  });
  it("rejette un fichier de société A dans B même avec la même clé de personne",()=>expect(()=>demographyCsv(`${header}\n${A};payfit:p1;1990-01-01;RH`,B)).toThrow(/société différente/));
  it("ignore uniquement les dates et sources toutes deux vides du modèle",()=>{
    expect(demographyCsv(`${header};collaborateur\n${A};payfit:p1;;;Fictif\n`,A)).toEqual([]);
    expect(()=>demographyCsv(`${header}\n${A};payfit:p1;1990-01-01;`,A)).toThrow();
  });
  it("rejette une source manquante, un doublon, une date impossible ou un CSV mal fermé",()=>{
    for(const csv of [`${header}\n${A};payfit:p1;1990-02-30;RH`,`${header}\n${A};payfit:p1;1990-01-01;RH\n${A};payfit:p1;1990-01-01;RH`,`${header}\n${A};payfit:p1;1990-01-01;"non fermé`])expect(()=>demographyCsv(csv,A)).toThrow();
  });
  it("n'utilise jamais le nom informatif comme clé de rapprochement",()=>expect(demographyCsv(`${header};collaborateur\n${A};payfit:p1;1990-01-01;RH;Autre nom fictif`,A)[0].personKey).toBe("payfit:p1"));
  it("refuse les settings illisibles ou d'une source incohérente",()=>{
    expect(parseDemography({revision:0,entries:[]})).toEqual({revision:0,entries:[]});
    expect(parseDemography({revision:1,entries:[{source:"dsn",personKey:"payfit:p1",identity:"a".repeat(64),birthDate:"1990-01-01",sourceLabel:"RH"}]})).toBeNull();
  });
});
