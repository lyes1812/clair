import { Money } from "@/components/Money";
import type { LiveNonRecurring, LiveNonRecurringEntry } from "@/lib/payroll/live-non-recurring";
import type { RcPayslipPeriod } from "@/lib/payroll/rc-payslips";

type Props = { live: LiveNonRecurring; rc: RcPayslipPeriod };

const safeAmount = (value: number | null): value is number => value !== null && Number.isSafeInteger(value) && value >= 0;

/** Lire les entrées déjà rapprochées : ne jamais réadditionner déclarations et bulletins. */
function categoryAmount(entries: readonly LiveNonRecurringEntry[]): number | null {
  if (!entries.length || entries.some((entry) => entry.reason !== null || !safeAmount(entry.amount))) return null;
  const total = entries.reduce((sum, entry) => sum + BigInt(entry.amount!), 0n);
  return total > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(total);
}

/** Détail agrégé uniquement : un nominal RC connu ne complète pas le total chargé. */
export function ActualNonRecurringBreakdown({ live, rc }: Props) {
  const rcEntries = live.entries.filter((entry) => entry.kind === "rupture-conventionnelle");
  const overlapEntries = live.entries.filter((entry) => entry.kind === "tuilage");
  const rcAmount = categoryAmount(rcEntries);
  const overlapAmount = categoryAmount(overlapEntries);
  return <div className="ms-non-recurring-breakdown">
    <div data-testid="ms-non-recurring-rc">
      {rcAmount !== null ? <>RC · coût chargé : <Money cents={rcAmount} /></>
        : safeAmount(rc.amountCents) ? <>RC · indemnités : <Money cents={rc.amountCents} /> · hors charges<small>Coût chargé à vérifier</small></>
          : !rcEntries.length && rc.status === "none" ? "Aucune RC identifiée" : "RC : n.d."}
    </div>
    <div data-testid="ms-non-recurring-tuilage">
      {overlapAmount !== null ? <>Tuilages : <Money cents={overlapAmount} />{overlapEntries.some((entry) => entry.estimated) ? " · estimation calendaire" : null}</>
        : !overlapEntries.length ? "Tuilages : aucun identifié" : "Tuilages : n.d."}
    </div>
  </div>;
}
