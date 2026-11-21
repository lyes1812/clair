import { beforeEach, describe, expect, it, vi } from "vitest";
const A="10000000-0000-4000-8000-000000000001",B="10000000-0000-4000-8000-000000000002";
const mocks=vi.hoisted(()=>({require:vi.fn(),load:vi.fn(),update:vi.fn(),revalidate:vi.fn()}));
vi.mock("next/cache",()=>({revalidatePath:mocks.revalidate}));
vi.mock("@/lib/workspace",()=>({requireWorkspace:mocks.require}));
vi.mock("@/lib/rh/view",()=>({loadCollabContext:mocks.load}));
vi.mock("@/lib/rh/demography-store",()=>({updateDemography:mocks.update,demographyIdentity:()=>"a".repeat(64)}));
import { savePyramidBirths } from "@/app/e/[slug]/studio-rh/kpi/pyramid-actions";
const form=()=>{const f=new FormData();f.set("personKey","payfit:shared");f.set("birthDate","1990-01-01");f.set("sourceLabel","Dossier RH fictif");return f;};
beforeEach(()=>{vi.clearAllMocks();mocks.require.mockResolvedValue({workspace:{id:"w",company:{id:A},role:"editor"},session:{user:{id:"u"}}});mocks.load.mockResolvedValue({chosen:"payfit",data:{build:{id:"build-a",referenceDate:"2026-09-30"},persons:[{personKey:"payfit:shared"}]}});mocks.update.mockResolvedValue(undefined);});
describe("dates complémentaires : garde serveur et société du formulaire",()=>{
 it("exige le rôle éditeur avant toute lecture et écriture",async()=>{mocks.require.mockRejectedValue(new Error("404"));await expect(savePyramidBirths("fixture",A,"build-a",0,undefined,form())).rejects.toThrow("404");expect(mocks.require).toHaveBeenCalledWith("fixture","editor");expect(mocks.load).not.toHaveBeenCalled();expect(mocks.update).not.toHaveBeenCalled();});
 it("refuse un formulaire A présenté sous la société B, même avec une clé identique",async()=>{mocks.require.mockResolvedValue({workspace:{id:"w",company:{id:B}},session:{user:{id:"u"}}});expect(await savePyramidBirths("fixture",A,"build-a",0,undefined,form())).toHaveProperty("error");expect(mocks.load).not.toHaveBeenCalled();expect(mocks.update).not.toHaveBeenCalled();});
 it("refuse un référentiel remplacé depuis l'ouverture",async()=>{expect(await savePyramidBirths("fixture",A,"old-build",0,undefined,form())).toHaveProperty("error");expect(mocks.update).not.toHaveBeenCalled();});
 it("refuse les personnes étrangères, dates futures et sources absentes",async()=>{for(const [k,v]of[["personKey","payfit:foreign"],["birthDate","2030-01-01"],["sourceLabel",""]]){const f=form();f.set(k,v);expect(await savePyramidBirths("fixture",A,"build-a",0,undefined,f)).toHaveProperty("error");}expect(mocks.update).not.toHaveBeenCalled();});
 it("transmet la révision, l'empreinte et la lecture affichées sans journaliser de valeur",async()=>{const result=await savePyramidBirths("fixture",A,"build-a",2,undefined,form());expect(result).toHaveProperty("ok");expect(mocks.update).toHaveBeenCalledWith("w","u",2,"payfit",[{personKey:"payfit:shared",birthDate:"1990-01-01",sourceLabel:"Dossier RH fictif",source:"payfit",identity:"a".repeat(64)}],false,"build-a");});
 it("un retrait cible uniquement la personne courante de la société et garde la révision",async()=>{const f=form();f.set("operation","remove");await savePyramidBirths("fixture",A,"build-a",2,undefined,f);expect(mocks.update).toHaveBeenCalledWith("w","u",2,"payfit",[],false,"build-a",["payfit:shared"]);});
 it("refuse un import provenant d'une autre société avant l'écriture",async()=>{const f=form();f.set("operation","csv");f.set("csv",`societe;personKey;dateNaissance;source\n${B};payfit:shared;1990-01-01;RH`);expect(await savePyramidBirths("fixture",A,"build-a",0,undefined,f)).toHaveProperty("error");expect(mocks.update).not.toHaveBeenCalled();});
});
