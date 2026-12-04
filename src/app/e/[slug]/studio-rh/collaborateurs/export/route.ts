import { NextRequest } from "next/server";
import { buildWorkbook } from "@/lib/export/xlsx";
import { xlsxResponse } from "@/lib/export/response";
import { CollaboratorExportError, loadCollaboratorExport } from "../export-data";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(request:NextRequest,{params}:{params:Promise<{slug:string}>}) {
 const {slug}=await params;
 try {
  const document=await loadCollaboratorExport(slug,request.nextUrl.searchParams);
  return xlsxResponse(await buildWorkbook(document.spec),`Clair-Collaborateurs-${document.view}`);
 }catch(error){
  if(error instanceof CollaboratorExportError)return new Response(error.message,{status:error.status,headers:{"content-type":"text/plain; charset=utf-8","cache-control":"no-store"}});
  throw error;
 }
}
