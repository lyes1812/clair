"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { ExportMenu } from "@/components/ExportMenu";
import { collaboratorExportLinks } from "@/lib/rh/collaborator-export-address";
export function CollaboratorExportActions({ slug, companyId }: { slug: string; companyId: string }) {
 const links = collaboratorExportLinks(slug, usePathname(), useSearchParams().toString(), companyId);
 if (!links) return null;
 return <ExportMenu testid="collaborateurs-export" options={[
  {label:"Excel (.xlsx)",href:links.excel,testid:"collaborateurs-export-excel"},
  {label:"Préparer le PDF",href:links.pdf,testid:"collaborateurs-export-pdf"},
 ]}/>;
}
