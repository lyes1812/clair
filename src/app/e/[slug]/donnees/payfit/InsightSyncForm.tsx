"use client";

import { useActionState } from "react";
import { completePayfitInsights } from "./insight-actions";

export function InsightSyncForm({ slug, companyId, revision }: { slug: string; companyId: string; revision: number }) {
  const [state, action, pending] = useActionState(completePayfitInsights.bind(null, slug, companyId, revision), undefined);
  return <form action={action} data-testid="payfit-insights-launch">
    {state?.error && <p className="error" role="alert">{state.error}</p>}
    {state?.ok && <p className="notice" role="status">{state.ok}</p>}
    <button className="btn primary" type="submit" disabled={pending}>{pending ? "Lecture RH…" : "Compléter les données RH"}</button>
  </form>;
}
