import { Money } from "@/components/Money";
import { GlossaryLink } from "@/components/GlossaryLink";
import { BarChart, LineChart } from "@/components/charts";
import { unitFormat } from "@/components/charts/units";
import { formatDate, formatMonth } from "@/lib/dates";
import { formatEuros } from "@/lib/money";
import type { FinanceCell } from "@/lib/finance/types";
import type { FinanceViewProps } from "@/lib/finance/view-types";
import { VENTES_TERMS } from "@/lib/glossary/ventes";
import type { CategoryRow, PilotDashboard, RateResult } from "@/lib/sales/pilot";
import { REVENUE_CATEGORIES } from "@/lib/sales/revenue";
import { Tile } from "../studio-rh/masse-salariale/components";
import { themeStyle } from "./RevenueView";

// Tableau de bord de pilotage du CA : six cartes, puis quatre graphiques. Ce que les factures ne disent pas reste n.d., avec la
// source qui manque ; aucune valeur n'est complétée.

const bps = unitFormat("bps");
const nd = (reason: string | null | undefined) => <span className="nd" title={reason ?? "Montant non renseigné"}>n.d.</span>;
const amount = (cell: FinanceCell, signed = false) => (cell.cents === null ? nd(cell.reason) : <Money cents={cell.cents} signed={signed} />);
const pctText = (share: number | null) => (share === null ? "n.d." : `${share > 0 ? "+" : share < 0 ? "−" : ""}${Math.abs(share * 100).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`);
const trend = (cents: number | null) => (cents === null || cents === 0 ? undefined : cents > 0 ? "trend-good" : "trend-bad");
const ABBR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const short = (m: string) => ABBR[Number(m.slice(5, 7)) - 1];

/** Couleur stable de chaque catégorie de revenu (même couleur dans tous les graphiques). */
export const CATEGORY_COLOR: Record<CategoryRow["id"], string> = {
  dons: "var(--cat-dons)", credit: "var(--cat-credit)", gestion: "var(--cat-gestion)", partenariats: "var(--cat-partenariats)", divers: "var(--cat-divers)", transactions: "var(--cat-transactions)", "non-ventile": "var(--cat-non-ventile)",
};
const ACTIVITY_LABEL = { dons: "Dons", credit: "Crédit" } as const;

function Missing({ testid, title, what, source }: { testid: string; title: string; what: string; source: string }) {
  return <section className="panel finance-section pilot-missing" data-testid={testid}>
    <h2>{title}</h2>
    <p className="desc">{what}</p>
    <p className="nd">n.d. — {source}</p>
  </section>;
}

function RateValue({ r }: { r: RateResult }) {
  return r.bps === null ? <span className="nd" title={r.reason ?? undefined}>{r.reason?.startsWith("Non calculable") ? "Non calculable" : "n.d."}</span> : <>{bps.fmt(r.bps)}</>;
}

function Cards({ p, d }: { p: FinanceViewProps; d: PilotDashboard }) {
  const ca = d.ca;
  let cumul = 0;
  const cumulSpark = d.months.map((m) => (ca.current[m].cents === null ? null : (cumul += ca.current[m].cents!)));
  const b = d.budget;
  const rel = d.released;
  const f = d.forecast;
  return <dl className="facts ms-tiles pilot-cards" data-testid="pilot-cards">
    <Tile testid="pilot-ca" label="CA HT cumulé" main value={amount(ca.currentTotal)} nd={ca.currentTotal.cents === null} sparkline={cumulSpark}
      def={VENTES_TERMS.caFacture} slug={p.slug}
      compare={<span className="tile-foot"><b className={trend(ca.gap.cents)}>{pctText(ca.gapShare)}</b> vs {ca.previousYear} mêmes mois ({amount(ca.previousTotal)})</span>} />
    <Tile testid="pilot-budget" label="Écart au budget de CA" value={"reason" in b ? "n.d." : amount(b.gap, true)} nd={"reason" in b || b.gap.cents === null} ndLong
      def={VENTES_TERMS.ecartBudget} slug={p.slug}
      compare={<span className="tile-foot">{"reason" in b ? b.reason : <><b className={trend(b.gap.cents)}>{pctText(b.gapShare)}</b> · budget {amount(b.total)}{b.categories ? ` (${b.categories.map((c) => REVENUE_CATEGORIES.find((x) => x.id === c)?.label ?? c).join(", ")})` : ""}</>}</span>} />
    <Tile testid="pilot-released" label="Financement débloqué" value={"reason" in rel ? "n.d." : amount(rel.total)} nd={"reason" in rel || rel.total.cents === null} ndLong
      sparkline={"reason" in rel ? undefined : d.months.map((m) => rel.months[m].cents)} def={VENTES_TERMS.debloque} slug={p.slug}
      compare={<span className="tile-foot">{"reason" in rel ? rel.reason : <>{rel.byActivity.map((a) => <span key={a.activity}>{ACTIVITY_LABEL[a.activity]} {amount(a.gross)} · </span>)}net versé aux porteurs {amount(rel.net)}<br />FCT1 / FCT2 / autres : n.d. (répartition des financeurs non chargée)</>}</span>} />
    <Tile testid="pilot-rate" label="Taux de commission effectif" value={<span className="pilot-rates">{d.activity !== "credit" ? <span>Dons <b><RateValue r={d.rates.dons} /></b></span> : null}{d.activity !== "dons" ? <span>Crédit <b><RateValue r={d.rates.credit} /></b></span> : null}</span>}
      def={VENTES_TERMS.tauxEffectif} slug={p.slug}
      compare={(() => { const rs = d.activity === "all" ? [d.rates.dons, d.rates.credit] : [d.rates[d.activity]]; const n = rs.reduce((t, r) => t + r.invoices, 0), x = rs.reduce((t, r) => t + r.excluded, 0);
        return <span className="tile-foot">Σ frais HT ÷ Σ volumes, mêmes factures · {n} facture(s){x ? ` · ${x} exclue(s) (volume illisible)` : ""}</span>; })()} />
    <Tile testid="pilot-potential" label="Commissions potentielles en attente de conditions" value="n.d." nd ndLong def={VENTES_TERMS.commissionsPotentielles} slug={p.slug}
      compare={<span className="tile-foot">Potentiel, non comptabilisé. Demande l&apos;export des dossiers : conditions suspensives restant à lever et conditions tarifaires.</span>} />
    <Tile testid="pilot-forecast" label="Prévision de CA à 90 jours" value={"reason" in f ? "n.d." : <Money cents={f.total} />} nd={"reason" in f} ndLong
      def={VENTES_TERMS.previsionIdentifiee} slug={p.slug}
      compare={<span className="tile-foot">{"reason" in f ? f.reason : <>Prévision sur dossiers identifiés : {f.months.map((m) => <span key={m}>{short(m)} {formatEuros(f.values[m])} · </span>)}<br />« {f.line} » échéancés seulement ; collectes en attente n.d. · Potentiel non daté : {formatEuros(f.undatedCents)} ({f.unknownCadence} projet(s))</>}</span>} />
  </dl>;
}

function RevenueChart({ d }: { d: PilotDashboard }) {
  const f = "reason" in d.forecast ? null : d.forecast;
  const months = [...d.months, ...(f?.months ?? [])];
  const isActual = (m: string) => d.months.includes(m);
  const budget = "reason" in d.budget ? null : d.budget;
  const cell = (r: Record<string, FinanceCell>, m: string) => (isActual(m) ? r[m]?.cents ?? null : null);
  const gap = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);
  return <LineChart testid="pilot-chart-revenue" label="Chiffre d'affaires HT par mois : réalisé, année précédente, budget et prévision sur dossiers identifiés"
    categories={months.map(short)} categoryTitles={months.map(formatMonth)} unit="eur" zero height={300}
    series={[
      { key: "previous", name: `${d.ca.previousYear} (mêmes mois)`, color: "var(--year-previous, var(--chart-7))", values: months.map((m) => cell(d.ca.previous, m)), reasons: months.map((m) => (isActual(m) ? d.ca.previous[m].reason : "mois de prévision")) },
      { key: "actual", name: "Réalisé", area: true, color: "var(--year-current, var(--chart-1))", values: months.map((m) => cell(d.ca.current, m)), reasons: months.map((m) => (isActual(m) ? d.ca.current[m].reason : "après la date d'arrêté")) },
      ...(budget ? [{ key: "budget", name: "Budget", dashed: true, color: "var(--chart-ink)", values: months.map((m) => cell(budget.months, m)), reasons: months.map((m) => (isActual(m) ? budget.months[m].reason : "hors période")) }] : []),
      ...(f ? [{ key: "forecast", name: `Prévision (${f.line} échéancés)`, dashed: true, area: true, color: "var(--cat-gestion)", values: months.map((m) => (m in f.values ? f.values[m] : null)), reasons: months.map(() => "avant la date d'arrêté") }] : []),
    ]}
    extraTip={months.map((m) => {
      if (!isActual(m)) return [];
      const a = d.ca.current[m].cents;
      const rows = [{ name: "Écart vs N-1", value: (() => { const g = gap(a, d.ca.previous[m].cents); return g === null ? "n.d." : formatEuros(g); })() }];
      if (budget) rows.push({ name: "Écart au budget", value: (() => { const g = gap(a, budget.months[m].cents); return g === null ? "n.d." : formatEuros(g); })() });
      return rows;
    })}
    note={f ? "Prévision limitée aux dossiers identifiés : frais de gestion déjà échéancés. Les collectes en attente ne sont pas projetées (export des dossiers non chargé)." : budget ? undefined : "Aucun budget : la série budget apparaît quand un budget de CA est saisi dans les Réglages du chiffre d’affaires."} />;
}

function CategoryChart({ d }: { d: PilotDashboard }) {
  const shown = d.categories.filter((c) => c.count > 0 || c.id !== "non-ventile");
  const total = d.ca.currentTotal;
  return <>
    <BarChart testid="pilot-chart-categories" label="Chiffre d'affaires HT par mois, empilé par catégorie de revenu" mode="stacked"
      categories={d.months.map(short)} categoryTitles={d.months.map(formatMonth)} unit="eur"
      series={shown.map((c) => ({ key: c.id, name: c.label, color: CATEGORY_COLOR[c.id], values: d.months.map((m) => c.months[m].cents), reasons: d.months.map((m) => c.months[m].reason) }))} />
    <details className="revenue-detail"><summary>Détail par catégorie</summary><div className="revenue-detail-body">
      <div className="table-wrap"><table className="data-table" data-testid="pilot-categories-table">
        <thead><tr><th scope="col">Catégorie</th><th scope="col" className="num">Factures</th><th scope="col" className="num">CA HT</th><th scope="col" className="num">Part</th></tr></thead>
        <tbody>{d.categories.map((c) => <tr key={c.id}><th scope="row"><i className="swatch" style={{ background: CATEGORY_COLOR[c.id] }} aria-hidden="true" /> {c.label}</th><td className="num">{c.count}</td><td className="num">{amount(c.total)}</td>
          <td className="num">{c.total.cents === null || !total.cents ? "n.d." : `${((c.total.cents / total.cents) * 100).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`}</td></tr>)}
          <tr className="finance-result"><th scope="row">CA HT total</th><td className="num">{d.categories.reduce((t, c) => t + c.count, 0)}</td><td className="num">{amount(total)}</td><td className="num">{d.reconciled === null ? "n.d." : d.reconciled ? "réconcilié" : "écart"}</td></tr>
        </tbody>
      </table></div>
    </div></details>
  </>;
}

export function PilotBoard({ p }: { p: FinanceViewProps }) {
  const r = p.revenue;
  const d = r?.pilot ?? null;
  const settings = `/e/${p.slug}/studio-finance?vue=revenue&reglages=1`;
  if (!d) return <section className="panel finance-section"><h2>Tableau de bord du chiffre d&apos;affaires</h2>
    <p className="notice" data-testid="revenue-nd">n.d. — aucun fichier de factures clients appliqué. <a href={`/e/${p.slug}/donnees/sales`}>Déposer les factures dans Données</a> · <a href={`/e/${p.slug}/studio-finance?vue=revenue&demo=1`} data-testid="pilot-demo-link">Voir la démo (données fictives)</a></p></section>;
  return <div className="revenue-theme pilot" style={themeStyle(r?.rules?.value.colors)} data-testid="pilot-board">
    {r?.demo ? <p className="notice pilot-demo" data-testid="pilot-demo">Démo — données fictives. Aucun fichier de factures n&apos;est appliqué dans cet espace.</p> : null}
    <p className="pilot-asof desc" data-testid="pilot-asof">
      Arrêté au {d.asOf ? formatDate(d.asOf) : "n.d."}
      {r?.ledger?.appliedAt ? <> · actualisé le {formatDate(r.ledger.appliedAt.slice(0, 10))}</> : null}
      {d.activity !== "all" ? <> · activité : {ACTIVITY_LABEL[d.activity]}</> : null}
      {d.unattached && d.unattached.count ? <> · hors filtre : {d.unattached.count} facture(s) sans activité ({formatEuros(d.unattached.cents)})</> : null}
      {!d.configured && !r?.demo ? <> · <a href={settings} data-testid="pilot-configure">Rattacher chaque ligne à une catégorie et une activité</a></> : null}
    </p>
    <Cards p={p} d={d} />
    <div className="revenue-board">
      <section className="panel finance-section" data-testid="pilot-revenue">
        <h2>CA réalisé, budget et prévision<GlossaryLink slug={p.slug} term={VENTES_TERMS.previsionIdentifiee} /></h2>
        <RevenueChart d={d} />
      </section>
      <section className="panel finance-section" data-testid="pilot-categories">
        <h2>Par source de revenu<GlossaryLink slug={p.slug} term={VENTES_TERMS.categorieRevenu} /></h2>
        <CategoryChart d={d} />
      </section>
    </div>
    <div className="revenue-duo">
      <Missing testid="pilot-status" title="Dossiers par statut" what="Collecte en cours · collecte terminée, conditions en attente · conditions levées, décaissement en attente · décaissement réalisé : nombre de dossiers et montants."
        source="export des dossiers du back-office non chargé (statut, date de clôture, conditions, déblocage)." />
      <Missing testid="pilot-heatmap" title="Dossiers en attente : ancienneté × motif" what="Ancienneté depuis la clôture de la collecte, croisée avec le motif principal de blocage ; montants et commissions potentielles au clic."
        source="export des dossiers du back-office non chargé (conditions suspensives et leurs motifs)." />
    </div>
  </div>;
}
