// Adresse liée à la société affichée : la pagination est conservée pour le retour, jamais appliquée au document.
export const COLLAB_EXPORT_VIEWS = ["fiche", "tree", "mois", "annee", "rubrique", "pointage", "pivot", "mouvements"] as const;
export type CollaboratorExportView = typeof COLLAB_EXPORT_VIEWS[number];
export const isCollaboratorExportView = (value: string): value is CollaboratorExportView => COLLAB_EXPORT_VIEWS.includes(value as CollaboratorExportView);
export function collaboratorExportLinks(slug: string, pathname: string, search: string, companyId: string) {
  const base = `/e/${slug}/studio-rh/collaborateurs`;
  const suffix = pathname === base || pathname === `${base}/` ? "mois" : pathname.slice(base.length + 1);
  if (!pathname.startsWith(base) || !isCollaboratorExportView(suffix)) return null;
  const params = new URLSearchParams(search);
  params.set("societe", companyId); params.set("vue", suffix);
  return { excel: `${base}/export?${params}`, pdf: `${base}/print?${params}` };
}
export function collaboratorReturnHref(slug: string, view: CollaboratorExportView, params: URLSearchParams, companyId: string) {
  const search = new URLSearchParams(params); search.delete("vue"); search.delete("detail"); search.set("societe", companyId);
  return `/e/${slug}/studio-rh/collaborateurs${view === "mois" ? "" : `/${view}`}?${search}`;
}
export function collaboratorExportAccess(role: string, requestedCompany: string, selectedCompany: string | null | undefined, detail: string) {
  if (!requestedCompany || !selectedCompany || requestedCompany !== selectedCompany) return { status: 400, reason: "La société de l’export ne correspond pas à la société sélectionnée. Revenez à la vue et relancez l’export." };
  if (detail && detail !== "0" && detail !== "1") return { status: 400, reason: "Choix de détail invalide." };
  if (detail === "1" && role !== "admin" && role !== "editor") return { status: 403, reason: "Le détail nominatif de paie est réservé aux administrateurs et éditeurs." };
  return null;
}
