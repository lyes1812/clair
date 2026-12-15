import "@/styles/donnees.css";
import { GlossaryLink } from "@/components/GlossaryLink";
import { DONNEES_TERMS } from "@/lib/glossary/donnees";
import { dateTimeFmt } from "@/lib/connectors/labels";
import { listSyncs, SYNC_STATUS_LABELS, type SyncStatus } from "@/lib/connectors/sync";
import { formatDate, formatMonth } from "@/lib/dates";
import { formatEuros } from "@/lib/money";
import { hasAtLeast } from "@/lib/roles";
import { listSalesFiles } from "@/lib/sales/import";
import { readSalesInvoices } from "@/lib/sales/store";
import { requireWorkspace } from "@/lib/workspace";
import { FileUploadForm } from "../Forms";
import { Empty, PageHead, Pill, sizeFmt, syncTone } from "../ui";
import { SalesAnomalies, SalesProfileLine, SalesTable } from "./SalesTable";

export const dynamic = "force-dynamic";

const SHOWN = 300;
const statusLabel = (s: string) => (s === "applied" ? "Appliqué" : SYNC_STATUS_LABELS[s as SyncStatus]);

export default async function SalesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const { workspace } = await requireWorkspace(slug);
  const [files, syncs, ledger] = await Promise.all([listSalesFiles(workspace.id), listSyncs(workspace.id, "sales"), readSalesInvoices(workspace.id)]);
  const month = typeof sp.mois === "string" && /^\d{4}-\d{2}$/.test(sp.mois) ? sp.mois : "";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const months = ledger ? [...new Set(ledger.invoices.map((i) => i.date.slice(0, 7)))].sort() : [];
  const needle = q.toLocaleLowerCase("fr");
  const filtered = ledger ? ledger.invoices.filter((i) => (!month || i.date.startsWith(month)) && (!needle || i.number.toLocaleLowerCase("fr").includes(needle) || i.customer.toLocaleLowerCase("fr").includes(needle) || Object.values(i.attributes).some((v) => v.toLocaleLowerCase("fr").includes(needle)))) : [];
  const filteredHt = filtered.reduce((t, i) => t + i.htCents, 0);

  return (
    <>
      <PageHead crumbs={[{ label: "Données", href: `/e/${slug}/donnees` }, { label: "Factures clients" }]} title="Factures clients">
        <p className="desc">Export de facturation, une ligne par facture. Plusieurs fichiers peuvent être en vigueur s&apos;ils couvrent des périodes distinctes (un par exercice) ; un nouveau fichier remplace ceux dont la période chevauche la sienne. Le chiffre d&apos;affaires est lu dans le Studio Finance, onglet Chiffre d&apos;affaires.<GlossaryLink slug={slug} term={DONNEES_TERMS.depotFactures} /></p>
      </PageHead>

      {hasAtLeast(workspace.role, "editor") ? (
        <section className="panel" id="deposer">
          <h2>Déposer</h2>
          <FileUploadForm slug={slug} kind="sales" />
        </section>
      ) : (
        <p className="notice">Dépôt réservé aux éditeurs et aux administrateurs.</p>
      )}

      <section className="panel" id="factures">
        <h2>Factures en vigueur</h2>
        {ledger ? (
          <>
            {ledger.files.length > 1 ? <ul className="desc" data-testid="sales-files-in-force">{ledger.files.map((f) => <li key={f.syncId}>{f.filename}{f.summary.complement ? " (revenus complémentaires)" : ""} · {f.invoiceCount} facture(s) du {formatDate(f.summary.firstDate)} au {formatDate(f.summary.lastDate)} · CA HT {formatEuros(f.summary.htCents)}</li>)}</ul> : null}
            <p className="desc" data-testid="sales-in-force">{ledger.filename} · {ledger.invoices.length} facture(s) du {formatDate(ledger.summary.firstDate)} au {formatDate(ledger.summary.lastDate)} · CA HT {formatEuros(ledger.summary.htCents)} · <a href={`/e/${slug}/studio-finance?vue=revenue`}>Ouvrir le chiffre d&apos;affaires</a></p>
            {ledger.summary.profile && <SalesProfileLine profile={ledger.summary.profile} />}
            <SalesAnomalies anomalies={ledger.summary.anomalies} count={ledger.summary.anomalyCount} />
            <form method="get" className="filters bar" data-testid="sales-filters">
              <div className="field-row"><label htmlFor="sales-month">Mois</label><select className="select" id="sales-month" name="mois" defaultValue={month}><option value="">Tous</option>{months.map((m) => <option key={m} value={m}>{formatMonth(m)}</option>)}</select></div>
              <div className="field-row"><label htmlFor="sales-q">Rechercher</label><input className="input" id="sales-q" name="q" defaultValue={q} placeholder="N°, client, attribut…" maxLength={80} /></div>
              <button className="btn primary" type="submit">Filtrer</button>
            </form>
            <p className="desc" data-testid="sales-filtered">{filtered.length} facture(s) · CA HT {formatEuros(filteredHt)}</p>
            <SalesTable invoices={filtered.slice(0, SHOWN)} attributes={ledger.summary.profile?.attributes ?? []} total={filtered.length} />
          </>
        ) : <Empty>n.d. — aucun fichier de factures appliqué.</Empty>}
      </section>

      <section className="panel" id="fichiers">
        <h2>Fichiers conservés</h2>
        {files.length === 0 ? <Empty>Aucun fichier.</Empty> : (
          <div className="table-wrap scroll">
            <table className="data-table sticky" data-testid="sales-files">
              <thead><tr><th scope="col">Fichier</th><th scope="col">Déposé le</th><th scope="col" className="num">Taille</th><th scope="col">Empreinte</th><th scope="col">Lecture</th></tr></thead>
              <tbody>
                {files.map((f) => (
                  <tr key={f.id}>
                    <td>{f.filename}</td><td>{dateTimeFmt.format(f.createdAt)}</td><td className="num">{sizeFmt(f.sizeBytes)}</td><td><code>{f.sha256.slice(0, 12)}</code></td>
                    <td><a className="dn-pill-link" href={`/e/${slug}/donnees/synchro/${f.syncId}`}><Pill tone={syncTone(f.syncStatus)}>{statusLabel(f.syncStatus)}</Pill></a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" id="historique">
        <h2>Historique des dépôts</h2>
        {syncs.length === 0 ? <Empty>Aucun dépôt.</Empty> : (
          <div className="table-wrap scroll">
            <table className="data-table sticky" data-testid="sales-history">
              <thead><tr><th scope="col">Déposé le</th><th scope="col">Fichiers</th><th scope="col">Période</th><th scope="col">Statut</th><th scope="col"></th></tr></thead>
              <tbody>
                {syncs.map((s) => {
                  const scope = s.scope as { files?: string[]; months?: string[] };
                  const ms = scope.months ?? [];
                  return (
                    <tr key={s.id}>
                      <td>{dateTimeFmt.format(s.startedAt)}</td><td className="wrap">{scope.files?.join(", ") ?? "n.d."}</td>
                      <td>{ms.length ? `${ms[0]} → ${ms[ms.length - 1]}` : "—"}</td>
                      <td><Pill tone={syncTone(s.status)}>{statusLabel(s.status)}</Pill></td>
                      <td><a href={`/e/${slug}/donnees/synchro/${s.id}`} aria-label={`Détail du dépôt du ${dateTimeFmt.format(s.startedAt)}`}>Détail</a></td>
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
