import "@/styles/collaborateurs.css";
import "@/styles/collaborateurs-exploration.css";
import { notFound } from "next/navigation";
import { CollabHeader } from "../components";
import { ExplorationView } from "../ExplorationView";
import { loadExplorationData, MODES, type Mode } from "../exploration-data";
export const dynamic = "force-dynamic";
export default async function CollabExplorationPage({params,searchParams}:{params:Promise<{slug:string;vue:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}) {
 const {slug,vue}=await params;
 if(!MODES.includes(vue as Mode)) notFound();
 const result=await loadExplorationData(slug,vue as Mode,await searchParams);
 const {ctx,mode,notices,...view}=result;
 return <CollabHeader ctx={ctx} tab={mode} notices={notices}>{(result.payroll || result.exploration) && <ExplorationView slug={slug} mode={mode} {...view} showVigilance={!ctx.data}/>}</CollabHeader>;
}
