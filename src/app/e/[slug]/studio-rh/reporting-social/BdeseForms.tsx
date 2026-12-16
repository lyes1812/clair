"use client";

import { useActionState } from "react";
import { BDESE_CHAPTERS, BDESE_REGIMES, BDESE_STATUSES, bdeseHorizon, type BdeseChapter, type BdeseDossier, type BdeseRow } from "@/lib/reporting/bdese";
import { deleteBdeseRowAction, saveBdeseRowAction, saveBdeseScopeAction, type BdeseFormState } from "./bdese-actions";
const Feedback = ({ state }: { state: BdeseFormState }) => <>{state?.error && <p role="alert" className="error">{state.error}</p>}{state?.ok && <p role="status">{state.ok}</p>}</>;
export function BdeseScopeForm({ slug, companyId, dossier, revision }: { slug: string; companyId: string; dossier: BdeseDossier; revision: number }) {
  const [state, action, pending] = useActionState(saveBdeseScopeAction.bind(null, slug, companyId, dossier.year), undefined);
  return <><form key={revision} action={action} className="bdese-form" data-testid="bdese-scope-form">
    <input type="hidden" name="revision" value={revision} />
    <label className="field-row"><span>Cadre applicable</span><select className="select" name="regime" defaultValue={dossier.regime}>{BDESE_REGIMES.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}</select></label>
    <label className="field-row"><span>Référence de l’accord, si retenu</span><input className="input" name="agreementReference" maxLength={500} defaultValue={dossier.agreementReference} /></label>
    <div className="bdese-form-footer"><button className="btn primary" disabled={pending}>{pending ? "Enregistrement…" : "Enregistrer le cadre"}</button></div>
  </form><Feedback state={pending ? undefined : state} /></>;
}
export function BdeseRowForm({ slug, companyId, referenceYear, revision, chapter, row }: { slug: string; companyId: string; referenceYear: number; revision: number; chapter: BdeseChapter; row?: BdeseRow }) {
  const [state, action, pending] = useActionState(saveBdeseRowAction.bind(null, slug, companyId, referenceYear, row?.id ?? null), undefined);
  return <><form key={revision} action={action} className="bdese-form bdese-row-form" data-testid={row ? "bdese-edit-form" : "bdese-add-form"}>
    <input type="hidden" name="revision" value={revision} />
    <label className="field-row"><span>Chapitre</span><select className="select" name="chapter" defaultValue={row?.chapter ?? chapter}>{BDESE_CHAPTERS.map(c => <option key={c.id} value={c.id}>{c.id} · {c.label}</option>)}</select></label>
    <label className="field-row"><span>Année de l’information</span><select className="select" name="rowYear" defaultValue={row?.year ?? referenceYear}>{bdeseHorizon(referenceYear).map(year => <option key={year} value={year}>{year}{year > referenceYear ? " · perspective" : ""}</option>)}</select></label>
    <label className="field-row bdese-span"><span>Libellé de l’information ou du document</span><input className="input" name="title" maxLength={160} defaultValue={row?.title} required /></label>
    <label className="field-row"><span>Origine</span><select className="select" name="origin" defaultValue={row?.origin ?? "saisie"}><option value="saisie">Saisie observée</option><option value="perspective">Perspective saisie</option></select></label>
    <label className="field-row"><span>Statut</span><select className="select" name="status" defaultValue={row?.status ?? "review"}>{BDESE_STATUSES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
    <label className="field-row bdese-span"><span>Valeur ou description</span><textarea className="input" name="value" rows={3} maxLength={3000} defaultValue={row?.value ?? ""} /><small className="desc">Vide : n.d. Conserve les informations nominatives dans leur source.</small></label>
    <label className="field-row"><span>Unité, si nécessaire</span><input className="input" name="unit" maxLength={80} defaultValue={row?.unit} placeholder="€, personnes, tonnes…" /></label>
    <label className="field-row"><span>Date de la source</span><input className="input" name="sourceDate" type="date" defaultValue={row?.sourceDate ?? ""} /></label>
    <label className="field-row bdese-span"><span>Référence de source, document ou lien</span><input className="input" name="source" maxLength={500} defaultValue={row?.source} /><small className="desc">Référence textuelle ; le fichier reste dans son emplacement d’origine.</small></label>
    <label className="field-row bdese-span"><span>Commentaire ou motif de non-applicabilité</span><textarea className="input" name="comment" rows={2} maxLength={2000} defaultValue={row?.comment} /></label>
    <div className="bdese-form-footer"><button className="btn primary" disabled={pending}>{pending ? "Enregistrement…" : row ? "Enregistrer l’information" : "Ajouter l’information"}</button></div>
  </form><Feedback state={pending ? undefined : state} /></>;
}
export function BdeseDeleteForm({ slug, companyId, referenceYear, revision, rowId }: { slug: string; companyId: string; referenceYear: number; revision: number; rowId: string }) {
  const [state, action, pending] = useActionState(deleteBdeseRowAction.bind(null, slug, companyId, referenceYear, rowId), undefined);
  return <><form key={revision} action={action} className="bdese-delete" data-testid="bdese-delete-form" onSubmit={event => { if (!window.confirm("Retirer cette information du dossier ? Cette action ne retire pas le document source.")) event.preventDefault(); }}>
    <input type="hidden" name="revision" value={revision} /><button className="btn" disabled={pending}>{pending ? "Retrait…" : "Retirer du dossier"}</button>
  </form><Feedback state={pending ? undefined : state} /></>;
}
