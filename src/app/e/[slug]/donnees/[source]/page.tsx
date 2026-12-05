import "@/styles/donnees.css";
import { notFound } from "next/navigation";
import { GlossaryLink } from "@/components/GlossaryLink";
import { DONNEES_TERMS } from "@/lib/glossary/donnees";
import { dateTimeFmt, PROVIDER_LABELS } from "@/lib/connectors/labels";
import { isProviderId } from "@/lib/connectors/providers";
import { getConnection, listSyncs, sampleRecords, SYNC_STATUS_LABELS, type SyncStatus } from "@/lib/connectors/sync";
import { isMonth } from "@/lib/connectors/months";
import { hasAtLeast } from "@/lib/roles";
import { requireWorkspace } from "@/lib/workspace";
import { disconnectSource } from "../actions";
import { ConnectForm, SyncForm } from "../Forms";
import { Empty, PageHead, Pill, syncTone } from "../ui";
import { getRcPayslipScan } from '@/lib/payroll/rc-payslips-store';
import { RcPayslipForm } from '../RcPayslipForm';
import { AutoRefresh } from '@/components/AutoRefresh';
import { formatMonth } from '@/lib/dates';
import { rcPayslipIssueLabel } from '@/lib/payroll/rc-payslip-issues';
import { loadStoredPayfitInsights, payfitInsightsAvailability, type PayfitInsightsDocument } from "@/lib/rh/payfit-insights-store";
import { InsightSyncForm } from "../payfit/InsightSyncForm";
import { loadRhPayslipScan } from "@/lib/payroll/rh-payslips-store";
import type { RhPayslipScan } from "@/lib/payroll/rh-payslips";
import { RhPayslipSyncForm } from "../payfit/RhPayslipSyncForm";
import { RH_PAYSLIP_ISSUE_LABELS } from "@/lib/payroll/rh-payslip-issues";
import type { RhPayslipCode } from "@/lib/payroll/rh-payslip-parser";

export const dynamic = "force-dynamic";

function monthsAgo(n: number): string {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, 1));
  return d.toISOString().slice(0, 7);
}

const INTRO = {
  payfit: "API PayFit, en lecture seule.",
  pennylane: "API Pennylane, en lecture seule.",
};

type StepState = "done" | "current" | "todo";

export default async function SourcePage({ params }: { params: Promise<{ slug: string; source: string }> }) {
  const { slug, source } = await params;
  if (!isProviderId(source)) notFound();
  const label = PROVIDER_LABELS[source];
  const { workspace } = await requireWorkspace(slug);
  const isAdmin = workspace.role === "admin";
  const canSync = hasAtLeast(workspace.role, "editor");
  const [conn, syncs] = await Promise.all([getConnection(workspace.id, source), listSyncs(workspace.id, source)]);
  const rc = source === 'payfit' ? await getRcPayslipScan(workspace.id) : null;
  let insightDocument: PayfitInsightsDocument | null = null;
  let insightError: string | null = null;
  if (source === "payfit" && conn) {
    try { insightDocument = await loadStoredPayfitInsights(workspace.id); }
    catch { insightError = "Données RH complémentaires indisponibles ou illisibles. Les informations conservées n’ont pas été remplacées."; }
  }
  const currentMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit' }).format(new Date());
  const activeMonths = (syncs.find(s => s.status === 'applied')?.scope as { months?: string[] } | undefined)?.months ?? [];
  const activePayfitSource = source === "payfit" ? syncs.find(s => s.status === "applied") : null;
  let rhPayslips: RhPayslipScan | null = null;
  let rhPayslipError: string | null = null;
  let lastClosedSourceMonth: string | undefined;
  if (source === "payfit" && conn) {
    try { rhPayslips = await loadRhPayslipScan(workspace.id); }
    catch { rhPayslipError = "Les compléments des bulletins sont indisponibles ou illisibles. Les données conservées n’ont pas été remplacées."; }
    if (activePayfitSource) {
      try {
        const statuses = await sampleRecords(workspace.id, activePayfitSource.id, "payroll_status", 120);
        lastClosedSourceMonth = statuses.filter(row => isMonth(row.period) && row.period <= currentMonth && (row.data as { status?: unknown })?.status === "completed").map(row => row.period!).sort().at(-1);
      } catch { /* La lecture lancée contrôlera elle-même la clôture auprès de PayFit. */ }
    }
  }
  const rhPayslipDefaultTo = lastClosedSourceMonth ?? activeMonths.filter(month => isMonth(month) && month < currentMonth).sort().at(-1) ?? monthsAgo(1);
  const earliest = new Date(`${rhPayslipDefaultTo}-01T00:00:00Z`);
  earliest.setUTCMonth(earliest.getUTCMonth() - 23);
  const requestedFrom = ["2025-01", earliest.toISOString().slice(0, 7)].sort().at(-1)!;
  const rhPayslipDefaultFrom = requestedFrom <= rhPayslipDefaultTo ? requestedFrom : rhPayslipDefaultTo;
  const rhPayslipCoverage: { label: string; available: number; review: number }[] = ([
    ["baseSalaryCents", "Salaire de base affiché"], ["overtimeHours4", "Heures supplémentaires · volume"], ["overtimeGrossCents", "Heures supplémentaires · brut"], ["iccpGrossCents", "ICCP · brut"],
    ["cpNBalanceDays4", "Solde CP N · jours"], ["cpN1BalanceDays4", "Solde CP N−1 · jours"], ["rttBalanceDays4", "Solde RTT · jours"], ["seniorityDate", "Date d’ancienneté explicite"],
  ] as const).map(([field, label]) => ({ label, available: rhPayslips?.records.filter(row => row.fields[field].status === "value").length ?? 0, review: rhPayslips?.records.filter(row => row.fields[field].status === "review").length ?? 0 }));
  for (const [key, label] of [["cpN", "CP N · solde imprimé"], ["cpN1", "CP N−1 · solde imprimé"], ["rtt", "RTT · solde imprimé"]] as const) rhPayslipCoverage.push({ label, available: rhPayslips?.records.filter(row => row.counters?.[key].status === "value").length ?? 0, review: rhPayslips?.records.filter(row => row.counters?.[key].status === "review").length ?? 0 });
  rhPayslipCoverage.push({ label: "Ancienneté · durée imprimée", available: rhPayslips?.records.filter(row => row.seniorityDuration?.status === "value").length ?? 0, review: rhPayslips?.records.filter(row => row.seniorityDuration?.status === "review").length ?? 0 });
  const rhPayslipHasValues = rhPayslipCoverage.some(row => row.available > 0);
  const rhPayslipReasons = new Map<RhPayslipCode, number>();
  for (const row of rhPayslips?.records ?? []) for (const field of Object.values(row.fields)) if (field.status === "review") rhPayslipReasons.set(field.code, (rhPayslipReasons.get(field.code) ?? 0) + 1);
  for (const row of rhPayslips?.records ?? []) for (const field of [...Object.values(row.counters ?? {}), ...(row.seniorityDuration ? [row.seniorityDuration] : [])]) if (field.status === "review") rhPayslipReasons.set(field.code, (rhPayslipReasons.get(field.code) ?? 0) + 1);
  const rcIssues = new Map<string, number>();
  for (const issue of rc?.issues ?? []) rcIssues.set(issue.code, (rcIssues.get(issue.code) ?? 0) + issue.count);
  for (const row of rc?.records ?? []) if (row.status === 'review') rcIssues.set(row.code, (rcIssues.get(row.code) ?? 0) + 1);
  const rcIdentified = rc?.records.filter((row) => row.status === 'identified') ?? [];
  for (const row of rcIdentified) if (row.cost?.status === 'review') rcIssues.set(row.cost.code, (rcIssues.get(row.cost.code) ?? 0) + 1);
  const rcCostState = rc?.status === 'running' ? 'Lecture en cours'
    : !rcIdentified.length ? 'Aucune indemnité identifiée'
      : rcIdentified.some((row) => !row.cost) ? 'Nouvelle lecture nécessaire'
        : rcIdentified.every((row) => row.cost?.status === 'value') && rc?.status === 'complete' ? 'Charges propres aux RC isolées' : 'Charges propres aux RC à vérifier';

  // Où en est la source : d'après la connexion et l'historique, rien d'autre.
  const running = syncs.some((s) => s.status === "running");
  const preview = syncs.find((s) => s.status === "preview");
  const applied = syncs.some((s) => s.status === "applied");
  const read = syncs.some((s) => s.status !== "running" && s.status !== "failed");
  const steps: { label: string; state: StepState; note: string }[] = [
    { label: "Connexion", state: conn ? "done" : "current", note: conn ? "Clé vérifiée" : "Clé API à enregistrer" },
    { label: "Lecture", state: !conn ? "todo" : read && !running ? "done" : "current", note: !conn ? "Après la connexion" : running ? "En cours" : read ? "Au moins une lecture faite" : "À lancer" },
    { label: "Aperçu", state: preview ? "current" : read ? "done" : "todo", note: preview ? "À valider" : read ? "Aucun aperçu en attente" : "Après une lecture" },
    { label: "Application", state: applied ? "done" : "todo", note: applied ? "Une lecture est active" : "Aucune lecture appliquée" },
  ];

  return (
    <>
      <PageHead crumbs={[{ label: "Données", href: `/e/${slug}/donnees` }, { label }]} title={label}>
        <p className="desc">{INTRO[source]}<GlossaryLink slug={slug} term={DONNEES_TERMS.lecture} /></p>
      </PageHead>

      <p className="dn-steps-head"><span className="label">Avancement</span><GlossaryLink slug={slug} term={DONNEES_TERMS.etapes} /></p>
      <ol className="dn-steps" aria-label="Avancement de la source" data-testid="dn-steps">
        {steps.map((s, i) => (
          <li key={s.label} data-state={s.state} aria-current={s.state === "current" ? "step" : undefined}>
            <span className="dn-step-no" aria-hidden="true">{s.state === "done" ? "✓" : i + 1}</span>
            <span className="dn-step-text">
              <strong>{s.label}</strong>
              <span className="desc">{s.note}</span>
            </span>
          </li>
        ))}
      </ol>

      {preview && (
        <p className="notice" data-testid="dn-preview-waiting">
          Un aperçu attend une validation (lancé le {dateTimeFmt.format(preview.startedAt)}). <a href={`/e/${slug}/donnees/synchro/${preview.id}`}>Ouvrir l'aperçu</a>
        </p>
      )}

      {source === "payfit" && conn && <section className="panel" id="complements-rh" data-testid="payfit-insights-source">
        <h2>Données RH complémentaires</h2>
        <p className="desc">Complète les données de Masse salariale croisée depuis la photographie RH actuelle de PayFit.</p>
        {insightError && <p className="notice" role="alert">{insightError}</p>}
        {insightDocument?.snapshot ? <>
          <dl className="facts dn-facts" data-testid="payfit-insights-status">
            <div><dt>Dernière lecture RH</dt><dd>{dateTimeFmt.format(new Date(insightDocument.snapshot.readAt))}</dd></div>
            <div><dt>Référence de paie</dt><dd>{insightDocument.snapshot.syncId === syncs.find(row => row.status === "applied")?.id && insightDocument.snapshot.companyId === conn.externalCompanyId ? "Liée à la lecture active" : "À actualiser : la lecture de paie ou la connexion a changé"}</dd></div>
          </dl>
          <details className="ms-read-details" data-testid="payfit-insights-coverage"><summary>Champs disponibles</summary><ul>{payfitInsightsAvailability(insightDocument.snapshot).map(row => <li key={row.label}>{row.label} : {row.available} / {row.total} renseigné(s)</li>)}</ul></details>
        </> : !insightError && <p className="desc">Aucune lecture RH complémentaire enregistrée.</p>}
        {canSync && workspace.company && insightDocument && applied && <InsightSyncForm key={`${workspace.company.id}-${insightDocument.revision}`} slug={slug} companyId={workspace.company.id} revision={insightDocument.revision} />}
        {!applied && <p className="desc">Applique une première lecture PayFit avant de compléter les données RH.</p>}
        <details className="ms-read-details"><summary>Vigilance et provenance · ?</summary><p className="desc">Cette lecture consulte uniquement les collaborateurs et contrats de la société sélectionnée. Elle conserve les champs RH documentés que PayFit fournit ; un champ absent ou invalide reste non disponible. La photographie est datée et ne constitue pas un historique mensuel. Elle ne remplace ni le journal de paie, ni les scans de bulletins RC, ni les compléments saisis.</p></details>
      </section>}

      {source === "payfit" && conn && <section className="panel" id="complements-bulletins" data-testid="rh-payslip-source">
        <h2>Compléments des bulletins</h2>
        <p className="desc">Salaire de base affiché, heures supplémentaires, ICCP, soldes CP/RTT et ancienneté, tels qu’ils figurent sur les bulletins.</p>
        {rhPayslipError && <p className="notice" role="alert">{rhPayslipError}</p>}
        {rhPayslips ? <>
          <dl className="facts dn-facts" data-testid="rh-payslip-progress">
            <div><dt>Statut</dt><dd>{rhPayslips.status === "running" ? "Lecture en cours" : rhPayslips.status === "failed" ? "Lecture interrompue" : !rhPayslipHasValues ? "Aucune donnée complémentaire reconnue" : rhPayslips.status === "partial" ? "Vigilance · lecture partielle" : "Lecture terminée · voir la couverture"}</dd></div>
            <div><dt>Référence de paie</dt><dd>{rhPayslips.payrollSyncId === activePayfitSource?.id && rhPayslips.companyId === conn.externalCompanyId ? "Liée à la lecture active" : "À actualiser : la lecture de paie ou la connexion a changé"}</dd></div>
            <div><dt>Période demandée</dt><dd>{formatMonth(rhPayslips.from)} → {formatMonth(rhPayslips.to)}</dd></div>
            <div><dt>Dernière paie clôturée contrôlée</dt><dd>{rhPayslips.closedMonths.length ? formatMonth([...rhPayslips.closedMonths].sort().at(-1)!) : "n.d."}</dd></div>
            <div><dt>Progression</dt><dd>{rhPayslips.completedCollaborators} / {rhPayslips.totalCollaborators} collaborateurs · {rhPayslips.checkedPayslips} bulletins contrôlés</dd></div>
            <div><dt>Dernier traitement</dt><dd>{dateTimeFmt.format(new Date(rhPayslips.finishedAt ?? rhPayslips.startedAt))}</dd></div>
            <div><dt>Suite</dt><dd><a href={`/e/${slug}/studio-rh/masse-salariale/croisee?chapitre=fixe-variable&annee=${rhPayslips.to.slice(0, 4)}&de=01&a=${rhPayslips.to.slice(5)}${workspace.company ? `&societe=${encodeURIComponent(workspace.company.id)}` : ""}`}>Voir les données dans Masse salariale croisée →</a></dd></div>
          </dl>
          {canSync && <details className="ms-read-details" data-testid="rh-payslip-coverage"><summary>Disponibilité par champ</summary><ul>{rhPayslipCoverage.map(row => <li key={row.label}>{row.label} : {row.available} / {rhPayslips.records.length} bulletin(s) renseigné(s){row.review ? ` · ${row.review} à vérifier` : ""}</li>)}</ul></details>}
        </> : !rhPayslipError && <p className="desc">Aucune lecture complémentaire des bulletins enregistrée.</p>}
        {rhPayslips?.status === "running" && <AutoRefresh everyMs={5000} />}
        {canSync && rhPayslipReasons.size > 0 && <details className="ms-read-details" data-testid="rh-payslip-reasons"><summary>Champs à vérifier · ?</summary><ul>{[...rhPayslipReasons].map(([code, count]) => <li key={code} data-rh-payslip-code={code}>{RH_PAYSLIP_ISSUE_LABELS[code]} · {count} champ(s)</li>)}</ul></details>}
        {rhPayslips?.status === "failed" && <p className="notice">Le traitement n’a pas abouti. Vérifie la connexion PayFit puis relance la lecture des compléments.</p>}
        {canSync && workspace.company && activePayfitSource && !rhPayslipError && <RhPayslipSyncForm key={`${workspace.company.id}-${rhPayslips?.id ?? "none"}`} slug={slug} companyId={workspace.company.id} from={rhPayslips?.from ?? rhPayslipDefaultFrom} to={rhPayslips?.to ?? rhPayslipDefaultTo} maxMonth={currentMonth} running={rhPayslips?.status === "running"} />}
        {!activePayfitSource && <p className="desc">Applique une première lecture PayFit avant de lire les compléments des bulletins.</p>}
        <details className="ms-read-details" data-testid="rh-payslip-vigilance"><summary>Vigilance et provenance · ?</summary><p className="desc">Seuls les mois confirmés clôturés par PayFit sont traités. Une valeur ambiguë ou absente reste « n.d. ». Un salaire de base affiché n’est pas assimilé à un fixe contractuel. Les soldes restent des stocks au mois du bulletin ; une unité absente reste non précisée, sans somme ni conversion. L’ancienneté imprimée en durée n’est pas transformée en date. Aucun motif de sortie, genre ou date de naissance n’est déduit. Les PDF et leur texte ne sont pas conservés ; la paie, les lectures RC et les compléments saisis restent inchangés.</p>{rhPayslips && (rhPayslips.issues.length > 0 || rhPayslips.unavailableMonths.length > 0) && <p className="desc">La couverture est incomplète : certaines lectures ou périodes n’ont pas pu être confirmées. Les tableaux distinguent les valeurs lues et celles restant non disponibles.</p>}</details>
      </section>}

      {source === 'payfit' && conn && <section className="panel" id="indemnites-rc" data-testid="rc-payslip-source">
        <h2>Indemnités de rupture conventionnelle</h2>
        <p className="desc">Lecture des indemnités et contributions patronales propres aux RC sur les bulletins des mois clôturés. Indemnité, charges et coût chargé restent distingués.</p>
        {rc && <dl className="facts dn-facts" data-testid="rc-payslip-progress">
          <div><dt>Statut</dt><dd>{rc.status === 'running' ? 'Lecture en cours' : rc.status === 'complete' ? 'Lecture terminée' : rc.status === 'partial' ? 'Vigilance · lecture partielle' : 'Lecture interrompue'}</dd></div>
          <div data-testid="rc-payslip-cost-progress"><dt>Coût chargé RC</dt><dd>{rcCostState}</dd></div>
          <div><dt>Période demandée</dt><dd>{formatMonth(rc.from)} → {formatMonth(rc.to)}</dd></div>
          <div><dt>Dernière paie clôturée contrôlée</dt><dd>{rc.closedMonths.length ? formatMonth(rc.closedMonths.at(-1)!) : 'n.d.'}</dd></div>
          <div><dt>Progression</dt><dd>{rc.completedCollaborators} / {rc.totalCollaborators} collaborateurs · {rc.checkedPayslips} bulletins contrôlés</dd></div>
          <div><dt>Suite</dt><dd><a href={`/e/${slug}/studio-rh/masse-salariale?annee=${rc.to.slice(0, 4)}&de=01&a=${rc.closedMonths.at(-1)?.slice(5) ?? rc.to.slice(5)}#rc-payslip-details`}>Voir les indemnités dans la synthèse →</a></dd></div>
        </dl>}
        {rc?.status === 'running' && <AutoRefresh everyMs={5000} />}
        {rc?.status === 'failed' && <p className="notice">La lecture n’a pas abouti. Vérifie la connexion PayFit puis relance ; les déclarations et le journal restent conservés.</p>}
        {canSync && <RcPayslipForm slug={slug} from={rc?.from ?? activeMonths[0] ?? monthsAgo(23)} to={rc?.to ?? currentMonth} running={rc?.status === 'running'} />}
        <details className="ms-read-details" data-testid="rc-payslip-vigilance"><summary>Vigilance et couverture{rcIssues.size > 0 ? ` (${rcIssues.size})` : ''}</summary>{rcIssues.size > 0 && <ul>{[...rcIssues].map(([code, count]) => <li key={code} data-rc-issue={code}>{rcPayslipIssueLabel(code)} · {count}</li>)}</ul>}<p className="desc">Clair recherche les bulletins des collaborateurs accessibles et de ceux connus dans les anciennes lectures de cette société. Un collaborateur jamais connu ou devenu inaccessible peut manquer. Les bulletins rectificatifs multiples et les montants ambigus sont signalés sans addition automatique. Aucun taux de charges n’est appliqué à l’indemnité.</p></details>
      </section>}

      <div className="dn-split">
        <section className="panel" id="connexion">
          <h2>Connexion<GlossaryLink slug={slug} term={DONNEES_TERMS.cleApi} /></h2>
          {conn ? (
            <dl className="facts dn-facts" data-testid="connection-detail">
              <div><dt>Société</dt><dd>{conn.companyName ?? "n.d."}</dd></div>
              <div><dt>Vérifiée le</dt><dd>{conn.lastVerifiedAt ? dateTimeFmt.format(conn.lastVerifiedAt) : "n.d."}</dd></div>
              {source === "payfit" ? (
                <div><dt>Droits de la clé</dt><dd>{conn.scopes.length ? conn.scopes.join(", ") : "aucun droit en lecture"}</dd></div>
              ) : (
                <div><dt>Identifiant de société</dt><dd>{conn.externalCompanyId ?? "n.d."}</dd></div>
              )}
            </dl>
          ) : (
            <Empty>Aucune clé enregistrée pour cette société.</Empty>
          )}
          {isAdmin ? (
            <>
              <ConnectForm slug={slug} source={source} label={label} connected={Boolean(conn)} />
              {conn && (
                <form action={disconnectSource.bind(null, slug, source)} className="dn-danger-zone">
                  <button className="btn danger" type="submit">Déconnecter (supprime la clé enregistrée)</button>
                </form>
              )}
            </>
          ) : (
            <p className="desc">Connexion réservée aux administrateurs.</p>
          )}
        </section>

        {conn && canSync && (
          <section className="panel" id="synchroniser">
            <h2>Synchroniser<GlossaryLink slug={slug} term={DONNEES_TERMS.periode} /></h2>
            <SyncForm slug={slug} source={source} defaultFrom={monthsAgo(12)} defaultTo={monthsAgo(1)} />
          </section>
        )}
      </div>

      <section className="panel" id="historique">
        <h2>Historique des lectures</h2>
        {syncs.length === 0 ? (
          <Empty>Aucune lecture.</Empty>
        ) : (
          <div className="table-wrap scroll">
            <table className="data-table sticky" data-testid="sync-history">
              <thead>
                <tr><th>Lancée le</th><th>Période</th><th>Statut</th><th>Empreinte</th><th></th></tr>
              </thead>
              <tbody>
                {syncs.map((s) => {
                  const months = (s.scope as { months?: string[] }).months ?? [];
                  return (
                    <tr key={s.id}>
                      <td>{dateTimeFmt.format(s.startedAt)}</td>
                      <td>{months.length ? `${months[0]} → ${months[months.length - 1]}` : "n.d."}</td>
                      <td><Pill tone={syncTone(s.status)}>{SYNC_STATUS_LABELS[s.status as SyncStatus]}</Pill></td>
                      <td><code>{s.contentHash ? s.contentHash.slice(0, 12) : "—"}</code></td>
                      <td><a href={`/e/${slug}/donnees/synchro/${s.id}`} aria-label={`Détail de la lecture du ${dateTimeFmt.format(s.startedAt)}`}>Détail</a></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
