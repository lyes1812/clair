"use client";
import { useActionState } from "react";
import { indicatorDefinitions, REGIME_LABELS, type EqualityCampaign } from "@/lib/reporting/equality";
import { saveEqualityAction } from "./equality-actions";

export function EqualityForm({ slug, companyId, revision, campaign, year }: { slug: string; companyId: string; revision: number; campaign?: EqualityCampaign; year: number }) {
  const [state, action, pending] = useActionState(saveEqualityAction.bind(null, slug, companyId, revision, campaign?.id ?? null), undefined);
  const suffix = campaign?.id ?? "new";
  return <form action={action} className="equality-form rs-screen-only" data-testid={campaign ? "equality-edit" : "equality-create"}>
    <div className="equality-form-grid">
      <label>Premier mois<input className="input" type="month" name="from" required defaultValue={campaign?.from ?? `${year}-01`} /></label>
      <label>Dernier mois<input className="input" type="month" name="to" required defaultValue={campaign?.to ?? `${year}-12`} /></label>
      <label>Régime déclaré<select className="select" name="regime" defaultValue={campaign?.regime ?? "undetermined"}>{Object.entries(REGIME_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>Motif / référence du périmètre<textarea className="input" name="applicabilityReason" maxLength={1500} defaultValue={campaign?.applicabilityReason ?? ""} /></label>
    </div>
    {campaign && <>
      <h3>Résultats calculés dans Égapro</h3>
      {indicatorDefinitions(campaign.regime).map(definition => {
        const row = campaign.indicators[definition.id]; const prefix = definition.id;
        return <fieldset className="equality-indicator" key={`${suffix}-${prefix}`}><legend>{definition.label} · {definition.maximum} points</legend><div className="equality-form-grid">
          <label>Statut<select className="select" name={`${prefix}-status`} defaultValue={row.status}><option value="missing">À renseigner</option><option value="entered">Résultat saisi</option><option value="not-calculable">Non calculable · motif réglementaire renseigné</option></select></label>
          <label>Points obtenus<select className="select" name={`${prefix}-points`} defaultValue={row.points === null ? "" : String(row.points)}><option value="">n.d. — non renseignés</option>{definition.points.map(points => <option key={points} value={points}>{points}</option>)}</select></label>
          <label>Valeur du résultat (facultatif)<input className="input" name={`${prefix}-value`} maxLength={200} defaultValue={row.value} /></label>
          <label>Référence du résultat<input className="input" name={`${prefix}-source`} maxLength={500} defaultValue={row.source} /></label>
          <label>Date du document<input className="input" type="date" name={`${prefix}-sourceDate`} defaultValue={row.sourceDate ?? ""} /></label>
          <label>Motif de non-calculabilité<textarea className="input" name={`${prefix}-reason`} maxLength={1500} defaultValue={row.reason} /></label>
        </div></fieldset>;
      })}
      <div className="equality-form-grid">
        <label>Note globale reprise d’Égapro<input className="input" type="number" min={0} max={100} step={1} name="score" defaultValue={campaign.score ?? ""} /></label>
        <label>Référence Égapro / justificatif<input className="input" name="scoreSource" maxLength={500} defaultValue={campaign.scoreSource} /></label>
        <label>État du dossier<select className="select" name="status" defaultValue={campaign.status}><option value="preparing">En préparation</option><option value="ready">Prêt · contrôles de saisie effectués</option><option value="declared">Déclaration Égapro renseignée</option></select></label>
        <label>Date de déclaration renseignée<input className="input" type="date" name="declarationDate" defaultValue={campaign.declarationDate ?? ""} /></label>
      </div>
    </>}
    {state?.error && <p className="error" role="alert">{state.error}</p>}
    <button className="btn primary" disabled={pending}>{pending ? "Enregistrement…" : campaign ? "Enregistrer les résultats" : "Créer la période"}</button>
  </form>;
}
