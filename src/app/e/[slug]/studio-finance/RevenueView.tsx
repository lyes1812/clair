import { Money } from "@/components/Money";
import { GlossaryLink } from "@/components/GlossaryLink";
import { BarChart } from "@/components/charts";
import { formatDate, formatMonth } from "@/lib/dates";
import type { FinanceCell } from "@/lib/finance/types";
import type { FinanceViewProps } from "@/lib/finance/view-types";
import { VENTES_TERMS } from "@/lib/glossary/ventes";
import { MAX_CONDITIONS, MAX_RULE_LINES, type RevenueRow, type SalesLineRule } from "@/lib/sales/revenue";
import { ActionForm } from "../studio-rh/hypotheses/ActionForm";
import { Tile } from "../studio-rh/masse-salariale/components";

const nd = (reason: string): FinanceCell => ({ cents: null, reason });
function Amount({ cell, signed = false }: { cell: FinanceCell; signed?: boolean }) {
  return cell.cents === null ? <span className="nd" title={cell.reason ?? "Montant non renseigné"}>n.d.<span className="finance-nd-reason"> — {cell.reason ?? "Montant non renseigné"}</span></span> : <Money cents={cell.cents} signed={signed} />;
}
const pct = (part: FinanceCell, whole: FinanceCell) => (part.cents === null || whole.cents === null || whole.cents === 0 ? "n.d." : `${((part.cents / whole.cents) * 100).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`);
function diff(a: FinanceCell, b: FinanceCell): FinanceCell {
  if (a.cents === null || b.cents === null) return nd([a.cents === null ? `Factures : ${a.reason}` : null, b.cents === null ? `Comptabilité : ${b.reason}` : null].filter(Boolean).join(" · "));
  return { cents: a.cents - b.cents, reason: null };
}
function sum(cells: FinanceCell[]): FinanceCell {
  const missing = cells.find((c) => c.cents === null);
  if (missing) return nd(missing.reason ?? "Montant non renseigné.");
  const total = cells.reduce((t, c) => t + c.cents!, 0);
  return Number.isSafeInteger(total) ? { cents: total, reason: null } : nd("Cumul hors des limites des centimes entiers sûrs.");
}

function RowsTable({ rows, total, months, title, testid, share }: { rows: RevenueRow[]; total?: RevenueRow; months: string[]; title: string; testid: string; share?: FinanceCell }) {
  return <div className="table-wrap scroll" tabIndex={0} role="region" aria-label={title}>
    <table className="data-table sticky sticky-first finance-table" data-testid={testid}>
      <thead><tr><th scope="col">{title}</th><th scope="col" className="num">Factures</th>{months.map((m) => <th scope="col" className="num" key={m}>{formatMonth(m)}</th>)}<th scope="col" className="num">Cumul</th>{share ? <th scope="col" className="num">Part</th> : null}</tr></thead>
      <tbody>
        {rows.map((r) => <tr key={r.key}><th scope="row">{r.label}</th><td className="num">{r.count}</td>{months.map((m) => <td className="num" key={m}><Amount cell={r.months[m]} /></td>)}<td className="num"><Amount cell={r.total} /></td>{share ? <td className="num">{pct(r.total, share)}</td> : null}</tr>)}
        {total ? <tr className="finance-result"><th scope="row">{total.label}</th><td className="num">{total.count}</td>{months.map((m) => <td className="num" key={m}><Amount cell={total.months[m]} /></td>)}<td className="num"><Amount cell={total.total} /></td>{share ? <td className="num">{pct(total.total, share)}</td> : null}</tr> : null}
      </tbody>
    </table>
  </div>;
}

function RulesForm({ p }: { p: FinanceViewProps }) {
  const r = p.revenue!;
  const rules = r.rules?.value;
  const lines: (SalesLineRule | null)[] = [...(rules?.lines ?? [])];
  while (lines.length < Math.min(MAX_RULE_LINES, (rules?.lines.length ?? 0) + 3)) lines.push(null);
  const listed = Object.entries(r.values);
  const options = <><option value="">—</option>{r.columns.map((c) => <option key={c} value={c}>{c}</option>)}</>;
  return <ActionForm action={p.saveSalesRules} submit="Enregistrer les correspondances" testid="sales-rules-save">
    <p className="desc">Une ligne d&apos;activité classe les factures dont toutes les conditions sont vraies ; les lignes sont lues dans l&apos;ordre, la première vraie l&apos;emporte. Laisse une ligne vide pour l&apos;ignorer.<GlossaryLink slug={p.slug} term={VENTES_TERMS.ligneActivite} /></p>
    {listed.map(([c, vals]) => <datalist key={c} id={`sales-values-${r.columns.indexOf(c)}`}>{vals.map((v) => <option key={v} value={v} />)}</datalist>)}
    <div className="table-wrap scroll" tabIndex={0} role="region" aria-label="Lignes d'activité">
      <table className="data-table" data-testid="sales-rules-lines">
        <thead><tr><th scope="col">Ligne d&apos;activité</th>{Array.from({ length: MAX_CONDITIONS }, (_, j) => <th scope="col" key={j}>Condition {j + 1} : colonne = valeur</th>)}<th scope="col">Dans le volume</th></tr></thead>
        <tbody>{lines.map((l, i) => <tr key={i}>
          <td><input className="input" name={`line-${i}-label`} defaultValue={l?.label ?? ""} maxLength={80} aria-label={`Libellé de la ligne ${i + 1}`} /></td>
          {Array.from({ length: MAX_CONDITIONS }, (_, j) => {
            const c = l?.when[j];
            const listId = c && r.values[c.column] ? `sales-values-${r.columns.indexOf(c.column)}` : undefined;
            return <td key={j}><select className="select" name={`line-${i}-c${j}-col`} defaultValue={c?.column ?? ""} data-keep aria-label={`Colonne de la condition ${j + 1}, ligne ${i + 1}`}>{options}</select> = <input className="input" name={`line-${i}-c${j}-val`} defaultValue={c?.value ?? ""} list={listId} maxLength={200} aria-label={`Valeur de la condition ${j + 1}, ligne ${i + 1}`} /></td>;
          })}
          <td><input type="checkbox" name={`line-${i}-volume`} defaultChecked={l?.volume ?? false} aria-label={`Ligne ${i + 1} comptée dans le volume d'affaires`} /></td>
        </tr>)}</tbody>
      </table>
    </div>
    {listed.length ? <details><summary>Valeurs présentes dans le fichier</summary><ul className="desc">{listed.map(([c, vals]) => <li key={c}><strong>{c}</strong> : {vals.map((v) => (v === "" ? "(vide)" : v)).join(" · ")}</li>)}</ul></details> : null}
    <div className="inline-form">
      <div className="field-row"><label htmlFor="sales-volume-column">Colonne du volume d&apos;affaires</label><select className="select" id="sales-volume-column" name="volumeColumn" defaultValue={rules?.volumeColumn ?? ""} data-keep>{options}</select></div>
      <div className="field-row"><label htmlFor="sales-geo-column">Colonne du pays</label><select className="select" id="sales-geo-column" name="geoColumn" defaultValue={rules?.geoColumn ?? ""} data-keep>{options}</select></div>
      <div className="field-row"><label htmlFor="sales-domestic">Valeurs comptées en France</label><input className="input" id="sales-domestic" name="domestic" defaultValue={rules?.domestic.join(", ") ?? ""} placeholder="FR, RE, GF…" maxLength={300} /></div>
    </div>
  </ActionForm>;
}

function RulesSummary({ p }: { p: FinanceViewProps }) {
  const rules = p.revenue!.rules?.value;
  if (!rules) return <p className="desc">Aucune correspondance enregistrée. Seul un administrateur peut les saisir.</p>;
  return <ul className="desc" data-testid="sales-rules-summary">
    {rules.lines.map((l) => <li key={l.label}><strong>{l.label}</strong> : {l.when.map((c) => `${c.column} = « ${c.value} »`).join(" et ")}{l.volume ? " · dans le volume" : ""}</li>)}
    <li>Volume d&apos;affaires : {rules.volumeColumn ? `colonne « ${rules.volumeColumn} »` : "non suivi"}</li>
    <li>France / export : {rules.geoColumn ? `colonne « ${rules.geoColumn} », France = ${rules.domestic.join(", ")}` : "non suivi"}</li>
  </ul>;
}

export function RevenueView({ p }: { p: FinanceViewProps }) {
  const r = p.revenue;
  const salesHref = `/e/${p.slug}/donnees/sales`;
  if (!r || !r.ledger || !r.report) return <section className="panel finance-section"><h2>Chiffre d&apos;affaires facturé</h2><p className="notice" data-testid="revenue-nd">n.d. — aucun fichier de factures clients appliqué. <a href={salesHref}>Déposer les factures dans Données</a>.</p></section>;
  const rep = r.report;
  const months = rep.months;
  const shortMonths = months.map((m) => formatMonth(m).split(" ")[0]);
  const accounting = (m: string): FinanceCell => p.actuals.months.find((x) => x.month === m)?.cells.revenue ?? nd("Mois absent de la lecture comptable.");
  const accountingTotal = sum(months.map(accounting));
  const rulesDate = r.rules ? formatDate(r.rules.updatedAt.slice(0, 10)) : null;
  const lines = rep.lines ? [...rep.lines, ...(rep.unclassified && rep.unclassified.count ? [rep.unclassified] : [])] : null;
  return <>
    <p className="desc" data-testid="revenue-source">Factures en vigueur : {r.ledger.filename} · {r.ledger.invoiceCount} facture(s) du {formatDate(r.ledger.firstDate)} au {formatDate(r.ledger.lastDate)}{r.ledger.appliedAt ? ` · appliqué le ${formatDate(r.ledger.appliedAt.slice(0, 10))}` : ""}. <a href={salesHref}>Voir les factures</a>.<GlossaryLink slug={p.slug} term={VENTES_TERMS.caFacture} /></p>
    <dl className="facts ms-tiles four finance-kpis" data-testid="revenue-kpis">
      <Tile testid="revenue-kpi-ht" label="CA facturé HT" main value={<Amount cell={rep.ht.total} />} nd={rep.ht.total.cents === null} sparkline={months.map((m) => rep.ht.months[m].cents)} compare={<span className="tile-foot">{rep.invoiceCount} facture(s)</span>} />
      <Tile testid="revenue-kpi-volume" label="Volume d'affaires" value={rep.volume ? <Amount cell={rep.volume.total.total} /> : "n.d."} nd={!rep.volume || rep.volume.total.total.cents === null} ndLong compare={<span className="tile-foot">{rep.volume ? `colonne « ${rep.volume.column} »` : "aucune colonne de volume choisie"}</span>} />
      <Tile testid="revenue-kpi-export" label="Export" value={rep.geo ? <Amount cell={rep.geo.export.total} /> : "n.d."} nd={!rep.geo || rep.geo.export.total.cents === null} ndLong compare={<span className="tile-foot">{rep.geo ? `${pct(rep.geo.export.total, rep.ht.total)} du CA` : "aucune colonne de pays choisie"}</span>} />
      <Tile testid="revenue-kpi-accounting" label="Écart avec la comptabilité" value={<Amount cell={diff(rep.ht.total, accountingTotal)} signed />} nd={diff(rep.ht.total, accountingTotal).cents === null} ndLong compare={<span className="tile-foot">CA comptable : <Amount cell={accountingTotal} /></span>} />
    </dl>

    <section className="panel finance-section">
      <h2>CA facturé HT par ligne d&apos;activité</h2>
      {lines ? <>
        <BarChart testid="revenue-lines-chart" label="Chiffre d'affaires facturé par ligne d'activité et par mois" categories={shortMonths} categoryTitles={months.map(formatMonth)} series={lines.map((l) => ({ key: l.key, name: l.label, values: months.map((m) => l.months[m].cents), reasons: months.map((m) => l.months[m].reason) }))} unit="eur" mode="stacked" toggle />
        <RowsTable rows={lines} total={rep.ht} months={months} title="Ligne d'activité" testid="revenue-lines-table" share={rep.ht.total} />
        {rep.unclassified && rep.unclassified.count ? <p className="notice" data-testid="revenue-unclassified">{rep.unclassified.count} facture(s) sans ligne d&apos;activité : aucune correspondance ne les classe. Complète les correspondances ci-dessous.</p> : null}
      </> : <>
        <p className="notice" data-testid="revenue-lines-nd">n.d. — aucune correspondance de lignes d&apos;activité enregistrée : seul le total est affiché.</p>
        <RowsTable rows={[]} total={rep.ht} months={months} title="Total" testid="revenue-lines-table" />
      </>}
      <RowsTable rows={[rep.vat, rep.ttc]} months={months} title="TVA et TTC (montants du fichier)" testid="revenue-vat-table" />
    </section>

    <section className="panel finance-section">
      <h2>Volume d&apos;affaires<GlossaryLink slug={p.slug} term={VENTES_TERMS.volume} /></h2>
      {rep.volume ? <>
        <RowsTable rows={rep.volume.rows} total={rep.volume.total} months={months} title={`Colonne « ${rep.volume.column} »`} testid="revenue-volume-table" />
        {rep.volume.outside.length ? <><h3>Hors volume (même colonne, non additionné)</h3><RowsTable rows={rep.volume.outside} months={months} title="Ligne d'activité" testid="revenue-outside-table" /></> : null}
      </> : <p className="notice">n.d. — aucune colonne de volume d&apos;affaires choisie dans les correspondances.</p>}
    </section>

    <section className="panel finance-section">
      <h2>France et export<GlossaryLink slug={p.slug} term={VENTES_TERMS.export} /></h2>
      {rep.geo ? <>
        <RowsTable rows={[rep.geo.domestic, rep.geo.export, ...(rep.geo.unknown.count ? [rep.geo.unknown] : [])]} total={rep.ht} months={months} title={`Colonne « ${rep.geo.column} »`} testid="revenue-geo-table" share={rep.ht.total} />
        {rep.geo.exportByValue.length ? <p className="desc" data-testid="revenue-export-detail">Export par valeur : {rep.geo.exportByValue.map((e) => <span key={e.value}>{e.value} <Amount cell={e.total} /> ({e.count} facture(s)) · </span>)}</p> : null}
      </> : <p className="notice">n.d. — aucune colonne de pays choisie dans les correspondances.</p>}
    </section>

    <section className="panel finance-section">
      <h2>Rapprochement avec la comptabilité<GlossaryLink slug={p.slug} term={VENTES_TERMS.rapprochement} /></h2>
      <div className="table-wrap scroll" tabIndex={0} role="region" aria-label="CA facturé et CA comptable">
        <table className="data-table sticky sticky-first finance-table" data-testid="revenue-accounting-table">
          <thead><tr><th scope="col">Lecture</th>{months.map((m) => <th scope="col" className="num" key={m}>{formatMonth(m)}</th>)}<th scope="col" className="num">Cumul</th></tr></thead>
          <tbody>
            <tr><th scope="row">CA facturé HT (factures)</th>{months.map((m) => <td className="num" key={m}><Amount cell={rep.ht.months[m]} /></td>)}<td className="num"><Amount cell={rep.ht.total} /></td></tr>
            <tr><th scope="row">CA comptable (compte de résultat)</th>{months.map((m) => <td className="num" key={m}><Amount cell={accounting(m)} /></td>)}<td className="num"><Amount cell={accountingTotal} /></td></tr>
            <tr className="finance-result"><th scope="row">Écart</th>{months.map((m) => <td className="num" key={m}><Amount cell={diff(rep.ht.months[m], accounting(m))} signed /></td>)}<td className="num"><Amount cell={diff(rep.ht.total, accountingTotal)} signed /></td></tr>
          </tbody>
        </table>
      </div>
      <p className="desc">Rien n&apos;est fusionné : le CA comptable vient de la source retenue dans Données et des comptes affectés au chiffre d&apos;affaires dans le Modèle.</p>
    </section>

    <section className="panel finance-section">
      <h2>Dix premiers clients</h2>
      {rep.customers.length ? <div className="table-wrap"><table className="data-table" data-testid="revenue-customers">
        <thead><tr><th scope="col">Client</th><th scope="col" className="num">Factures</th><th scope="col" className="num">CA HT</th><th scope="col" className="num">Part</th></tr></thead>
        <tbody>{rep.customers.map((c) => <tr key={c.customer}><th scope="row">{c.customer}</th><td className="num">{c.count}</td><td className="num"><Amount cell={c.total} /></td><td className="num">{c.share === null ? "n.d." : `${(c.share * 100).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`}</td></tr>)}</tbody>
      </table></div> : <p className="desc">Aucune facture sur la période.</p>}
    </section>

    <section className="panel finance-section">
      <h2>Contrôles du fichier</h2>
      <p className={r.ledger.anomalyCount ? "notice" : "desc"} data-testid="revenue-anomalies">{r.ledger.anomalyCount ? `${r.ledger.anomalyCount} facture(s) où HT + TVA ≠ TTC : signalées, non corrigées. Le CA retenu reste le montant HT.` : "Aucune facture où HT + TVA ≠ TTC (au centime d'arrondi près)."} <a href={salesHref}>Détail dans Données</a>.</p>
    </section>

    <section className="panel finance-section" id="correspondances">
      <h2>Correspondances du chiffre d&apos;affaires</h2>
      {rulesDate ? <p className="desc">Enregistrées le {rulesDate}.</p> : null}
      {p.canAdmin ? <RulesForm p={p} /> : <RulesSummary p={p} />}
    </section>
  </>;
}
