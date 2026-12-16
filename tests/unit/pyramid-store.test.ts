import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool } from "@/db/client";
import { organization, workspaceEvent } from "@/db/schema";
import { withCompanyScope, withWorkspace } from "@/db/workspace-scope";
import { createCompany, listCompanies } from "@/lib/companies";
import { applicableBirthDates, demographyIdentity, getDemography, updateDemography } from "@/lib/rh/demography-store";
import { DemographyError, type DemographyEntry } from "@/lib/rh/pyramid";
import type { PersonDraft } from "@/lib/rh/referential/types";
const W=`test-pyramid-${randomUUID()}`; let A:string,B:string;
const actor=null as unknown as string;
const person={personKey:"payfit:shared",externalId:"shared",identifierKind:"payfit",siren:null} as PersonDraft;
const entry=(birthDate:string):DemographyEntry=>({source:"payfit",personKey:person.personKey,identity:demographyIdentity(person),birthDate,sourceLabel:"Pièce RH fictive"});
const scoped=<T>(id:string,fn:()=>Promise<T>)=>withCompanyScope(W,id,fn);
beforeAll(async()=>{await db.insert(organization).values({id:W,name:"Pyramide fictive",slug:W,createdAt:new Date()});A=(await listCompanies(W))[0].id;B=(await createCompany(W,actor,{name:"Pyramide B fictive"})).id;});
afterAll(async()=>{await db.delete(organization).where(eq(organization.id,W));await pool.end();});
describe("compléments de naissance par société",()=>{
 it("sépare les compléments A et B malgré une même clé brute",async()=>{
  await scoped(A,()=>updateDemography(W,actor,0,"payfit",[entry("1990-01-01")],false));
  expect((await scoped(B,()=>getDemography(W))).entries).toEqual([]);
  await scoped(B,()=>updateDemography(W,actor,0,"payfit",[entry("2000-01-01")],false));
  expect((await scoped(A,()=>getDemography(W))).entries[0].birthDate).toBe("1990-01-01");
  expect((await scoped(B,()=>getDemography(W))).entries[0].birthDate).toBe("2000-01-01");
 });
 it("refuse une révision périmée et ne réécrit pas le complément",async()=>{
  await expect(scoped(A,()=>updateDemography(W,actor,0,"payfit",[entry("1980-01-01")],false))).rejects.toBeInstanceOf(DemographyError);
  expect((await scoped(A,()=>getDemography(W))).revision).toBe(1);
 });
 it("n'applique pas un complément à une identité ou une source différente",()=>{
  expect(applicableBirthDates([entry("1990-01-01")],"payfit",[person]).get(person.personKey)).toBe("1990-01-01");
  expect(applicableBirthDates([entry("1990-01-01")],"dsn",[person]).size).toBe(0);
  expect(applicableBirthDates([entry("1990-01-01")],"payfit",[{...person,externalId:"changed"}]).size).toBe(0);
  expect(applicableBirthDates([entry("1990-01-01")],"payfit",[]).size).toBe(0);
 });
 it("refuse une lecture ancienne ou étrangère sous le verrou de référence",async()=>{
  await expect(scoped(A,()=>updateDemography(W,actor,1,"payfit",[entry("1980-01-01")],false,randomUUID()))).rejects.toBeInstanceOf(DemographyError);
  expect((await scoped(A,()=>getDemography(W))).revision).toBe(1);
 });
 it("retire une date de A sans toucher B ni remplacer les autres sources",async()=>{
  await scoped(A,()=>updateDemography(W,actor,1,"payfit",[],false,undefined,[person.personKey]));
  expect((await scoped(A,()=>getDemography(W))).entries).toEqual([]);
  expect((await scoped(B,()=>getDemography(W))).entries[0].birthDate).toBe("2000-01-01");
 });
 it("journalise uniquement des compteurs, jamais date, identité ou source documentaire",async()=>{
  const rows=await scoped(A,()=>withWorkspace(W,tx=>tx.select({detail:workspaceEvent.detail}).from(workspaceEvent)));
  const logs=JSON.stringify(rows);
  expect(logs).toContain('changedCount');for(const privateValue of ["1990-01-01","shared","Pièce RH fictive",demographyIdentity(person)])expect(logs).not.toContain(privateValue);
 });
});
