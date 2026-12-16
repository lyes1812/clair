import type { CSSProperties } from "react";
import { Money } from "@/components/Money";
import { GlossaryLink } from "@/components/GlossaryLink";
import { BarChart, LineChart, NestedDonut, Pareto, RateStrip, Sankey, Treemap, WaterfallChart } from "@/components/charts";
import { unitFormat } from "@/components/charts/units";
import { formatDate, formatMonth } from "@/lib/dates";
import { formatEuros } from "@/lib/money";
import { formatMoneyDisplay } from "@/lib/money-display";
import type { FinanceCell } from "@/lib/finance/types";
import type { FinanceViewProps } from "@/lib/finance/view-types";
import { VENTES_TERMS } from "@/lib/glossary/ventes";
import { ACTIVITIES, MAX_ALIASES, MAX_CONDITIONS, MAX_RULE_LINES, MAX_SERIES_COLORS, REVENUE_CATEGORIES, sameColumn, suggestPilotLine, type ChartColors, type CompareRow, type RevenueComparison, type RevenueReport, type RevenueRow, type SalesLineRule } from "@/lib/sales/revenue";
import type { RateLine, Runoff } from "@/lib/sales/insights";
import type { Contributors } from "@/lib/sales/contributors";
import { ActionForm } from "../studio-rh/hypotheses/ActionForm";
import { Tile } from "../studio-rh/masse-salariale/components";
import { Sparkline } from "@/components/Sparkline";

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

// Détail chiffré replié sous un graphique : le graphique se lit d'abord, les tableaux restent à un clic.
function Detail({ label, children, open = false }: { label: string; children: React.ReactNode; open?: boolean }) {
  return <details className="revenue-detail" open={open}><summary>{label}</summary><div className="revenue-detail-body">{children}</div></details>;
}

const bps = unitFormat("bps");
const MONTH_ABBR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const spread = (l: RateLine) => (l.q1Bps !== null && l.q1Bps === l.q3Bps ? `une facture sur deux exactement à ${rate(l.q1Bps)}` : `une facture sur deux entre ${rate(l.q1Bps)} et ${rate(l.q3Bps)}`);
const rate = (v: number | null) => (v === null ? "n.d." : bps.fmt(v));
const euros = (c: number) => <Money cents={c} />;

// Barre de répartition (part de chaque élément dans le total) : un seul total, des segments nommés et chiffrés.
// Un élément n.d. rend toute la barre n.d. : une part ne se calcule pas sur un total incomplet.
function ShareBar({ parts, testid }: { parts: { label: string; cents: number | null }[]; testid: string }) {
  if (parts.some((x) => x.cents === null || x.cents < 0)) return <p className="nd" data-testid={testid}>n.d. — répartition incalculable (montant inconnu ou négatif).</p>;
  const total = parts.reduce((a, x) => a + (x.cents ?? 0), 0);
  if (total <= 0) return null;
  const share = (c: number) => (c / total) * 100;
  return <div className="share-bar" data-testid={testid}>
    <div className="share-bar-track" role="img" aria-label={parts.map((x) => `${x.label} ${share(x.cents!).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`).join(", ")}>
      {parts.map((x, i) => x.cents ? <span key={x.label} style={{ width: `${share(x.cents)}%`, background: `var(--chart-${[1, 4, 3, 6][i % 4]})` }} /> : null)}
    </div>
    <ul className="share-bar-legend">{parts.map((x, i) => <li key={x.label}><i className="swatch" style={{ background: `var(--chart-${[1, 4, 3, 6][i % 4]})` }} aria-hidden="true" /><span>{x.label}</span><b>{share(x.cents!).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %</b><Money cents={x.cents!} /></li>)}</ul>
  </div>;
}

const YEAR_CURRENT = "var(--year-current, var(--chart-1))";
const YEAR_PREVIOUS = "var(--year-previous, var(--chart-7))";

/** Densité des mises en service : dossiers mis en ligne par mois, année en cours contre année précédente (mêmes mois). */
function LaunchesSection({ p, rep, c }: { p: FinanceViewProps; rep: RevenueReport; c: RevenueComparison | null }) {
  const l = rep.launches;
  if (!l) return null;
  const months = rep.months;
  const cl = c?.launches ?? null;
  const abbr = months.map((m) => MONTH_ABBR[Number(m.slice(5, 7)) - 1]);
  const year = months[0]?.slice(0, 4);
  const gap = cl && cl.currentTotal !== null && cl.previousTotal !== null ? cl.currentTotal - cl.previousTotal : null;
  const share = gap !== null && cl!.previousTotal ? gap / cl!.previousTotal : null;
  const series = [{ key: "current", name: year ?? "N", color: YEAR_CURRENT, values: months.map((m) => (cl ? cl.current[m] : l.byMonth[m])), reasons: months.map((m) => (cl && cl.current[m] === null ? "aucun fichier de factures ne couvre ce mois" : null)) }];
  if (cl && c) series.push({ key: "previous", name: String(c.previousYear), color: YEAR_PREVIOUS, values: months.map((m) => cl.previous[m]), reasons: months.map((m) => (cl.previous[m] === null ? "aucun fichier de factures ne couvre ce mois" : null)) });
  return <section className="panel finance-section" data-testid="revenue-launches">
    <h2>Dossiers mis en service<GlossaryLink slug={p.slug} term={VENTES_TERMS.miseEnService} /></h2>
    <dl className="facts ms-tiles finance-kpis revenue-kpis-plain revenue-kpis-lines" data-testid="revenue-launches-kpis">
      <Tile testid="revenue-launches-total" label={`Mises en service ${year ?? ""}`} value={String(cl ? cl.currentTotal ?? "n.d." : l.total)} nd={cl ? cl.currentTotal === null : false} sparkline={months.map((m) => l.byMonth[m])}
        compare={<span className="tile-foot">{cl && c ? <><Trend share={share} /> vs {c.previousYear} ({cl.previousTotal ?? "n.d."})</> : null}</span>} />
      {cl?.lines && c ? cl.lines.map((ln) => {
        const g = ln.currentTotal === null || ln.previousTotal === null ? null : ln.currentTotal - ln.previousTotal;
        return <Tile key={ln.label} testid={`revenue-launches-${ln.label}`} label={ln.label} value={String(ln.currentTotal ?? "n.d.")} nd={ln.currentTotal === null}
          compare={<span className="tile-foot">{g === null ? "n.d." : <><Trend share={ln.previousTotal ? g / ln.previousTotal : null} /> vs {c.previousYear} ({ln.previousTotal}) · <b className={g >= 0 ? "revenue-trend trend-good" : "revenue-trend trend-bad"}>{g >= 0 ? "en avance" : "en retard"} de {Math.abs(g)}</b></>}</span>} />;
      }) : null}
    </dl>
    <BarChart testid="revenue-launches-chart" label="Dossiers mis en service par mois, année en cours et année précédente" categories={abbr} categoryTitles={months.map(formatMonth)} unit="nombre" series={series} height={200} />
    {cl?.lines && c ? <div className="revenue-duo" data-testid="revenue-launches-lines">{cl.lines.map((ln) => {
      const diff = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);
      const signed = (v: number | null) => (v === null ? "n.d." : `${v > 0 ? "+" : ""}${v}`);
      const cls = (v: number | null) => (v === null || v === 0 ? undefined : v > 0 ? "trend-good" : "trend-bad");
      const g = diff(ln.currentTotal, ln.previousTotal);
      return <div key={ln.label}>
        <h3>{ln.label}</h3>
        <BarChart testid={`revenue-launches-chart-${ln.label}`} label={`Dossiers mis en service ${ln.label} par mois, ${c.year} et ${c.previousYear}`} categories={abbr} categoryTitles={months.map(formatMonth)} unit="nombre" height={180}
          series={[{ key: "current", name: String(c.year), color: YEAR_CURRENT, values: months.map((m) => ln.current[m]) }, { key: "previous", name: String(c.previousYear), color: YEAR_PREVIOUS, values: months.map((m) => ln.previous[m]) }]} />
        <Detail label="Détail par mois">
        <div className="table-wrap scroll" tabIndex={0} role="region" aria-label={`Dossiers mis en service ${ln.label}, ${c.year} et ${c.previousYear}`}>
          <table className="data-table sticky sticky-first finance-table compact" data-testid={`revenue-launches-table-${ln.label}`}>
            <thead><tr><th scope="col">Mois</th><th scope="col" className="num">{c.year}</th><th scope="col" className="num">{c.previousYear}</th><th scope="col" className="num">Écart</th>{ln.volume ? <><th scope="col" className="num">Volume {c.year}</th><th scope="col" className="num">Volume {c.previousYear}</th></> : null}</tr></thead>
            <tbody>
              {months.map((m) => { const d = diff(ln.current[m], ln.previous[m]); return <tr key={m}><th scope="row">{formatMonth(m).split(" ")[0]}</th><td className="num">{ln.current[m] ?? "n.d."}</td><td className="num">{ln.previous[m] ?? "n.d."}</td><td className={`num ${cls(d) ?? ""}`}>{signed(d)}</td>{ln.volume ? <><td className="num"><Amount cell={ln.volume.current[m]} /></td><td className="num"><Amount cell={ln.volume.previous[m]} /></td></> : null}</tr>; })}
              <tr className="finance-result"><th scope="row">Total</th><td className="num">{ln.currentTotal ?? "n.d."}</td><td className="num">{ln.previousTotal ?? "n.d."}</td><td className={`num ${cls(g) ?? ""}`}>{signed(g)}{g !== null && ln.previousTotal ? ` (${pctText(g / ln.previousTotal)})` : ""}</td>{ln.volume ? <><td className="num"><Amount cell={ln.volume.currentTotal} /></td><td className="num"><Amount cell={ln.volume.previousTotal} /></td></> : null}</tr>
            </tbody>
          </table>
        </div>
        </Detail>
      </div>;
    })}</div> : null}
  </section>;
}

function RatesSection({ p, rates, months }: { p: FinanceViewProps; rates: RateLine[]; months: string[] }) {
  const shortMonths = months.map((m) => formatMonth(m).split(" ")[0]);
  const excluded = rates.reduce((a, l) => a + l.excluded, 0);
  return <section className="panel finance-section" data-testid="revenue-rates">
    <h2>Taux de commission<GlossaryLink slug={p.slug} term={VENTES_TERMS.tauxCommission} /></h2>
    <dl className={`facts ms-tiles ${rates.length > 2 ? "four" : "two"} finance-kpis`} data-testid="revenue-rates-kpis">
      {rates.map((l, i) => <Tile key={l.label} testid={`revenue-rate-${i}`} label={`Taux ${l.label}`} main={i === 0} value={rate(l.weightedBps)} nd={l.weightedBps === null} sparkline={months.map((m) => l.months[m])}
        compare={<span className="tile-foot">{l.points.length} facture(s) · médiane {rate(l.medianBps)} · {spread(l)}</span>} />)}
    </dl>
    <div className="revenue-duo">
    <LineChart testid="revenue-rates-chart" title="Taux du mois" label="Taux de commission mensuel par ligne d'activité" categories={shortMonths} categoryTitles={months.map(formatMonth)} unit="bps" zero
      series={rates.map((l) => ({ key: l.label, name: l.label, values: months.map((m) => l.months[m]), reasons: months.map((m) => (l.months[m] === null ? "aucune facture ce mois-là" : null)) }))} />
    <RateStrip testid="revenue-rates-strip" title="Un point par facture" label="Répartition des taux de commission par facture"
      rows={rates.map((l) => ({ key: l.label, name: l.label, median: l.medianBps, q1: l.q1Bps, q3: l.q3Bps, weighted: l.weightedBps,
        points: l.points.map((pt) => ({ key: pt.number, value: pt.bps, title: `Facture ${pt.number} · ${formatMonth(pt.month)}`, rows: [{ name: "Taux", value: bps.fmt(pt.bps) }, { name: "Frais HT", value: formatEuros(pt.feesCents) }, { name: "Volume", value: formatEuros(pt.volumeCents) }] })) }))} />
    </div>
    {excluded ? <p className="notice" data-testid="revenue-rates-excluded">{excluded} facture(s) exclue(s) du taux : volume vide, illisible, nul ou négatif.</p> : null}
  </section>;
}

function RunoffSection({ p, o }: { p: FinanceViewProps; o: Runoff }) {
  const actualMonths = Object.keys(o.actual);
  const all = [...actualMonths, ...o.horizon];
  const lastActual = actualMonths[actualMonths.length - 1];
  const actualTotal = actualMonths.reduce((a, m) => a + (o.actual[m] ?? 0), 0);
  const lastOutstanding = o.outstanding ? [...actualMonths].reverse().find((m) => o.outstanding![m] !== null) ?? null : null;
  const excluded = o.projects.finished + o.projects.stale + o.projects.unknownCadence + o.projects.unreadable;
  const shortAll = all.map((m) => (m.endsWith("-01") || m === all[0] ? `${MONTH_ABBR[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}` : MONTH_ABBR[Number(m.slice(5, 7)) - 1]));
  return <section className="panel finance-section" data-testid="revenue-runoff">
    <h2>Portefeuille en remboursement : encours et extinction<GlossaryLink slug={p.slug} term={VENTES_TERMS.extinction} /></h2>
    <dl className="facts ms-tiles four finance-kpis" data-testid="revenue-runoff-kpis">
      <Tile testid="revenue-runoff-12m" label="Frais attendus sur 12 mois" main value={euros(o.projectedHorizonCents)} compare={<span className="tile-foot">{formatMonth(o.horizon[0])} → {formatMonth(o.horizon[o.horizon.length - 1])} · réel des {actualMonths.length} derniers mois : {euros(actualTotal)}</span>} />
      <Tile testid="revenue-runoff-remaining" label="Reste à facturer jusqu'à extinction" value={euros(o.remainingCents)} compare={<span className="tile-foot">{o.projects.projected} projet(s) projeté(s)</span>} />
      <Tile testid="revenue-runoff-outstanding" label="Encours (capital restant dû)" value={o.outstanding ? (lastOutstanding ? euros(o.outstanding[lastOutstanding]!) : "n.d.") : "n.d."} nd={!lastOutstanding} ndLong sparkline={o.outstanding ? actualMonths.map((m) => o.outstanding![m]) : undefined}
        compare={<span className="tile-foot">{o.outstanding ? (lastOutstanding ? `factures de ${formatMonth(lastOutstanding)}` : "valeurs manquantes") : "aucune colonne de capital restant dû choisie"}</span>} />
      <Tile testid="revenue-runoff-ending" label="Projets qui s'éteignent dans 12 mois" value={`${o.endingInHorizon}`} compare={<span className="tile-foot">sur {o.projects.projected} projet(s) projeté(s)</span>} />
    </dl>
    <div className="revenue-duo">
    <LineChart testid="revenue-runoff-chart" title={`${o.line} : réel puis portefeuille actuel seul (€)`} label={`${o.line} facturés, puis attendus du portefeuille actuel`} categories={shortAll} categoryTitles={all.map(formatMonth)} unit="eur" zero
      series={[
        { key: "actual", name: "Réel facturé", area: true, values: all.map((m) => (m in o.actual ? o.actual[m] : null)), reasons: all.map((m) => (m in o.actual ? (o.actual[m] === null ? "aucune échéance facturée" : null) : "mois à venir")) },
        { key: "runoff", name: "Portefeuille actuel, sans nouveau projet", dashed: true, area: true, color: "var(--chart-3)", values: all.map((m) => (m === lastActual ? o.actual[m] : m in o.projected ? o.projected[m] : null)), reasons: all.map((m) => (m in o.projected || m === lastActual ? null : "mois réel")) },
      ]} />
    {o.outstanding ? <LineChart testid="revenue-outstanding-chart" title="Encours : capital restant dû des échéances du mois (€)" label="Capital restant dû porté par les factures d'échéance, par mois" categories={actualMonths.map((m) => formatMonth(m).split(" ")[0])} categoryTitles={actualMonths.map(formatMonth)} unit="eur"
      series={[{ key: "outstanding", name: "Capital restant dû", area: true, values: actualMonths.map((m) => o.outstanding![m]), reasons: actualMonths.map((m) => o.outstandingReason![m]) }]} /> : null}
    </div>
  </section>;
}

const pctText = (share: number | null) => (share === null ? "n.d." : `${share > 0 ? "+" : share < 0 ? "−" : ""}${Math.abs(share * 100).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`);
// Couleur sémantique du revenu : vert pour une hausse, corail pour une baisse ; N-1 en gris.
const trendOf = (r: CompareRow) => (r.gap.cents === null || r.gap.cents === 0 ? undefined : r.gap.cents > 0 ? "trend-good" : "trend-bad");
const monthList = (ms: string[]) => ms.map(formatMonth).join(", ");


type Board = { c: RevenueComparison | null; budget: FinanceCell | null; budgetName: string | null };

// Tendance : flèche vers le haut verte en hausse, vers le bas rouge en baisse ; le montant lui-même reste en noir.
function Trend({ share, big = false }: { share: number | null; big?: boolean }) {
  if (share === null) return <span className="nd">n.d.</span>;
  const cls = share > 0 ? "trend-good" : share < 0 ? "trend-bad" : undefined;
  const arrow = share > 0 ? "▲ " : share < 0 ? "▼ " : "";
  return big ? <span className="revenue-trend big"><b className={cls}>{arrow}</b>{pctText(share)}</span> : <b className={`revenue-trend ${cls ?? ""}`}>{arrow}{pctText(share)}</b>;
}


// Analyses détaillées : tableaux par ligne d'activité N / N-1 et barres empilées (la vue d'ensemble est dans la Synthèse).
// Mêmes mois des deux années, mêmes correspondances ; un mois qu'aucun fichier ne couvre est n.d.
function RevenueBoard({ p, b }: { p: FinanceViewProps; b: Board }) {
  const r = p.revenue!;
  const rep = r.report!;
  const c = b.c;
  const months = rep.months;
  const abbr = months.map((m) => MONTH_ABBR[Number(m.slice(5, 7)) - 1]);
  const lines = rep.lines ? [...rep.lines, ...(rep.unclassified && rep.unclassified.count ? [rep.unclassified] : [])] : null;
  const prevLabel = c ? `${c.previousYear} (mêmes mois)` : "N-1";
  return <>
    {c && c.uncovered.previous.length ? <p className="notice" data-testid="revenue-compare-uncovered">n.d. — aucun fichier de factures {c.previousYear} en vigueur pour {monthList(c.uncovered.previous)}. <a href={`/e/${p.slug}/donnees/sales`}>Déposer les factures {c.previousYear}</a>.</p> : null}

    <div className="revenue-duo">
      <section className="panel finance-section">
        <h2>{c ? `Par ligne d'activité : ${c.year} et ${c.previousYear}` : "Par ligne d'activité"}</h2>
        {c ? <div className="table-wrap scroll" tabIndex={0} role="region" aria-label={`Comparaison ${c.year} et ${c.previousYear} par ligne d'activité`}>
          <table className="data-table sticky sticky-first finance-table compact" data-testid="revenue-compare-table">
            <thead><tr><th scope="col">Ligne d&apos;activité</th><th scope="col" className="num">{c.year}</th><th scope="col" className="num">{prevLabel}</th><th scope="col" className="num">Écart</th><th scope="col" className="num">Écart %</th></tr></thead>
            <tbody>{[...(c.lines ?? []), c.total, ...(c.volume ? [c.volume] : [])].map((row) => <tr key={row.key} className={row === c.total ? "finance-result" : undefined}><th scope="row">{row.label}</th><td className="num"><Amount cell={row.currentTotal} /></td><td className="num"><Amount cell={row.previousTotal} /></td><td className={`num ${trendOf(row) ?? ""}`}><Amount cell={row.gap} signed /></td><td className={`num ${trendOf(row) ?? ""}`}>{pctText(row.gapShare)}</td></tr>)}</tbody>
          </table>
        </div> : <RowsTable rows={lines ?? []} total={rep.ht} months={[]} title="Ligne d'activité" testid="revenue-compare-table" share={rep.ht.total} />}
        {c ? <Detail label="Détail par mois et par ligne">
          <div className="table-wrap scroll" tabIndex={0} role="region" aria-label="Comparaison mensuelle par ligne d'activité">
            <table className="data-table sticky sticky-first finance-table" data-testid="revenue-compare-months">
              <thead><tr><th scope="col">Ligne d&apos;activité</th><th scope="col">Année</th>{months.map((m) => <th scope="col" className="num" key={m}>{formatMonth(m).split(" ")[0]}</th>)}<th scope="col" className="num">Cumul</th></tr></thead>
              <tbody>{[...(c.lines ?? []), c.total, ...(c.volume ? [c.volume] : [])].flatMap((row) => [
                <tr key={`${row.key}-n`} className={row === c.total ? "finance-result" : undefined}><th scope="row" rowSpan={3}>{row.label}</th><td>{c.year}</td>{months.map((m) => <td className="num" key={m}><Amount cell={row.current[m]} /></td>)}<td className="num"><Amount cell={row.currentTotal} /></td></tr>,
                <tr key={`${row.key}-p`}><td>{c.previousYear}</td>{months.map((m) => <td className="num" key={m}><Amount cell={row.previous[m]} /></td>)}<td className="num"><Amount cell={row.previousTotal} /></td></tr>,
                <tr key={`${row.key}-g`}><td>Écart</td>{months.map((m) => <td className="num" key={m}><Amount cell={row.current[m].cents === null || row.previous[m].cents === null ? nd(row.current[m].reason ?? row.previous[m].reason ?? "n.d.") : { cents: row.current[m].cents! - row.previous[m].cents!, reason: null }} signed /></td>)}<td className="num"><Amount cell={row.gap} signed /></td></tr>,
              ])}</tbody>
            </table>
          </div>
        </Detail> : null}
        {lines ? <Detail label={`Détail ${months.length ? formatMonth(months[0]).split(" ")[1] ?? "" : ""} par mois et par ligne`}><RowsTable rows={lines} total={rep.ht} months={months} title="Ligne d'activité" testid="revenue-lines-table" share={rep.ht.total} /></Detail> : <p className="notice" data-testid="revenue-lines-nd">n.d. — aucune correspondance de lignes d&apos;activité enregistrée : seul le total est affiché.</p>}
        <Detail label="TVA et TTC (montants du fichier)"><RowsTable rows={[rep.vat, rep.ttc]} months={months} title="TVA et TTC (montants du fichier)" testid="revenue-vat-table" /></Detail>
        {rep.unclassified && rep.unclassified.count ? <p className="notice" data-testid="revenue-unclassified">{rep.unclassified.count} facture(s) sans ligne d&apos;activité : aucune correspondance ne les classe. <a href={`/e/${p.slug}/studio-finance?vue=revenue&reglages=1`}>Compléter les correspondances</a>.</p> : null}
      </section>
      <section className="panel finance-section">
        <h2>CA HT par mois et par ligne d&apos;activité</h2>
        {lines ? <BarChart testid="revenue-lines-chart" label="Chiffre d'affaires facturé par ligne d'activité et par mois" categories={abbr} height={240} stackTotals categoryTitles={months.map(formatMonth)} series={lines.map((l, i) => ({ key: l.key, name: l.label, color: `var(--chart-${[1, 3, 4, 6, 2, 8][i % 6]})`, values: months.map((m) => l.months[m].cents), reasons: months.map((m) => l.months[m].reason) }))} unit="eur" mode="stacked" toggle />
          : <RowsTable rows={[]} total={rep.ht} months={months} title="Total" testid="revenue-lines-table-total" />}
      </section>
    </div>

  </>;
}

/** Charte de l'espace : les couleurs enregistrées remplacent les séries 1 à 6 et la hausse / baisse ; le gris de l'année précédente reste. */
export function themeStyle(colors: ChartColors | undefined): CSSProperties | undefined {
  if (!colors) return undefined;
  const vars: Record<string, string> = {};
  colors.series.forEach((c, i) => { vars[`--chart-${i + 1}`] = c; });
  if (colors.up) vars["--good"] = colors.up;
  if (colors.down) vars["--bad"] = colors.down;
  if (colors.current) vars["--year-current"] = colors.current;
  if (colors.previous) vars["--year-previous"] = colors.previous;
  // Tableau de bord : les catégories de revenu prennent les séries dans l'ordre Dons, Crédit, Gestion, Partenariats, Divers, Transactions.
  ["dons", "credit", "gestion", "partenariats", "divers", "transactions"].forEach((k, i) => { if (colors.series[i]) vars[`--cat-${k}`] = colors.series[i]; });
  // L'année en cours colore aussi la valeur principale et la mini-courbe des cartes.
  if (colors.current) vars["--blue"] = colors.current;
  return vars as CSSProperties;
}

function RulesForm({ p }: { p: FinanceViewProps }) {
  const r = p.revenue!;
  const rules = r.rules?.value;
  const lines: (SalesLineRule | null)[] = [...(rules?.lines ?? [])];
  while (lines.length < Math.min(MAX_RULE_LINES, (rules?.lines.length ?? 0) + 3)) lines.push(null);
  const listed = Object.entries(r.values);
  const options = <><option value="">—</option>{r.columns.map((c) => <option key={c} value={c}>{c}</option>)}</>;
  // Une colonne enregistrée sous une autre casse (« echeance ») reste sélectionnée sur l'intitulé du fichier (« Echeance »).
  const col = (v: string | null | undefined) => (v ? r.columns.find((k) => sameColumn(k, v)) ?? v : "");
  const colors = rules?.colors;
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
            return <td key={j}><select className="select" name={`line-${i}-c${j}-col`} defaultValue={col(c?.column)} data-keep aria-label={`Colonne de la condition ${j + 1}, ligne ${i + 1}`}>{options}</select> = <input className="input" name={`line-${i}-c${j}-val`} defaultValue={c?.value ?? ""} list={listId} maxLength={200} aria-label={`Valeur de la condition ${j + 1}, ligne ${i + 1}`} /></td>;
          })}
          <td><input type="checkbox" name={`line-${i}-volume`} defaultChecked={l?.volume ?? false} aria-label={`Ligne ${i + 1} comptée dans le volume d'affaires`} /></td>
        </tr>)}</tbody>
      </table>
    </div>
    <h3>Tableau de bord : nature du revenu et activité de chaque ligne<GlossaryLink slug={p.slug} term={VENTES_TERMS.categorieRevenu} /></h3>
    {rules?.lines.length ? <div className="table-wrap" data-testid="sales-pilot-lines"><table className="data-table">
      <thead><tr><th scope="col">Ligne d&apos;activité</th><th scope="col">Catégorie de revenu</th><th scope="col">Activité (filtre)</th></tr></thead>
      <tbody>{rules.lines.map((l, i) => {
        const pl = rules.pilot ? rules.pilot.lines.find((x) => x.label === l.label) : suggestPilotLine(l.label);
        return <tr key={l.label}><th scope="row">{l.label}</th>
          <td><select className="select" name={`line-${i}-category`} defaultValue={pl?.category ?? ""} data-keep aria-label={`Catégorie de revenu de ${l.label}`}><option value="">Non ventilé</option>{REVENUE_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></td>
          <td><select className="select" name={`line-${i}-activity`} defaultValue={pl?.activity ?? ""} data-keep aria-label={`Activité de ${l.label}`}><option value="">Aucune</option>{ACTIVITIES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></td></tr>;
      })}</tbody>
    </table></div> : <p className="desc">Enregistre d&apos;abord les lignes d&apos;activité : leur catégorie et leur activité se choisissent ensuite ici.</p>}
    {rules?.pilot || !rules?.lines.length ? null : <p className="notice" data-testid="sales-pilot-suggested">Catégories et activités proposées d&apos;après les libellés : vérifie-les, puis enregistre. Rien n&apos;est appliqué au tableau de bord avant l&apos;enregistrement.</p>}
    <label className="checkbox-row" data-testid="sales-pilot-released"><input type="checkbox" name="releasedAtInvoice" defaultChecked={rules?.pilot?.releasedAtInvoice ?? false} /> Les factures des lignes comptées dans le volume sont émises au déblocage des fonds (leur volume = financement débloqué)</label>
    <h3>Budget de CA par catégorie (facultatif)<GlossaryLink slug={p.slug} term={VENTES_TERMS.ecartBudget} /></h3>
    <p className="desc">Colle pour chaque catégorie budgétée la ligne de douze mois de ton fichier (janvier à décembre, séparés par une tabulation ou « ; »). Une catégorie laissée vide n&apos;est pas budgétée. Ce budget remplace, sur l&apos;onglet CA, le budget choisi dans les filtres.</p>
    <div className="inline-form" data-testid="sales-budget">
      <div className="field-row"><label htmlFor="sales-budget-year">Année</label><input className="input" id="sales-budget-year" name="budgetYear" type="number" min={2000} max={2100} defaultValue={rules?.budget?.year ?? new Date().getFullYear()} /></div>
      <div className="field-row"><label htmlFor="sales-budget-unit">Montants collés en</label><select className="select" id="sales-budget-unit" name="budgetUnit" defaultValue="e"><option value="e">euros</option><option value="k">milliers d&apos;euros (k€)</option></select></div>
    </div>
    {REVENUE_CATEGORIES.map((c) => { const m = rules?.budget?.categories[c.id]; return <div className="field-row" key={c.id}><label htmlFor={`sales-budget-${c.id}`}>{c.label}</label>
      <input className="input" id={`sales-budget-${c.id}`} name={`budget-${c.id}`} defaultValue={m ? Object.keys(m).sort().map((k) => (m[k] / 100).toFixed(2).replace(".", ",")).join(" ; ") : ""} placeholder="12 montants, janvier → décembre" maxLength={400} /></div>; })}
    {listed.length ? <details><summary>Valeurs présentes dans le fichier</summary><ul className="desc">{listed.map(([c, vals]) => <li key={c}><strong>{c}</strong> : {vals.map((v) => (v === "" ? "(vide)" : v)).join(" · ")}</li>)}</ul></details> : null}
    <div className="inline-form">
      <div className="field-row"><label htmlFor="sales-volume-column">Colonne du volume d&apos;affaires</label><select className="select" id="sales-volume-column" name="volumeColumn" defaultValue={col(rules?.volumeColumn)} data-keep>{options}</select></div>
      <div className="field-row"><label htmlFor="sales-geo-column">Colonne du pays</label><select className="select" id="sales-geo-column" name="geoColumn" defaultValue={col(rules?.geoColumn)} data-keep>{options}</select></div>
      <div className="field-row"><label htmlFor="sales-domestic">Valeurs comptées en France</label><input className="input" id="sales-domestic" name="domestic" defaultValue={rules?.domestic.join(", ") ?? ""} placeholder="FR, RE, GF…" maxLength={300} /></div>
    </div>
    <h3>Colonnes équivalentes d&apos;un fichier à l&apos;autre (facultatif)</h3>
    <p className="desc">Quand deux exports nomment autrement la même colonne (par exemple « Encours de projet » et « somme »), la première est lue comme la seconde. Les majuscules et les accents sont déjà ignorés, dans les colonnes comme dans les valeurs.</p>
    <div className="table-wrap" data-testid="sales-rules-aliases"><table className="data-table">
      <thead><tr><th scope="col">Colonne du fichier</th><th scope="col">lue comme</th></tr></thead>
      <tbody>{Array.from({ length: Math.min(MAX_ALIASES, (rules?.aliases?.length ?? 0) + 2) }, (_, i) => {
        const a = rules?.aliases?.[i];
        return <tr key={i}><td><select className="select" name={`alias-${i}-from`} defaultValue={col(a?.from)} data-keep aria-label={`Colonne équivalente ${i + 1}`}>{options}</select></td><td><select className="select" name={`alias-${i}-to`} defaultValue={col(a?.to)} data-keep aria-label={`Lue comme, ligne ${i + 1}`}>{options}</select></td></tr>;
      })}</tbody>
    </table></div>
    <h3>Clients équivalents (facultatif)</h3>
    <p className="desc">Un même client écrit autrement d&apos;une année à l&apos;autre : une ligne par client, « nom lu = nom retenu » (par exemple « AMARENCO FRANCE = AMARENCO »). Utilisé pour les premiers clients et la comparaison N / N-1.</p>
    <textarea className="input" name="customerAliases" rows={4} data-testid="sales-rules-customer-aliases" defaultValue={(rules?.customerAliases ?? []).map((a) => `${a.from} = ${a.to}`).join("\n")} aria-label="Clients équivalents" />
    <h3>Portefeuille en remboursement (facultatif)<GlossaryLink slug={p.slug} term={VENTES_TERMS.extinction} /></h3>
    <div className="inline-form" data-testid="sales-rules-runoff">
      <div className="field-row"><label htmlFor="sales-runoff-line">Ligne facturée à chaque échéance</label><select className="select" id="sales-runoff-line" name="runoffLine" defaultValue={rules?.runoff?.line ?? ""} data-keep><option value="">—</option>{(rules?.lines ?? []).map((l) => <option key={l.label} value={l.label}>{l.label}</option>)}</select></div>
      <div className="field-row"><label htmlFor="sales-runoff-project">Colonne du projet</label><select className="select" id="sales-runoff-project" name="runoffProject" defaultValue={col(rules?.runoff?.projectColumn)} data-keep>{options}</select></div>
      <div className="field-row"><label htmlFor="sales-runoff-schedule">Colonne de l&apos;échéance (rang / total)</label><select className="select" id="sales-runoff-schedule" name="runoffSchedule" defaultValue={col(rules?.runoff?.scheduleColumn)} data-keep>{options}</select></div>
      <div className="field-row"><label htmlFor="sales-runoff-outstanding">Colonne du capital restant dû</label><select className="select" id="sales-runoff-outstanding" name="runoffOutstanding" defaultValue={col(rules?.runoff?.outstandingColumn)} data-keep>{options}</select></div>
    </div>
    <h3>Couleurs des graphiques (facultatif)</h3>
    <p className="desc">Charte de l&apos;espace pour cet onglet, en #RRGGBB. Laisse vide pour garder les couleurs de Clair. Sans couleur d&apos;année, l&apos;année précédente reste grise.</p>
    <div className="inline-form" data-testid="sales-rules-colors">
      <div className="field-row"><label htmlFor="sales-color-series">Séries, dans l&apos;ordre : Dons, Crédit, Gestion, Partenariats, Divers, Transactions ({MAX_SERIES_COLORS} au plus)</label><input className="input" id="sales-color-series" name="colorSeries" defaultValue={colors?.series.join(", ") ?? ""} placeholder="#RRGGBB, #RRGGBB…" maxLength={80} /></div>
      <div className="field-row"><label htmlFor="sales-color-up">Hausse</label><input className="input" id="sales-color-up" name="colorUp" defaultValue={colors?.up ?? ""} placeholder="#RRGGBB" maxLength={7} /></div>
      <div className="field-row"><label htmlFor="sales-color-current">Année en cours</label><input className="input" id="sales-color-current" name="colorCurrent" defaultValue={colors?.current ?? ""} placeholder="#RRGGBB" maxLength={7} /></div>
      <div className="field-row"><label htmlFor="sales-color-previous">Année précédente</label><input className="input" id="sales-color-previous" name="colorPrevious" defaultValue={colors?.previous ?? ""} placeholder="#RRGGBB" maxLength={7} /></div>
      <div className="field-row"><label htmlFor="sales-color-down">Baisse</label><input className="input" id="sales-color-down" name="colorDown" defaultValue={colors?.down ?? ""} placeholder="#RRGGBB" maxLength={7} /></div>
    </div>
  </ActionForm>;
}

function RulesSummary({ p }: { p: FinanceViewProps }) {
  const rules = p.revenue!.rules?.value;
  if (!rules) return <p className="desc">Aucune correspondance enregistrée. Seul un administrateur peut les saisir.</p>;
  return <ul className="desc" data-testid="sales-rules-summary">
    {rules.lines.map((l) => <li key={l.label}><strong>{l.label}</strong> : {l.when.map((c) => `${c.column} = « ${c.value} »`).join(" et ")}{l.volume ? " · dans le volume" : ""}</li>)}
    <li>Tableau de bord : {rules.pilot ? <>{rules.pilot.lines.map((l) => `${l.label} → ${REVENUE_CATEGORIES.find((c) => c.id === l.category)?.label ?? "Non ventilé"}${l.activity ? ` (${ACTIVITIES.find((a) => a.id === l.activity)!.label.toLowerCase()})` : ""}`).join(" ; ")}{rules.pilot.releasedAtInvoice ? " · factures de collecte émises au déblocage" : ""}</> : "non paramétré"}</li>
    <li>Budget de CA : {rules.budget ? `${rules.budget.year} · ${(Object.keys(rules.budget.categories) as (keyof typeof rules.budget.categories)[]).map((k) => `${REVENUE_CATEGORIES.find((c) => c.id === k)?.label} ${formatEuros(Object.values(rules.budget!.categories[k]!).reduce((t, v) => t + v, 0))}`).join(" ; ")}` : "non saisi (budget du Studio Finance)"}</li>
    <li>Volume d&apos;affaires : {rules.volumeColumn ? `colonne « ${rules.volumeColumn} »` : "non suivi"}</li>
    <li>France / export : {rules.geoColumn ? `colonne « ${rules.geoColumn} », France = ${rules.domestic.join(", ")}` : "non suivi"}</li>
    <li>Clients équivalents : {rules.customerAliases?.length ? rules.customerAliases.map((a) => `« ${a.from} » = « ${a.to} »`).join(" ; ") : "aucun"}</li>
    <li>Colonnes équivalentes : {rules.aliases?.length ? rules.aliases.map((a) => `« ${a.from} » lue comme « ${a.to} »`).join(" ; ") : "aucune"}</li>
    <li>Couleurs des graphiques : {rules.colors ? [rules.colors.series.length ? `séries ${rules.colors.series.join(", ")}` : null, rules.colors.up ? `hausse ${rules.colors.up}` : null, rules.colors.down ? `baisse ${rules.colors.down}` : null, rules.colors.current ? `année en cours ${rules.colors.current}` : null, rules.colors.previous ? `année précédente ${rules.colors.previous}` : null].filter(Boolean).join(" · ") : "charte de Clair"}</li>
    <li>Portefeuille en remboursement : {rules.runoff ? `« ${rules.runoff.line} », projet « ${rules.runoff.projectColumn} », échéance « ${rules.runoff.scheduleColumn} »${rules.runoff.outstandingColumn ? `, capital restant dû « ${rules.runoff.outstandingColumn} »` : ""}` : "non suivi"}</li>
  </ul>;
}

/** Réglages de l'onglet (correspondances, colonnes, portefeuille, couleurs), hors du tableau de bord. */
export function RevenueSettings({ p }: { p: FinanceViewProps }) {
  const r = p.revenue;
  const rulesDate = r?.rules ? formatDate(r.rules.updatedAt.slice(0, 10)) : null;
  return <section className="panel finance-section" id="correspondances" data-testid="revenue-settings">
    <h2>Réglages du chiffre d&apos;affaires</h2>
    <p className="desc"><a href={`/e/${p.slug}/studio-finance?vue=revenue`}>Retour au tableau de bord</a>{rulesDate ? ` · enregistrés le ${rulesDate}` : ""}</p>
    {!r?.ledger ? <p className="notice">n.d. — aucun fichier de factures clients appliqué. <a href={`/e/${p.slug}/donnees/sales`}>Déposer les factures dans Données</a>.</p>
      : p.canAdmin ? <RulesForm p={p} /> : <RulesSummary p={p} />}
  </section>;
}

function ContributorsSection({ k }: { k: Contributors }) {
  const label = (id: string) => REVENUE_CATEGORIES.find((c) => c.id === id)?.label ?? id;
  const share = (v: number | null) => (v === null ? "n.d." : `${(v * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`);
  return <section className="panel finance-section" data-testid="revenue-contributors">
    <h2>Top contributeurs {k.year} et {k.previousYear}</h2>
    {k.rankings === null ? <p className="notice">n.d. — {k.reason}</p> : <div className="revenue-launch-lines">{k.rankings.map((g) => <div key={g.category}>
      <h3>{label(g.category)}{g.lines.length ? ` (${g.lines.join(", ")})` : ""}</h3>
      {!g.lines.length ? <p className="notice">n.d. — aucune ligne d&apos;activité rangée dans cette catégorie (Réglages du chiffre d&apos;affaires).</p>
        : !g.rows.length ? <p className="notice">Aucune facture {k.year} sur ces mois.</p>
        : <div className="table-wrap scroll" tabIndex={0} role="region" aria-label={`Top contributeurs ${label(g.category)}`}>
          <table className="data-table sticky sticky-first finance-table" data-testid={`revenue-contributors-${g.category}`}>
            <thead><tr><th scope="col">Rang</th><th scope="col">Client</th><th scope="col" className="num">CA HT {k.year}</th><th scope="col" className="num">CA HT {k.previousYear}</th><th scope="col" className="num">Écart</th><th scope="col" className="num">Part {k.year}</th></tr></thead>
            <tbody>
              {g.rows.map((x) => { const d = x.currentCents - x.previousCents; return <tr key={x.customer}>
                <td>{x.currentRank} <span className="muted">({x.previousRank ?? "nouveau"})</span></td><th scope="row">{x.customer}</th>
                <td className="num">{euros(x.currentCents)}</td><td className="num">{x.previousRank === null ? "—" : euros(x.previousCents)}</td>
                <td className={`num ${d > 0 ? "trend-good" : d < 0 ? "trend-bad" : ""}`}>{euros(d)}</td><td className="num">{share(x.share)}</td></tr>; })}
              <tr className="finance-result"><td /><th scope="row">Total catégorie ({g.currentCount} clients en {k.year}, {g.previousCount} en {k.previousYear})</th><td className="num">{euros(g.currentTotal)}</td><td className="num">{euros(g.previousTotal)}</td><td className="num">{euros(g.currentTotal - g.previousTotal)}</td><td /></tr>
            </tbody>
          </table>
        </div>}
    </div>)}</div>}
  </section>;
}

export function RevenueView({ p }: { p: FinanceViewProps }) {
  const r = p.revenue;
  const salesHref = `/e/${p.slug}/donnees/sales`;
  if (!r || !r.ledger || !r.report) return <section className="panel finance-section"><h2>Chiffre d&apos;affaires facturé</h2><p className="notice" data-testid="revenue-nd">n.d. — aucun fichier de factures clients appliqué. <a href={salesHref}>Déposer les factures dans Données</a>.</p></section>;
  const rep = r.report;
  const months = rep.months;
  const accounting = (m: string): FinanceCell => p.actuals.months.find((x) => x.month === m)?.cells.revenue ?? nd("Mois absent de la lecture comptable.");
  const accountingTotal = sum(months.map(accounting));
  const rulesDate = r.rules ? formatDate(r.rules.updatedAt.slice(0, 10)) : null;
  // Objectif : ligne Chiffre d'affaires du budget choisi, sur les mois affichés (n.d. si un mois manque).
  const budget = p.selectedBudget && p.budgetMonths ? sum(months.map((m) => p.budgetMonths!.find((x) => x.month === m)?.cells.revenue ?? nd(`Mois absent du budget (${formatMonth(m)}).`))) : null;
  const geoShare = rep.geo && rep.geo.export.total.cents !== null && rep.ht.total.cents ? rep.geo.export.total.cents / rep.ht.total.cents : null;
  return <div className="revenue-theme" style={themeStyle(r.rules?.value.colors)} data-testid={r.rules?.value.colors ? "revenue-theme-custom" : undefined}>
    <RevenueBoard p={p} b={{ c: r.comparison ?? null, budget, budgetName: p.selectedBudget?.name ?? null }} />
    <LaunchesSection p={p} rep={rep} c={r.comparison ?? null} />
    {r.contributors ? <ContributorsSection k={r.contributors} /> : null}

    {r.rates ? <RatesSection p={p} rates={r.rates} months={months} /> : null}
    {r.runoff ? <RunoffSection p={p} o={r.runoff} /> : null}

    <div className="revenue-duo">
    <section className="panel finance-section">
      <h2>Volume d&apos;affaires<GlossaryLink slug={p.slug} term={VENTES_TERMS.volume} /></h2>
      {rep.volume ? <>
        <ShareBar testid="revenue-volume-share" parts={rep.volume.rows.map((row) => ({ label: row.label, cents: row.total.cents }))} />
        <Detail label="Détail par mois"><RowsTable rows={rep.volume.rows} total={rep.volume.total} months={months} title={`Colonne « ${rep.volume.column} »`} testid="revenue-volume-table" />
        {rep.volume.outside.length ? <><h3>Hors volume (même colonne, non additionné)</h3><RowsTable rows={rep.volume.outside} months={months} title="Ligne d'activité" testid="revenue-outside-table" /></> : null}</Detail>
      </> : <p className="notice">n.d. — aucune colonne de volume d&apos;affaires choisie dans les correspondances.</p>}
    </section>

    <section className="panel finance-section">
      <h2>France et export<GlossaryLink slug={p.slug} term={VENTES_TERMS.export} /></h2>
      {rep.geo ? <>
        <p className="revenue-big" data-testid="revenue-export-share">{geoShare === null ? "n.d." : `${(geoShare * 100).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`}<span> du CA à l&apos;export · <Amount cell={rep.geo.export.total} /></span></p>
        <ShareBar testid="revenue-geo-share" parts={[{ label: "France", cents: rep.geo.domestic.total.cents }, { label: "Export", cents: rep.geo.export.total.cents }, ...(rep.geo.unknown.count ? [{ label: "Pays inconnu", cents: rep.geo.unknown.total.cents }] : [])]} />
        {rep.geo.exportByValue.length ? <p className="desc" data-testid="revenue-export-detail">Export par valeur : {rep.geo.exportByValue.map((e) => <span key={e.value}>{e.value} <Amount cell={e.total} /> ({e.count} facture(s)) · </span>)}</p> : null}
        <Detail label="Détail par mois"><RowsTable rows={[rep.geo.domestic, rep.geo.export, ...(rep.geo.unknown.count ? [rep.geo.unknown] : [])]} total={rep.ht} months={months} title={`Colonne « ${rep.geo.column} »`} testid="revenue-geo-table" share={rep.ht.total} /></Detail>
      </> : <p className="notice">n.d. — aucune colonne de pays choisie dans les correspondances.</p>}
    </section>

    </div>

    {p.source.chosen ? <>
    <section className="panel finance-section">
      <h2>Rapprochement avec la comptabilité<GlossaryLink slug={p.slug} term={VENTES_TERMS.rapprochement} /></h2>
      <p className="desc" data-testid="revenue-accounting-gap">Écart sur la période : <Amount cell={diff(rep.ht.total, accountingTotal)} signed /></p>
      <Detail label="Détail par mois">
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
      </Detail>
    </section>
    </> : null}

    <section className="panel finance-section">
      <h2>Contrôles du fichier</h2>
      <p className={r.ledger.anomalyCount ? "notice" : "desc"} data-testid="revenue-anomalies">{r.ledger.anomalyCount ? `${r.ledger.anomalyCount} facture(s) où HT + TVA ≠ TTC : signalées, non corrigées. Le CA retenu reste le montant HT.` : "Aucune facture où HT + TVA ≠ TTC (au centime d'arrondi près)."} <a href={salesHref}>Détail dans Données</a>.</p>
    </section>

    <p className="desc revenue-settings-link"><a href={`/e/${p.slug}/studio-finance?vue=revenue&reglages=1`} data-testid="revenue-settings-link">Réglages du chiffre d&apos;affaires</a></p>
  </div>;
}

/** Synthèse (« Dashboard Revenus ») : une page pour la direction, lisible par un lecteur, en trois parties : vue exécutive,
 * premiers clients crédit et don, portefeuille et taux. Aucun réglage ; ce que les sources ne disent pas reste n.d. */
const CAT_COLOR = (id: string) => `var(--cat-${id})`;
const pctOf = (part: number | null, whole: number | null) => (part === null || !whole ? null : part / whole);
const pctFmt = (v: number | null, digits = 1) => (v === null ? "n.d." : `${(v * 100).toLocaleString("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits })} %`);

function SynthesisPeriods({ p, months }: { p: FinanceViewProps; months: string[] }) {
  const y = String(p.year);
  const last = months.at(-1) ?? `${y}-12`;
  const lastN = Number(last.slice(5, 7));
  const mm = (n: number) => `${y}-${String(n).padStart(2, "0")}`;
  const link = (from: string, to: string) => synthHref(p, { debut: from, fin: to });
  const short = (m: string) => MONTH_ABBR[Number(m.slice(5, 7)) - 1];
  const presets = [
    { label: `${short(mm(1))} → ${short(last)} ${y}`, from: mm(1), to: last },
    ...(lastN >= 8 ? [{ label: "Été (juil. – août)", from: mm(7), to: mm(8) }] : []),
    ...(lastN >= 2 ? [{ label: `${short(mm(lastN - 1))} – ${short(last)}`, from: mm(lastN - 1), to: last }] : []),
  ];
  return <nav className="seg synthesis-periods" aria-label="Période" data-testid="synthesis-periods">
    {presets.filter((x, i) => presets.findIndex((y) => y.from === x.from && y.to === x.to) === i).map((x) => <a key={x.label} className="btn small" href={link(x.from, x.to)} aria-current={p.from === x.from && p.to === x.to ? "page" : undefined}>{x.label}</a>)}
  </nav>;
}

type CatLine = { id: string; label: string; cur: number | null; prev: number | null; budget: number | null };
function categoryLines(p: FinanceViewProps, months: string[]): CatLine[] {
  const r = p.revenue!;
  const d = r.pilot;
  const c = r.comparison ?? null;
  const rules = r.rules?.value ?? null;
  if (!d || !rules?.pilot) return [];
  const catOf = (label: string) => rules.pilot!.lines.find((l) => l.label === label)?.category ?? null;
  const b = rules.budget && rules.budget.year === p.year ? rules.budget : null;
  return d.categories.filter((x) => x.id !== "non-ventile").map((x) => {
    const rows = c?.lines?.filter((l) => catOf(l.label) === x.id) ?? [];
    const prev = c && rows.length ? rows.reduce<number | null>((t, l) => (t === null || l.previousTotal.cents === null ? null : t + l.previousTotal.cents), 0) : null;
    const bm = b?.categories[x.id as RevenueCategoryId];
    const budget = bm ? months.reduce<number | null>((t, m) => (t === null || bm[m] === undefined ? null : t + bm[m]), 0) : null;
    return { id: x.id, label: x.label, cur: x.total.cents, prev, budget };
  });
}
type RevenueCategoryId = (typeof REVENUE_CATEGORIES)[number]["id"];

// Pastille de variation : flèche et pourcentage, vert en hausse, rouge en baisse.
function Pill({ share, suffix, testid, prefix }: { share: number | null; suffix?: string; testid?: string; prefix?: string }) {
  if (share === null) return <span className="syn-pill" data-testid={testid}>{prefix}n.d.{suffix}</span>;
  const cls = share > 0 ? "up" : share < 0 ? "down" : "";
  return <span className={`syn-pill ${cls}`} data-testid={testid}>{prefix}{share > 0 ? "▲ " : share < 0 ? "▼ " : ""}{pctText(share)}{suffix}</span>;
}
const kEur = (cents: number | null) => (cents === null ? "n.d." : formatMoneyDisplay(cents, "keur", false, Math.abs(cents) < 10_000_000 ? 1 : 0));
const shortLabel = (label: string) => label.split(" (")[0];
const mEur = (cents: number | null) => (cents === null ? "n.d." : `${(cents / 100_000_000).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} M€`);
const growth = (cur: number | null, prev: number | null) => (cur === null || !prev ? null : (cur - prev) / Math.abs(prev));

function TopTable({ g, year, previousYear, testid, withVolume }: { g: Contributors extends infer K ? K extends { rankings: (infer R)[] } ? R : never : never; year: number; previousYear: number; testid: string; withVolume: boolean }) {
  return <div className="table-wrap" role="region" aria-label={testid}>
    <table className="data-table finance-table compact synthesis-top-table" data-testid={testid}>
      <thead><tr><th scope="col">#</th><th scope="col">Client</th>{withVolume ? <th scope="col" className="num">Volume</th> : null}<th scope="col" className="num">CA HT</th>{withVolume ? <th scope="col" className="num">Taux</th> : null}<th scope="col" className="num">vs {previousYear}</th></tr></thead>
      <tbody>{g.rows.map((x) => {
        const share = x.previousRank === null || !x.previousCents ? null : (x.currentCents - x.previousCents) / Math.abs(x.previousCents);
        const rate = x.currentVolumeCents ? x.currentCents / x.currentVolumeCents : null;
        return <tr key={x.customer}><td>{x.currentRank}</td><th scope="row" title={x.customer}>{x.customer}</th>
          {withVolume ? <td className="num muted">{x.currentVolumeCents === null ? <span className="nd">n.d.</span> : euros(x.currentVolumeCents)}</td> : null}
          <td className="num"><b>{euros(x.currentCents)}</b></td>
          {withVolume ? <td className="num">{rate === null ? "n.d." : pctFmt(rate, 2)}</td> : null}
          <td className="num">{x.previousRank === null ? <span className="syn-pill new">nouveau</span> : <Pill share={share} />}</td></tr>;
      })}</tbody>
    </table>
    <span className="sr-only">{year}</span>
  </div>;
}

type SynPart = "executive" | "clients" | "portefeuille";
const SYN_PARTS: { id: SynPart; label: string; param: string | null }[] = [{ id: "executive", label: "Vue exécutive", param: null }, { id: "clients", label: "Top 10 crédit et don", param: "top10" }, { id: "portefeuille", label: "Portefeuille et taux", param: "portefeuille" }];
const BUDGET_COLOR = "var(--year-budget, #4F46E5)";
// Pôles de revenu (anneau intérieur, flux) : regroupent les six catégories.
const POLES: { key: string; name: string; cats: string[]; color: string; volume: boolean }[] = [
  { key: "pole-credit", name: "Pôle Crédit", cats: ["credit", "gestion"], color: "var(--cat-credit)", volume: true },
  { key: "pole-dons", name: "Pôle Dons", cats: ["dons"], color: "var(--cat-dons)", volume: true },
  { key: "pole-partenariats", name: "Partenariats", cats: ["partenariats"], color: "var(--cat-partenariats)", volume: false },
  { key: "pole-autres", name: "Autres (divers, transactions)", cats: ["divers", "transactions"], color: "var(--cat-divers)", volume: false },
];

// Lien interne de la synthèse : garde la période, l'activité, la comparaison, le budget et les choix d'affichage.
function synthHref(p: FinanceViewProps, overrides: Record<string, string | null>) {
  const q = new URLSearchParams({ vue: "revenue", annee: String(p.year), debut: p.from, fin: p.to, ca: "synthese" });
  const r = p.revenue;
  if (p.selectedBudget) q.set("budget", p.selectedBudget.id);
  else if (r?.rulesBudget === false) q.set("budget", "aucun");
  if (r?.compareYear) q.set("comparaison", String(r.compareYear));
  if (r?.activity && r.activity !== "all") q.set("activite", r.activity);
  const part = SYN_PARTS.find((x) => x.id === r?.synthesisPart)?.param;
  if (part) q.set("onglet", part);
  if (r?.seasonMode === "comparatif") q.set("saison", "comparatif");
  if (r?.compareMode && r.compareMode !== "tous") q.set("comparer", r.compareMode);
  if (r?.topView === "pareto") q.set("top", "pareto");
  if (r?.paretoCat === "dons") q.set("pareto", "dons");
  for (const [k, v] of Object.entries(overrides)) v === null ? q.delete(k) : q.set(k, v);
  return `/e/${p.slug}/studio-finance?${q}`;
}

function SynCard({ testid, label, value, nd, children, tags, valueClass }: { testid: string; label: React.ReactNode; value: React.ReactNode; nd?: boolean; children?: React.ReactNode; tags?: React.ReactNode; valueClass?: string }) {
  return <div className="syn-card" data-testid={testid}>
    <div className="syn-card-head"><dt>{label}</dt>{tags ? <span className="syn-tags">{tags}</span> : null}</div>
    <dd className={`syn-value${nd ? " nd" : ""}${valueClass ? ` ${valueClass}` : ""}`}>{value}</dd>
    {children}
  </div>;
}

export function RevenueSynthesis({ p }: { p: FinanceViewProps }) {
  const r = p.revenue;
  if (!r || !r.ledger || !r.report) return <section className="panel finance-section"><h2>Synthèse du chiffre d&apos;affaires</h2><p className="notice" data-testid="revenue-nd">n.d. — aucun fichier de factures clients appliqué.</p></section>;
  const rep = r.report;
  const c = r.comparison ?? null;
  const months = rep.months;
  const abbr = months.map((m) => formatMonth(m).split(" ")[0]);
  const d = r.pilot ?? null;
  const pb = d && !("reason" in d.budget) ? d.budget : null;
  const part: SynPart = r.synthesisPart ?? "executive";
  const comparatif = r.seasonMode === "comparatif";
  const cmp = r.compareMode ?? "tous";
  const showPrev = cmp !== "budget";
  const showBudget = cmp !== "n1";
  const rules = r.rules?.value ?? null;
  const bud = rules?.budget && rules.budget.year === p.year ? rules.budget : null;
  const cats = categoryLines(p, months);
  const total = rep.ht.total.cents;
  const k = r.contributors;
  const ranking = (id: string) => (k && k.rankings ? k.rankings.find((g) => g.category === id) ?? null : null);
  const catOfLine = (label: string) => rules?.pilot?.lines.find((l) => l.label === label)?.category ?? null;
  const sumCells = (cells: (number | null | undefined)[]) => cells.reduce<number | null>((t, v) => (t === null || v === null || v === undefined ? null : t + v), 0);

  const head = <div className="synthesis-head">
    <div className="synthesis-toolbar">
      <SynthesisPeriods p={p} months={months} />
      <nav className="seg synthesis-compare" aria-label="Comparer à" data-testid="synthesis-compare">
        <span className="syn-compare-label">Comparer :</span>
        {([["n1", `vs ${c?.previousYear ?? "N-1"}`], ["budget", "vs Budget"], ["tous", `Les 3 (${p.year} · ${c?.previousYear ?? "N-1"} · Budget)`]] as const).map(([id, label]) =>
          <a key={id} className="btn small" href={synthHref(p, { comparer: id === "tous" ? null : id })} aria-current={cmp === id ? "page" : undefined}>{label}</a>)}
      </nav>
    </div>
    <div className="synthesis-tabs-row">
      <nav className="tabs synthesis-nav" aria-label="Parties de la synthèse" data-testid="synthesis-nav">
        {SYN_PARTS.map((x) => <a key={x.id} href={synthHref(p, { onglet: x.param })} aria-current={part === x.id ? "page" : undefined} data-testid={`synthesis-part-${x.id}`}>{x.label}</a>)}
      </nav>
      <p className="pilot-asof" data-testid="synthesis-asof">{months.length ? <b>{formatMonth(months[0])} → {formatMonth(months[months.length - 1])}</b> : null}{c ? ` · comparé à ${c.previousYear}, mêmes mois` : null}{d?.asOf ? ` · arrêté au ${formatDate(d.asOf)}` : null}</p>
    </div>
  </div>;
  const wrap = (body: React.ReactNode) => <div className="revenue-theme revenue-synthesis" style={themeStyle(rules?.colors)} data-testid="revenue-synthesis">{head}{body}</div>;

  if (part === "clients") {
    const top10 = rep.customers.some((x) => x.share === null) ? null : rep.customers.reduce((t, x) => t + (x.share ?? 0), 0);
    const top10Cents = rep.customers.reduce<number | null>((t, x) => (t === null || x.total.cents === null ? null : t + x.total.cents), 0);
    const sumTop = (id: string) => { const g = ranking(id); return g ? g.rows.reduce((t, x) => t + x.currentCents, 0) : null; };
    const basket = (id: string) => { const g = ranking(id); return g && g.rows.length ? Math.round(g.rows.reduce((t, x) => t + x.currentCents, 0) / g.rows.length) : null; };
    const share = (id: string) => { const g = ranking(id); return g ? pctOf(sumTop(id), g.currentTotal) : null; };
    const pareto = r.topView === "pareto";
    const pcat = r.paretoCat ?? "credit";
    const topSection = (id: "credit" | "dons") => { const g = ranking(id); if (!g || !g.rows.length) return null;
      return <section key={id} className="panel finance-section syn-table-panel" data-testid={`synthesis-top-${id}`}>
        <div className="syn-section-head"><h2><i className="dot" style={{ background: CAT_COLOR(id) }} aria-hidden="true" /> Top 10 {id === "credit" ? "Crédit" : "Dons"}</h2><span className="syn-cat-share" style={{ color: CAT_COLOR(id) }}>{pctFmt(share(id))} de la catégorie</span></div>
        <TopTable g={g} year={k!.year} previousYear={k!.previousYear} testid={`synthesis-top-table-${id}`} withVolume={!!rules?.volumeColumn} />
      </section>; };
    const partners = ranking("partenariats");
    const top5 = partners ? partners.rows.slice(0, 5) : [];
    const top5Sum = top5.reduce((t, x) => t + x.currentCents, 0);
    return wrap(<div id="synthese-clients" className="synthesis-part">
      <div className="syn-top-bar">
        <dl className="syn-kpis three compact" data-testid="synthesis-concentration">
          <SynCard testid="synthesis-top10" label={`Concentration des ${rep.customers.length} premiers clients`} value={pctFmt(top10)} nd={top10 === null} tags={<span className="syn-pill">{top10Cents === null ? "n.d." : euros(top10Cents)}</span>} />
          <SynCard testid="synthesis-basket-credit" label={<><i className="dot" style={{ background: CAT_COLOR("credit") }} aria-hidden="true" /> CA moyen du top 10 Crédit</>} value={basket("credit") === null ? "n.d." : euros(basket("credit")!)} nd={basket("credit") === null} tags={<span className="syn-pill cat" style={{ color: CAT_COLOR("credit") }}>{pctFmt(share("credit"))} cat.</span>} />
          <SynCard testid="synthesis-basket-dons" label={<><i className="dot" style={{ background: CAT_COLOR("dons") }} aria-hidden="true" /> CA moyen du top 10 Dons</>} value={basket("dons") === null ? "n.d." : euros(basket("dons")!)} nd={basket("dons") === null} tags={<span className="syn-pill cat" style={{ color: CAT_COLOR("dons") }}>{pctFmt(share("dons"))} cat.</span>} />
        </dl>
        <nav className="seg" aria-label="Affichage du top 10" data-testid="synthesis-top-view">
          <a className="btn small" href={synthHref(p, { top: null })} aria-current={!pareto ? "page" : undefined}>Tableaux compacts</a>
          <a className="btn small" href={synthHref(p, { top: "pareto" })} aria-current={pareto ? "page" : undefined}>Pareto et treemap</a>
        </nav>
      </div>
      {!k || !k.rankings ? <p className="notice">n.d. — {k && "reason" in k ? k.reason : "classement des clients indisponible"}</p> : pareto ? <div className="revenue-duo syn-duo">
        <section className="panel finance-section" data-testid="synthesis-pareto">
          <div className="syn-section-head"><div><h2>Pareto — concentration du top 10</h2><p className="syn-sub">Barres CA HT et courbe cumulée lissée</p></div>
            <nav className="seg" aria-label="Catégorie du Pareto"><a className="btn small" href={synthHref(p, { pareto: null })} aria-current={pcat === "credit" ? "page" : undefined}>Crédit</a><a className="btn small" href={synthHref(p, { pareto: "dons" })} aria-current={pcat === "dons" ? "page" : undefined}>Dons</a></nav></div>
          {ranking(pcat)?.rows.length ? <Pareto testid="synthesis-pareto-chart" label={`Pareto du top 10 ${pcat === "credit" ? "Crédit" : "Dons"}`} rows={ranking(pcat)!.rows.map((x) => ({ name: x.customer, value: x.currentCents }))} color={CAT_COLOR(pcat)} lineColor={BUDGET_COLOR} /> : <p className="nd">n.d. — aucun client sur la période.</p>}
        </section>
        <section className="panel finance-section" data-testid="synthesis-treemap">
          <h2>Treemap proportionnel</h2><p className="syn-sub">Poids relatif des clients Crédit, Partenaires et Dons</p>
          <Treemap testid="synthesis-treemap-chart" label="Poids relatif des dix premiers clients Crédit, Partenaires et Dons" groups={(["credit", "partenariats", "dons"] as const).map((id) => ({ key: id, name: id, items: (ranking(id)?.rows ?? []).map((x, i) => ({ key: `${id}-${x.customer}`, name: x.customer, value: x.currentCents, color: `color-mix(in srgb, ${CAT_COLOR(id)} ${100 - i * 7}%, white)` })) }))} />
        </section>
      </div> : <>
        <div className="revenue-duo syn-duo">{topSection("credit")}{topSection("dons")}</div>
        {partners && top5.length ? <section className="panel finance-section" data-testid="synthesis-top-partenariats">
          <div className="syn-section-head"><h2><i className="dot" style={{ background: CAT_COLOR("partenariats") }} aria-hidden="true" /> Top 5 Partenaires</h2><b>{euros(top5Sum)} ({pctFmt(pctOf(top5Sum, partners.currentTotal), 0)})</b></div>
          <div className="syn-partners" data-testid="synthesis-top-table-partenariats">{top5.map((x) => <div key={x.customer} className="syn-partner">
            <p title={x.customer}>{x.currentRank}. {x.customer}</p>
            <div><b>{euros(x.currentCents)}</b>{x.previousRank === null ? <span className="syn-pill new">nouveau</span> : <Pill share={growth(x.currentCents, x.previousCents)} />}</div>
          </div>)}</div>
        </section> : null}
      </>}
    </div>);
  }

  if (part === "portefeuille") {
    const o = r.runoff ?? null;
    const outMonths = o?.outstanding ? Object.keys(o.actual).filter((m) => o.outstanding![m] !== null) : [];
    const outFirst = outMonths.length ? o!.outstanding![outMonths[0]]! : null;
    const outLast = outMonths.length ? o!.outstanding![outMonths[outMonths.length - 1]]! : null;
    const rates = r.rates ?? null;
    const rateColor = (label: string) => CAT_COLOR(catOfLine(label) ?? "credit");
    const geo = rep.geo;
    const geoShare = geo && geo.export.total.cents !== null && total ? geo.export.total.cents / total : null;
    const exportName = geo && geo.exportByValue.length ? `Export (${geo.exportByValue.map((e) => e.value.toUpperCase()).join(", ")})` : "Export";
    const geoRows = geo ? [{ label: "France", cell: geo.domestic.total, color: "var(--cat-credit)" }, { label: exportName, cell: geo.export.total, color: "var(--cat-dons)" }, ...(geo.unknown.count ? [{ label: "Pays inconnu", cell: geo.unknown.total, color: "var(--cat-divers)" }] : [])] : [];
    const geoKnown = geoRows.every((x) => x.cell.cents !== null && x.cell.cents >= 0);
    const geoTotal = geoKnown ? geoRows.reduce((t, x) => t + x.cell.cents!, 0) : 0;
    const cl = c?.launches ?? null;
    return wrap(<div id="synthese-portefeuille" className="synthesis-part">
      <dl className="syn-kpis four even" data-testid="synthesis-portfolio">
        <SynCard testid="synthesis-outstanding" label="Encours (capital restant dû)" value={outLast === null ? "n.d." : euros(outLast)} nd={outLast === null}><p className="syn-sub">{outMonths.length ? `Échéances de ${formatMonth(outMonths[outMonths.length - 1])}` : "aucune colonne de capital restant dû"}</p></SynCard>
        <SynCard testid="synthesis-expected" label="Frais attendus (12 mois)" value={o ? euros(o.projectedHorizonCents) : "n.d."} nd={!o} valueClass="good"><p className="syn-sub">{o ? `${formatMonth(o.horizon[0])} → ${formatMonth(o.horizon[o.horizon.length - 1])}` : "portefeuille non réglé"}</p></SynCard>
        <SynCard testid="synthesis-remaining" label="Reste à facturer" value={o ? euros(o.remainingCents) : "n.d."} nd={!o}><p className="syn-sub">{o ? `${o.projects.projected} projets actifs (${o.endingInHorizon} s'éteignent sous 12 mois)` : null}</p></SynCard>
        <div className="syn-card" data-testid="synthesis-rates">
          <div className="syn-card-head"><dt>Taux moyens facturés</dt></div>
          {rates && rates.length ? <dd className="syn-rates">{rates.map((l) => <span key={l.label}><b style={{ color: rateColor(l.label) }}>{rate(l.weightedBps)}</b><small>{shortLabel(l.label)} · méd. {rate(l.medianBps)}</small></span>)}</dd> : <dd className="syn-value nd">n.d.</dd>}
        </div>
      </dl>
      <div className="revenue-duo syn-duo">
        {o?.outstanding && outMonths.length ? <section className="panel finance-section" data-testid="synthesis-outstanding-section">
          <div className="syn-section-head"><div><h2>Encours crédit</h2><p className="syn-sub">Courbe lissée du capital restant dû</p></div><Pill share={outFirst && outLast !== null ? (outLast - outFirst) / outFirst : null} suffix={` depuis ${formatMonth(outMonths[0]).split(" ")[0]}`} /></div>
          <LineChart testid="synthesis-outstanding-chart" smooth label="Capital restant dû porté par les factures d'échéance, par mois" categories={outMonths.map((m) => formatMonth(m).split(" ")[0])} categoryTitles={outMonths.map(formatMonth)} unit="eur" height={260}
            series={[{ key: "outstanding", name: "Capital restant dû", area: true, color: "var(--cat-credit)", values: outMonths.map((m) => o.outstanding![m]) }]} />
        </section> : null}
        {rates && rates.length ? <section className="panel finance-section" data-testid="synthesis-scatter">
          <h2>Taux de commission — boîte à moustaches et un point par facture</h2><p className="syn-sub">Médiane, boîte interquartile (Q1–Q3) et distribution par facture</p>
          <RateStrip testid="synthesis-rates-strip" boxplot colors={rates.map((l) => rateColor(l.label))} label="Répartition des taux de commission par facture"
            rows={rates.map((l) => ({ key: l.label, name: l.label, median: l.medianBps, q1: l.q1Bps, q3: l.q3Bps, weighted: l.weightedBps,
              points: l.points.map((pt) => ({ key: pt.number, value: pt.bps, title: `Facture ${pt.number} · ${formatMonth(pt.month)}`, rows: [{ name: "Taux", value: bps.fmt(pt.bps) }, { name: "Frais HT", value: formatEuros(pt.feesCents) }, { name: "Volume", value: formatEuros(pt.volumeCents) }] })) }))} />
        </section> : null}
      </div>
      <div className="revenue-duo syn-duo">
        {geo ? <section className="panel finance-section" data-testid="synthesis-geo">
          <div className="syn-section-head"><div><h2>France et export</h2><p className="syn-sub">Ventilation géographique du CA HT</p></div><span className="syn-pill">{pctFmt(geoShare)} export</span></div>
          {geoKnown && geoTotal > 0 ? <>
            <div className="syn-geo-track" data-testid="synthesis-geo-share" role="img" aria-label={geoRows.map((x) => `${x.label} ${pctFmt(x.cell.cents! / geoTotal)}`).join(", ")}>{geoRows.map((x) => x.cell.cents ? <span key={x.label} style={{ width: `${(x.cell.cents / geoTotal) * 100}%`, background: x.color }} /> : null)}</div>
            <div className="syn-geo-boxes">{geoRows.map((x) => <p key={x.label}><i className="dot" style={{ background: x.color }} aria-hidden="true" /><span>{x.label}</span><b>{euros(x.cell.cents!)}</b><em>({pctFmt(x.cell.cents! / geoTotal)})</em></p>)}</div>
          </> : <p className="nd" data-testid="synthesis-geo-share">n.d. — répartition incalculable (montant inconnu ou négatif).</p>}
        </section> : null}
        {cl && c ? <section className="panel finance-section" data-testid="synthesis-launches">
          <div className="syn-section-head"><div><h2>Dossiers mis en service</h2>
            <p className="syn-sub" data-testid="synthesis-launches-total">Total <b>{cl.currentTotal ?? "n.d."}</b>{(cl.lines ?? []).map((ln) => <span key={ln.label}> · {shortLabel(ln.label)} <b>{ln.currentTotal ?? "n.d."}</b> (<Pill share={growth(ln.currentTotal, ln.previousTotal)} />)</span>)} · {c.previousYear} : {cl.previousTotal ?? "n.d."}</p></div>
            {cl.currentTotal !== null && cl.previousTotal ? <Pill share={(cl.currentTotal - cl.previousTotal) / cl.previousTotal} suffix={` (${cl.currentTotal - cl.previousTotal > 0 ? "+" : ""}${cl.currentTotal - cl.previousTotal} dossiers)`} /> : <span className="syn-pill">n.d.</span>}</div>
          <LineChart testid="synthesis-launches-chart" smooth label={`Dossiers mis en service par mois, ${c.year} et ${c.previousYear}`} categories={abbr} categoryTitles={months.map(formatMonth)} unit="nombre" height={220}
            series={[{ key: "previous", name: String(c.previousYear), dashed: true, color: YEAR_PREVIOUS, values: months.map((m) => cl.previous[shiftMonth(m, c.previousYear - c.year)] ?? cl.previous[m] ?? null) },
              { key: "current", name: String(c.year), area: true, color: "var(--cat-credit)", values: months.map((m) => cl.current[m] ?? null) }]} />
        </section> : null}
      </div>
    </div>);
  }

  // Vue exécutive (page d'arrivée).
  const vol = rep.volume?.total.total ?? null;
  const volPrev = c?.volume ? c.volume.previousTotal.cents : null;
  // Taux de marge (définition de l'espace) : commissions HT des lignes comptées dans le volume d'affaires / ce volume.
  const margin = (ids: string[] | null) => {
    if (!rep.volume || !rep.lines) return { rate: null, reason: "aucune colonne de volume d'affaires choisie", fees: null, volume: null, monthly: [] as (number | null)[] };
    const rows = rep.volume.rows.filter((v) => ids === null || ids.includes(catOfLine(v.label) ?? ""));
    if (!rows.length) return { rate: null, reason: "aucune ligne de cette activité dans le volume", fees: null, volume: null, monthly: [] };
    const lineOf = (label: string) => rep.lines!.find((x) => x.label === label);
    const volume = sumCells(rows.map((v) => v.total.cents));
    const fees = sumCells(rows.map((v) => lineOf(v.label)?.total.cents ?? null));
    const monthly = months.map((m) => { const vv = sumCells(rows.map((v) => v.months[m]?.cents)); const ff = sumCells(rows.map((v) => lineOf(v.label)?.months[m]?.cents ?? null)); return vv && ff !== null ? ff / vv : null; });
    return volume && fees !== null ? { rate: fees / volume, reason: null, fees, volume, monthly } : { rate: null, reason: "montant n.d. sur la période", fees, volume, monthly };
  };
  const mAll = margin(null);
  const mCredit = margin(["credit"]);
  const mDons = margin(["dons"]);
  const poleCur = (ids: string[]) => { const hit = cats.filter((x) => ids.includes(x.id)); return hit.length ? sumCells(hit.map((x) => x.cur)) : null; };
  const creditPole = poleCur(["credit", "gestion"]);
  const donsPole = poleCur(["dons"]);
  const prevTotal = c?.total.previousTotal.cents ?? null;
  const budgetRatio = total !== null && budgetTotalOf(pb) ? total / budgetTotalOf(pb)! : null;
  const sorted = [...cats].sort((a, b) => (b.cur ?? -1) - (a.cur ?? -1));
  // Mois par catégorie : réel N, N-1 (lignes rattachées à la catégorie), budget de la catégorie.
  const catPrevMonth = (id: string, m: string) => (c?.lines ? sumCells(c.lines.filter((l) => catOfLine(l.label) === id).map((l) => l.previous[m]?.cents ?? null)) : null);
  const catBudgetMonth = (id: string, m: string) => { const bm = bud?.categories[id as RevenueCategoryId]; return bm && bm[m] !== undefined ? bm[m] : null; };
  const budgetMonth = (m: string) => (pb ? pb.months[m]?.cents ?? null : null);
  const overlays = (prev: (number | null)[] | null, budget: (number | null)[] | null) => [
    ...(showBudget && budget ? [{ key: "budget", name: `Budget ${p.year}`, color: BUDGET_COLOR, values: budget }] : []),
    ...(showPrev && prev && c ? [{ key: "previous", name: `Réel ${c.previousYear}`, dashed: true, color: YEAR_PREVIOUS, values: prev }] : []),
  ];
  const catSteps = c && c.total.previousTotal.cents !== null && c.total.currentTotal.cents !== null && cats.length && cats.every((x) => x.cur !== null && x.prev !== null)
    ? (() => { const start = c.total.previousTotal.cents!; const end = c.total.currentTotal.cents!;
      const steps = cats.map((x) => ({ label: shortLabel(x.label), value: x.cur! - x.prev! }));
      const rest = end - start - steps.reduce((t, x) => t + x.value, 0);
      return { start, end, steps: rest ? [...steps, { label: "Non ventilé", value: rest }] : steps }; })() : null;
  const bridge = catSteps ?? (c && c.lines && c.total.previousTotal.cents !== null && c.total.currentTotal.cents !== null && c.lines.every((l) => l.gap.cents !== null)
    ? { start: c.total.previousTotal.cents, end: c.total.currentTotal.cents, steps: c.lines.filter((l) => l.gap.cents !== 0).map((l) => ({ label: l.label, value: l.gap.cents! })) } : null);
  const best = bridge?.steps.reduce<{ label: string; value: number } | null>((m, x) => (x.value > 0 && (!m || x.value > m.value) ? x : m), null) ?? null;
  const worst = bridge?.steps.reduce<{ label: string; value: number } | null>((m, x) => (x.value < 0 && (!m || x.value < m.value) ? x : m), null) ?? null;
  const modeLabel = cmp === "n1" ? `${p.year} · ${c?.previousYear ?? "N-1"}` : cmp === "budget" ? `${p.year} · Budget` : `Les 3 (${p.year} · ${c?.previousYear ?? "N-1"} · Budget)`;
  return wrap(<div id="synthese-executive" className="synthesis-part">
    <dl className="syn-kpis four even" data-testid="revenue-kpis">
      <SynCard testid="revenue-kpi-ht" label="CA facturé HT" value={<Amount cell={rep.ht.total} />} nd={total === null}
        tags={<>{c ? <Pill share={c.total.gapShare} suffix={` vs ${c.previousYear}`} /> : null}{budgetRatio !== null ? <span className="syn-pill budget">{pctFmt(budgetRatio)} budg.</span> : null}</>}>
        {budgetRatio !== null ? <div className="syn-progress-track" aria-hidden="true"><i style={{ width: `${Math.min(1, budgetRatio) * 100}%` }} /></div> : null}
        <p className="syn-sub" data-testid="synthesis-budget-bar">{budgetRatio !== null ? <><b>{pctFmt(budgetRatio)}</b> du budget ({euros(budgetTotalOf(pb)!)})</> : "Budget n.d. — aucun budget sur la période"}{c ? <> · {c.previousYear} : {prevTotal === null ? "n.d." : euros(prevTotal)}</> : null}</p>
      </SynCard>
      <SynCard testid="synthesis-margin-global" label="Taux de marge global" value={pctFmt(mAll.rate)} nd={mAll.rate === null} tags={c?.volume ? <Pill prefix="Vol. " share={growth(vol?.cents ?? null, volPrev)} /> : null}>
        {mAll.monthly.filter((x) => x !== null).length > 1 ? <Sparkline values={mAll.monthly} /> : null}
        <p className="syn-sub">{mAll.rate === null ? mAll.reason : <>{euros(mAll.fees!)} de commissions / {euros(mAll.volume!)} de volume</>}</p>
      </SynCard>
      <SynCard testid="synthesis-margin-credit" label={<><i className="dot" style={{ background: CAT_COLOR("credit") }} aria-hidden="true" /> Marge activité Crédit</>} value={pctFmt(mCredit.rate, 2)} nd={mCredit.rate === null} tags={creditPole !== null ? <span className="syn-pill cat" style={{ color: CAT_COLOR("credit") }}>{pctFmt(pctOf(creditPole, total))} CA</span> : null}>
        <p className="syn-sub">{mCredit.rate === null ? mCredit.reason : <>{euros(mCredit.fees!)} / {mEur(mCredit.volume)}</>} · <b>CA Crédit : {creditPole === null ? "n.d." : euros(creditPole)}</b></p>
      </SynCard>
      <SynCard testid="synthesis-margin-dons" label={<><i className="dot" style={{ background: CAT_COLOR("dons") }} aria-hidden="true" /> Marge activité Dons</>} value={pctFmt(mDons.rate, 2)} nd={mDons.rate === null} tags={donsPole !== null ? <span className="syn-pill cat" style={{ color: CAT_COLOR("dons") }}>{pctFmt(pctOf(donsPole, total))} CA</span> : null}>
        <p className="syn-sub">{mDons.rate === null ? mDons.reason : <>{euros(mDons.fees!)} / {euros(mDons.volume!)}</>} · <b>CA Dons : {donsPole === null ? "n.d." : euros(donsPole)}</b></p>
      </SynCard>
    </dl>
    {sorted.length ? <dl className="syn-kpis six" data-testid="synthesis-categories">
      {sorted.map((x) => { const ratio = x.cur !== null && x.budget ? x.cur / x.budget : null; const scale = Math.max(x.cur ?? 0, x.budget ?? 0) || 1; const g = growth(x.cur, x.prev);
        return <div key={x.id} className="syn-card syn-cat" data-testid={`synthesis-cat-${x.id}`}>
          <div className="syn-card-head"><dt><i className="dot" style={{ background: CAT_COLOR(x.id) }} aria-hidden="true" /> {shortLabel(x.label)}</dt><b>{kEur(x.cur)}</b></div>
          <div className="syn-cat-track" aria-hidden="true"><i style={{ width: `${((x.cur ?? 0) / scale) * 100}%`, background: CAT_COLOR(x.id) }} />{x.budget ? <b style={{ left: `${(x.budget / scale) * 100}%` }} /> : null}</div>
          <p className="syn-cat-foot">{c ? <span className={g === null ? "" : g >= 0 ? "up" : "down"}>{g === null ? "n.d." : pctText(g)}</span> : null}<span className="budget" data-testid={`synthesis-cat-budget-${x.id}`}>{ratio === null ? "non budgété" : `${pctFmt(ratio, 0)} budg.`}</span></p>
        </div>; })}
    </dl> : null}
    <section className="panel finance-section" data-testid="synthesis-seasonality">
      <div className="syn-section-head"><div><h2>Saisonnalité mensuelle — CA HT {p.year}</h2><p className="syn-sub">Courbes lissées et montant total au sommet de chaque colonne</p></div>
        {c ? <nav className="seg" aria-label="Affichage de la saisonnalité" data-testid="synthesis-season-mode">
          <a className="btn small" href={synthHref(p, { saison: null })} aria-current={!comparatif ? "page" : undefined}>Empilé par activité</a>
          <a className="btn small" href={synthHref(p, { saison: "comparatif" })} aria-current={comparatif ? "page" : undefined}>Comparatif mensuel</a>
        </nav> : null}</div>
      {comparatif || !d ? <BarChart testid="synthesis-seasonality-chart" smooth label={`Chiffre d'affaires HT par mois, ${p.year}${c ? ` contre ${c.previousYear}` : ""}${pb ? " et budget" : ""}`} mode="grouped" height={420}
          categories={abbr} categoryTitles={months.map(formatMonth)} unit="eur"
          series={[{ key: "current", name: `CA ${p.year}`, color: "var(--cat-credit)", values: months.map((m) => rep.ht.months[m]?.cents ?? null), reasons: months.map((m) => rep.ht.months[m]?.reason ?? null) }]}
          overlay={overlays(c ? months.map((m) => c.total.previous[m].cents) : null, pb ? months.map(budgetMonth) : null)} />
        : <BarChart testid="synthesis-seasonality-chart" smooth stackTotals noSegmentLabels label="Chiffre d'affaires HT par mois et par catégorie, avec le budget et l'année précédente" mode="stacked" height={420}
          categories={abbr} categoryTitles={months.map(formatMonth)} unit="eur"
          series={[...d.categories].filter((x) => x.count > 0).sort((a, b) => (b.total.cents ?? 0) - (a.total.cents ?? 0)).map((x) => ({ key: x.id, name: shortLabel(x.label), color: CAT_COLOR(x.id), values: months.map((m) => x.months[m]?.cents ?? null), reasons: months.map((m) => x.months[m]?.reason ?? null) }))}
          overlay={overlays(c ? months.map((m) => c.total.previous[m].cents) : null, pb ? months.map(budgetMonth) : null)} />}
    </section>
    <div className="syn-trio">
      {c ? <section className="panel finance-section" data-testid="synthesis-bridge">
        <div className="syn-section-head"><div><h2>Du CA {c.previousYear} au CA {c.year} (cascade)</h2><p className="syn-sub">Contribution nette par activité</p></div>{c.total.gap.cents !== null ? <span className={`syn-pill ${c.total.gap.cents >= 0 ? "up" : "down"}`}>{formatMoneyDisplay(c.total.gap.cents, "keur", true, 1)}</span> : null}</div>
        {bridge ? <><WaterfallChart testid="synthesis-bridge-chart" label={`Passage du CA HT ${c.previousYear} au CA HT ${c.year} par activité`} trend="gain" startLabel={`CA ${String(c.previousYear).slice(2)}`} endLabel={`CA ${String(c.year).slice(2)}`} start={bridge.start} end={bridge.end} steps={bridge.steps} unit="eur" />
          <div className="synthesis-drivers">
            <p className="syn-pill up" data-testid="synthesis-driver-up">Moteur : {best ? <><b>{best.label}</b> +{euros(best.value)}</> : "aucun"}</p>
            <p className="syn-pill down" data-testid="synthesis-driver-down">Repli : {worst ? <><b>{worst.label}</b> {euros(worst.value)}</> : "aucun"}</p>
          </div></> : <p className="nd">n.d. — un mois {c.previousYear} n&apos;est pas couvert par un fichier de factures.</p>}
      </section> : null}
      {cats.length ? <section className="panel finance-section" data-testid="synthesis-donut">
        <h2>Répartition hiérarchique</h2><p className="syn-sub">Anneau intérieur : pôles · extérieur : activités</p>
        <NestedDonut testid="synthesis-donut-chart" label="Répartition du CA HT par pôle et par activité" centerLabel="CA HT"
          inner={POLES.map((x) => ({ key: x.key, name: x.name, value: poleCur(x.cats), color: x.color }))}
          outer={sorted.map((x) => ({ key: x.id, name: shortLabel(x.label), value: x.cur, color: CAT_COLOR(x.id) }))} />
      </section> : null}
      {cats.length && vol ? <section className="panel finance-section" data-testid="synthesis-sankey">
        <h2>Flux de revenus</h2><p className="syn-sub">Volume d&apos;affaires ({mEur(vol.cents)}) → pôles → CA HT ({mEur(total)})</p>
        <Sankey testid="synthesis-sankey-chart" label="Du volume d'affaires au chiffre d'affaires HT, par pôle"
          sources={[{ key: "vol", name: "Volume d'affaires", sub: mEur(vol.cents), color: "#0F172A" }, { key: "hors", name: "Hors volume", color: "#94A3B8" }]}
          poles={POLES.map((x) => ({ key: x.key, name: x.name, value: poleCur(x.cats) ?? 0, sub: kEur(poleCur(x.cats)), color: x.color, from: x.volume ? "vol" : "hors" })).filter((x) => x.value > 0)}
          target={{ key: "ca", name: "CA HT", sub: mEur(total) }} />
        <p className="syn-sub">Survole les flux pour voir le CA de chaque pôle.</p>
      </section> : null}
    </div>
    {d ? <>
      <div className="syn-section-head syn-block-head"><div><h2>Histogrammes par activité</h2><p className="syn-sub">Colonnes mensuelles {p.year} avec totaux au sommet et courbes de comparaison lissées</p></div><span className="syn-pill budget">Mode actif : {modeLabel}</span></div>
      <div className="syn-grid3" data-testid="synthesis-activity-charts">
        {sorted.map((x) => { const cat = d.categories.find((y) => y.id === x.id); if (!cat) return null; const g = growth(x.cur, x.prev);
          return <section key={x.id} className="panel finance-section" data-testid={`synthesis-activity-${x.id}`}>
            <div className="syn-section-head"><h2><i className="dot" style={{ background: CAT_COLOR(x.id) }} aria-hidden="true" /> {shortLabel(x.label)}</h2>
              <span className="syn-tags"><b>{x.cur === null ? "n.d." : euros(x.cur)}</b>{c ? <Pill share={g} /> : null}{x.budget ? <span className="syn-pill budget">{pctFmt(x.cur !== null ? x.cur / x.budget : null, 0)}</span> : null}</span></div>
            <BarChart testid={`synthesis-activity-chart-${x.id}`} smooth label={`${x.label} : CA HT par mois`} mode="grouped" height={230} categories={abbr} categoryTitles={months.map(formatMonth)} unit="eur"
              series={[{ key: "current", name: String(p.year), color: CAT_COLOR(x.id), values: months.map((m) => cat.months[m]?.cents ?? null), reasons: months.map((m) => cat.months[m]?.reason ?? null) }]}
              overlay={overlays(c ? months.map((m) => catPrevMonth(x.id, m)) : null, bud ? months.map((m) => catBudgetMonth(x.id, m)) : null)} />
          </section>; })}
      </div>
    </> : null}
  </div>);
}

const budgetTotalOf = (pb: { total: FinanceCell } | null) => (pb && pb.total.cents !== null && pb.total.cents > 0 ? pb.total.cents : null);
const shiftMonth = (m: string, years: number) => `${Number(m.slice(0, 4)) + years}${m.slice(4)}`;
