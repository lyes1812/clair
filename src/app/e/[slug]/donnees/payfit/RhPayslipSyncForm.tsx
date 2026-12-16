"use client";

import { useActionState } from "react";
import { launchRhPayslips, resumeRhPayslips } from "./rh-payslip-actions";

export function RhPayslipSyncForm({ slug, companyId, from, to, maxMonth, running }: { slug: string; companyId: string; from: string; to: string; maxMonth: string; running: boolean }) {
  const [state, action, pending] = useActionState(launchRhPayslips.bind(null, slug, companyId), undefined);
  const [resumeState, resume, resuming] = useActionState(resumeRhPayslips.bind(null, slug, companyId), undefined);
  if (running) return <form action={resume} data-testid="rh-payslip-resume">
    {resumeState?.error && <p className="error" role="alert">{resumeState.error}</p>}
    {resumeState?.ok && <p className="notice" role="status">{resumeState.ok}</p>}
    <button className="btn small" type="submit" disabled={resuming}>{resuming ? "Reprise…" : "Reprendre la lecture des compléments"}</button>
  </form>;
  return <form action={action} className="form" data-testid="rh-payslip-launch">
    {state?.error && <p className="error" role="alert">{state.error}</p>}
    {state?.ok && <p className="notice" role="status">{state.ok}</p>}
    <div className="inline-form dn-fields">
      <div className="field-row dn-narrow"><label htmlFor="rh-payslip-from">Du mois</label><input className="input" id="rh-payslip-from" type="month" name="from" defaultValue={from} max={maxMonth} required /></div>
      <div className="field-row dn-narrow"><label htmlFor="rh-payslip-to">Au mois</label><input className="input" id="rh-payslip-to" type="month" name="to" defaultValue={to} max={maxMonth} required /></div>
      <button className="btn primary" type="submit" disabled={pending}>{pending ? "Lancement…" : "Lire les compléments des bulletins"}</button>
    </div>
  </form>;
}
