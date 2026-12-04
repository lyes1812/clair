"use client";
import { useActionState } from "react";
import { LIBRARY_THEMES, type LibraryConvention, type LibraryReference } from "@/lib/croisee/library";
import { archiveLibraryReferenceAction, saveLibraryConventionAction, saveLibraryReferenceAction, toggleLibraryFavoriteAction, type LibraryFormState } from "./library-actions";
const Feedback = ({ state }: { state: LibraryFormState }) => <>{state?.error && <p className="error" role="alert">{state.error}</p>}{state?.ok && <p role="status">{state.ok}</p>}</>;
export function LibraryReferenceForm({ slug, companyId, revision, row }: { slug: string; companyId: string; revision: number; row?: LibraryReference }) {
  const [state, action, pending] = useActionState(saveLibraryReferenceAction.bind(null, slug, companyId, revision, row?.id ?? null), undefined);
  return <div className="cx-library-edit"><form key={revision} action={action} className="cx-library-form" data-testid={row ? "cx-library-edit-form" : "cx-library-add-form"}>
    <label>Titre<input className="input" name="title" maxLength={200} required defaultValue={row?.title ?? ""} /></label>
    <label>Thème<select className="select" name="theme" defaultValue={row?.theme ?? "contrats"}>{LIBRARY_THEMES.map(theme => <option value={theme.id} key={theme.id}>{theme.label}</option>)}</select></label>
    <label className="cx-library-wide">Référence du texte<input className="input" name="reference" maxLength={300} required defaultValue={row?.reference ?? ""} placeholder="Article, texte ou identifiant du document" /></label>
    <label className="cx-library-wide">Lien officiel HTTPS<input className="input" type="url" name="url" maxLength={2000} required defaultValue={row?.url ?? ""} /></label>
    <label>Date de version, si connue<input className="input" type="date" name="versionDate" defaultValue={row?.versionDate ?? ""} /></label>
    <label>Date de lecture déclarée<input className="input" type="date" name="readDate" required defaultValue={row?.readDate ?? ""} /></label>
    <label className="cx-library-wide">Note de travail<textarea className="input" name="note" rows={3} maxLength={3000} defaultValue={row?.note ?? ""} /><small className="desc">Note saisie ; conserve les informations nominatives dans leur source.</small></label>
    <button className="btn primary" disabled={pending}>{pending ? "Enregistrement…" : row ? "Enregistrer la référence" : "Ajouter la référence"}</button>
  </form><Feedback state={pending ? undefined : state} /></div>;
}
export function LibraryConventionForm({ slug, companyId, revision, convention }: { slug: string; companyId: string; revision: number; convention: LibraryConvention }) {
  const [state, action, pending] = useActionState(saveLibraryConventionAction.bind(null, slug, companyId, revision), undefined);
  return <div className="cx-library-edit"><form key={revision} action={action} className="cx-library-form" data-testid="cx-library-convention-form">
    <label>IDCC déclaré<input className="input" name="idcc" pattern="[0-9]{4}" inputMode="numeric" maxLength={4} defaultValue={convention.idcc ?? ""} placeholder="Quatre chiffres" /></label>
    <label>Intitulé déclaré<input className="input" name="title" maxLength={200} defaultValue={convention.title} /></label>
    <label className="cx-library-wide">Source de la déclaration<input className="input" name="source" maxLength={500} defaultValue={convention.source} placeholder="Référence du justificatif de la société" /></label>
    <label>Date de lecture<input className="input" type="date" name="readDate" defaultValue={convention.readDate ?? ""} /></label>
    <label className="cx-library-wide">Note<textarea className="input" name="note" rows={2} maxLength={2000} defaultValue={convention.note} /></label>
    <p className="desc cx-library-wide">Laisse tous les champs vides pour retirer la déclaration. Aucune convention n’est attribuée depuis le nom, l’activité ou l’effectif de la société.</p>
    <button className="btn primary" disabled={pending}>{pending ? "Enregistrement…" : "Enregistrer la déclaration"}</button>
  </form><Feedback state={pending ? undefined : state} /></div>;
}
export function LibraryArchiveForm({ slug, companyId, revision, row }: { slug: string; companyId: string; revision: number; row: LibraryReference }) {
  const [state, action, pending] = useActionState(archiveLibraryReferenceAction.bind(null, slug, companyId, revision, row.id), undefined);
  return <div className="cx-library-edit"><form key={revision} action={action} data-testid="cx-library-archive-form"><input type="hidden" name="archive" value={row.archived ? "0" : "1"} /><button className="btn" disabled={pending}>{pending ? "Enregistrement…" : row.archived ? "Restaurer la référence" : "Archiver la référence"}</button></form><Feedback state={pending ? undefined : state} /></div>;
}
export function LibraryFavoriteForm({ slug, companyId, revision, referenceId, active }: { slug: string; companyId: string; revision: number; referenceId: string; active: boolean }) {
  const [state, action, pending] = useActionState(toggleLibraryFavoriteAction.bind(null, slug, companyId, revision, referenceId), undefined);
  return <div className="cx-library-edit"><form key={revision} action={action} data-testid="cx-library-favorite-form"><button className="btn" aria-pressed={active} disabled={pending}>{pending ? "Enregistrement…" : active ? "Retirer de mes favoris" : "Ajouter à mes favoris"}</button></form><Feedback state={pending ? undefined : state} /></div>;
}
