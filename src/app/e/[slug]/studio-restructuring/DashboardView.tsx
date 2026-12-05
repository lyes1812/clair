import "@/styles/masse-salariale.css";
import "@/styles/restructuring.css";
import "@/styles/cap13-dossier.css";
import { Money, MoneyUnitLabel } from "@/components/Money";
import { ExportMenu } from "@/components/ExportMenu";
import { FamilyTabs } from "@/components/FamilyTabs";
import { LineChart } from "@/components/charts/LineChart";
import type { ChartSeries } from "@/components/charts/shared";
import { formatDate } from "@/lib/dates";
import { WEEK_COUNT } from "@/lib/restructuring/crisis/cashplan";
import type { DashboardContext } from "@/lib/restructuring/crisis/dashboard-context";
import type { DashboardAlert } from "@/lib/restructuring/crisis/dashboard";
import { RANKS } from "@/lib/restructuring/crisis/model";
import { RESTRUCTURING_VIEWS as VIEWS } from "@/lib/restructuring/views";
import { DossierSection, type DossierActions } from "./DossierSection";
import { ChartGuard, PanelHead, ReadDetails, Tile } from "../studio-rh/masse-salariale/components";

type Props = DashboardContext & { dossierActions?: DossierActions };
const LEVEL_LABEL = { fort: "Avertissement fort", avertissement: "Avertissement", information: "Information" } as const;
const ratioText = (hundredths: number) => (hundredths / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function href(p: Props, view: string) {
  const query = new URLSearchParams({ vue: view });
  if (view === "crisis" || view === "cash" || view === "dashboard") {
    if (p.exercise) query.set("exercice", p.exercise.filename);
    if (p.asOf) query.set("date", p.asOf);
  } else {
    if (p.reference) query.set("reference", p.reference);
    if (p.projet) query.set("projet", p.projet);
  }
  return `/e/${p.slug}/studio-restructuring?${query}`;
}
function targetHref(p: Props, target: DashboardAlert["target"]) {
  if (target === "fec") return `/e/${p.slug}/donnees/fec`;
  if (target === "bank") return `/e/${p.slug}/donnees/bank`;
  if (target === "categories") return `/e/${p.slug}/donnees/bank/categories`;
  if (target === "aged") return `/e/${p.slug}/donnees/aged`;
  return href(p, target);
}

function Reading() {
  return <div className="ms-read restructuring-read"><p className="source-badge"><span>Source :</span><strong>Vues Trésorerie et dettes et Trésorerie 13 semaines, sans autre calcul</strong></p><ReadDetails>
    <p><strong>Rupture et point bas</strong> : ceux du plan de base et de chaque scénario enregistré, calculés comme dans la vue Trésorerie 13 semaines. Le solde est lu en fin de semaine.</p>
    <p><strong>Actif disponible</strong> : soldes débiteurs des comptes de banque et de caisse du FEC à la date d’arrêté (51 hors 519, 53, 54), plus l’autorisation de découvert saisie et non tirée (découvert autorisé − découverts tirés à la même date). Sans découvert autorisé saisi, aucune autorisation n’est comptée.</p>
    <p><strong>Passif exigible échu</strong> : créances du passif dont l’échéance est au plus tard à la date d’arrêté, hors charges à payer et factures payées depuis. Une créance sans échéance n’est pas comptée comme échue.</p>
    <p><strong>Ratio</strong> : actif disponible ÷ passif exigible échu, arrondi au centième. C’est un indicateur : l’état de cessation des paiements est une appréciation juridique réservée au professionnel.</p>
    <p><strong>Premiers créanciers</strong> : créances du passif exigible regroupées par nature et par créancier (compte auxiliaire, sinon nom), classées par montant dû décroissant.</p>
  </ReadDetails></div>;
}

function Filters({ p }: { p: Props }) {
  if (!p.exercise) return null;
  return <form method="get" className="filters bar restructuring-filters" data-testid="dashboard-filters" aria-label="Exercice et date d’arrêté du FEC">
    <input type="hidden" name="vue" value="dashboard" />
    <div className="field-row"><label htmlFor="dash-exercise">Exercice lu (FEC ou Pennylane)</label><select id="dash-exercise" name="exercice" className="select" defaultValue={p.exercise.filename}>{p.exercises.map((e) => <option key={e.filename} value={e.filename}>{formatDate(e.firstDate)} → {formatDate(e.lastDate)} · {e.filename}</option>)}</select></div>
    <div className="field-row"><label htmlFor="dash-date">Date d’arrêté</label><input id="dash-date" name="date" type="date" className="input" min={p.exercise.firstDate} max={p.exercise.lastDate} defaultValue={p.asOf ?? p.exercise.lastDate} /></div>
    <button type="submit" className="btn primary">Afficher</button>
  </form>;
}

function Tiles({ p }: { p: Props }) {
  const base = p.scenarios?.rows[0] ?? null;
  const ratio = p.ratio;
  const echu = p.claims.kind === "value" ? p.claims.totals.echuCents : null;
  return <dl className="facts ms-tiles four restructuring-tiles" data-testid="dashboard-tiles">
    <Tile testid="dashboard-tile-rupture" main label="Rupture du plan de base" nd={!base} value={!base ? "n.d." : base.rupture ? `Semaine ${base.rupture.week}` : "Aucune"} lead={!base ? (p.plan.kind === "nd" ? p.plan.reason : "Plan illisible.") : base.rupture ? `Du ${formatDate(base.rupture.from)} au ${formatDate(base.rupture.to)}` : `Sur ${WEEK_COUNT} semaines`} />
    <Tile testid="dashboard-tile-low" label="Point bas du plan de base" nd={!base} value={base ? <Money cents={base.lowPoint.cents} signed /> : "n.d."} lead={base ? `Fin de semaine ${base.lowPoint.week} · ${formatDate(base.lowPoint.to)}` : undefined} />
    <Tile testid="dashboard-tile-ratio" label="Actif disponible / passif échu" nd={ratio.kind === "nd"} value={ratio.kind === "nd" ? "n.d." : ratioText(ratio.hundredths)} lead={ratio.kind === "nd" ? ratio.reason : "Indicateur seulement : appréciation juridique réservée au professionnel."} />
    <Tile testid="dashboard-tile-echu" label="Passif exigible échu" nd={echu === null} value={echu === null ? "n.d." : <Money cents={echu} />} lead={p.claims.kind === "nd" ? p.claims.reason : `Au ${formatDate(p.claims.asOf)}`} />
  </dl>;
}

function Assets({ p }: { p: Props }) {
  const a = p.assets;
  return <section className="panel restructuring-section" data-testid="dashboard-assets"><PanelHead title="Actif disponible et passif exigible échu" desc={<>À la date d’arrêté du FEC · montants en <MoneyUnitLabel /></>} />
    {a.kind === "nd" ? <p className="nd" data-testid="dashboard-assets-nd">n.d. — {a.reason}</p> : <div className="table-wrap"><table className="data-table" data-testid="dashboard-assets-table"><tbody>
      <tr><th scope="row">Disponibilités (soldes débiteurs 51 hors 519, 53, 54)</th><td className="num"><Money cents={a.availableCents} /></td></tr>
      <tr><th scope="row">Découverts tirés à la même date</th><td className="num">{a.drawnCents ? <Money cents={a.drawnCents} /> : "—"}</td></tr>
      <tr><th scope="row">Découvert autorisé saisi</th><td className="num">{a.overdraftCents === null ? <span className="nd">n.d. — non saisi</span> : <Money cents={a.overdraftCents} />}</td></tr>
      <tr><th scope="row">Autorisation non tirée</th><td className="num">{a.undrawnCents === null ? <span className="nd">non comptée</span> : <Money cents={a.undrawnCents} />}</td></tr>
      <tr className="cash-total" data-row="assets"><th scope="row">Actif disponible</th><td className="num"><Money cents={a.totalCents} /></td></tr>
      <tr className="cash-total" data-row="echu"><th scope="row">Passif exigible échu</th><td className="num">{p.claims.kind === "value" ? <Money cents={p.claims.totals.echuCents} /> : <span className="nd">n.d. — {p.claims.reason}</span>}</td></tr>
    </tbody></table></div>}
  </section>;
}

function Scenarios({ p }: { p: Props }) {
  if (!p.scenarios) return <section className="panel restructuring-section" data-testid="dashboard-scenarios"><PanelHead title="Trésorerie à 13 semaines" desc="Plan de base et scénarios" /><p className="nd">n.d. — {p.plan.kind === "nd" ? p.plan.reason : "Plan de trésorerie enregistré illisible."}</p></section>;
  const rows = p.scenarios.rows;
  const plan = p.plan.kind === "value" ? p.plan : null;
  const series: ChartSeries[] = rows.map((r, i) => ({ key: r.id ?? "base", name: r.name, values: r.closings, color: `var(--chart-${(i % 6) + 1})`, dashed: i > 0 }));
  const axis = plan ? plan.weeks.map((w) => `S${w.index}`) : [];
  const titles = plan ? plan.weeks.map((w) => `Semaine ${w.index} · ${formatDate(w.from)} → ${formatDate(w.to)}`) : [];
  return <section className="panel restructuring-section" data-testid="dashboard-scenarios"><PanelHead title="Trésorerie à 13 semaines : plan de base et scénarios" desc={<>Soldes de fin de semaine · seuil de rupture : {plan?.floor.source === "decouvert" ? <>découvert autorisé de <Money cents={-plan.floor.cents} /></> : "zéro (découvert autorisé non saisi)"}</>} />
    <ChartGuard testid="dashboard-curve" title="Soldes de fin de semaine" series={series}><LineChart testid="dashboard-curve" label="Soldes de fin de semaine du plan de base et des scénarios" categories={axis} categoryTitles={titles} series={series} unit="eur" zero height={280} /></ChartGuard>
    <div className="table-wrap"><table className="data-table" data-testid="dashboard-scenarios-table"><thead><tr><th scope="col">Plan</th><th scope="col">Rupture</th><th scope="col" className="num">Point bas</th><th scope="col" className="num">Solde fin S{WEEK_COUNT}</th><th scope="col" className="num">Reporté après S{WEEK_COUNT}</th></tr></thead><tbody>
      {rows.map((r) => <tr key={r.id ?? "base"} data-scenario={r.id ?? "base"}><th scope="row">{r.id ? <a href={`${href(p, "cash")}&scenario=${r.id}#cash-scenario`}>{r.name}</a> : r.name}{r.inapplicable ? <small className="desc" style={{ display: "block" }}>{r.inapplicable} mesure{r.inapplicable > 1 ? "s" : ""} non appliquée{r.inapplicable > 1 ? "s" : ""}</small> : null}</th>
        <td data-cell="rupture">{r.rupture ? `Semaine ${r.rupture.week} (${formatDate(r.rupture.to)})` : "Aucune"}</td>
        <td className="num" data-cell="low"><Money cents={r.lowPoint.cents} signed /><small className="desc" style={{ display: "block" }}>S{r.lowPoint.week}</small></td>
        <td className="num" data-cell="end"><Money cents={r.endCents} signed /></td>
        <td className="num" data-cell="beyond">{r.id ? <Money cents={r.beyondCents} /> : "—"}</td></tr>)}
    </tbody></table></div>
    {p.scenarios.unavailable.map((u) => <p className="nd" key={u}>Scénario n.d. — {u}</p>)}
    {rows.length === 1 ? <p className="desc">Aucun scénario enregistré : crée-en un dans la vue <a href={href(p, "cash")}>Trésorerie 13 semaines</a>.</p> : null}
  </section>;
}

function Creditors({ p }: { p: Props }) {
  const c = p.creditors;
  const rank = (r: string | null) => r === null ? <span className="nd">non saisi</span> : r === "mixte" ? "Mixte" : RANKS.find((x) => x.id === r)!.label;
  return <section className="panel restructuring-section" data-testid="dashboard-creditors"><PanelHead title="Dix premiers créanciers" desc={c ? `${c.top.length} sur ${c.count} créanciers du passif exigible · montants en euros` : "Passif exigible"} />
    {!c ? <p className="nd">n.d. — {p.claims.kind === "nd" ? p.claims.reason : ""}</p> : c.top.length === 0 ? <p className="desc">Aucune créance exigible à la date d’arrêté.</p> : <>
      <div className="table-wrap scroll restructuring-scroll" tabIndex={0} role="region" aria-label="Dix premiers créanciers"><table className="data-table" data-testid="dashboard-creditors-table"><thead><tr><th scope="col">#</th><th scope="col">Créancier</th><th scope="col">Nature</th><th scope="col">Rang</th><th scope="col" className="num">Échu</th><th scope="col" className="num">À échoir</th><th scope="col" className="num">Sans échéance</th><th scope="col" className="num">Total dû</th></tr></thead><tbody>
        {c.top.map((g, i) => <tr key={`${g.nature}-${g.creditor}`} data-rank={i + 1}><td>{i + 1}</td><th scope="row">{g.creditor}{g.count > 1 ? <small className="desc"> · {g.count} créances</small> : null}</th><td>{g.natureLabel}</td><td>{rank(g.rank)}</td>
          <td className="num">{g.echuCents ? <Money cents={g.echuCents} /> : "—"}</td><td className="num">{g.aEchoirCents ? <Money cents={g.aEchoirCents} /> : "—"}</td><td className="num">{g.ndCents ? <Money cents={g.ndCents} /> : "—"}</td><td className="num" data-cell="total"><Money cents={g.totalCents} /></td></tr>)}
      </tbody><tfoot><tr className="cash-total"><th scope="row" colSpan={7}>Dix premiers / passif exigible</th><td className="num" data-cell="top"><Money cents={c.topCents} /><small className="desc" style={{ display: "block" }}>sur <Money cents={c.totalCents} /></small></td></tr></tfoot></table></div>
      <p className="desc">Détail par créance, rang et échéance : vue <a href={href(p, "crisis")}>Trésorerie et dettes</a>.</p>
    </>}
  </section>;
}

function Alerts({ p }: { p: Props }) {
  return <section className="panel restructuring-section" data-testid="dashboard-alerts"><PanelHead title="Alertes de contrôle" desc={`${p.alerts.length} alerte${p.alerts.length > 1 ? "s" : ""} · rien n’est résolu ni masqué ici : chaque lien mène à l’écran où corriger`} />
    {p.alerts.length ? <div className="table-wrap"><table className="data-table" data-testid="dashboard-alerts-table"><thead><tr><th scope="col">Niveau</th><th scope="col">Source</th><th scope="col">Constat</th><th scope="col"><span className="sr-only">Corriger</span></th></tr></thead><tbody>{p.alerts.map((a, i) => <tr key={i} data-level={a.level}><td><strong className={a.level === "fort" ? "trend-bad" : undefined}>{LEVEL_LABEL[a.level]}</strong></td><th scope="row">{a.source}</th><td>{a.text}</td><td><a className="btn hs-compact" href={targetHref(p, a.target)}>Ouvrir</a></td></tr>)}</tbody></table></div> : <p className="desc" data-testid="dashboard-alerts-none">Aucune alerte sur les sources lues.</p>}
  </section>;
}

export function DashboardView(p: Props) {
  const exportHref = href(p, "cash").replace("/studio-restructuring?", "/studio-restructuring/cap13-export?");
  return <div className="restructuring-view" data-testid="studio-restructuring-dashboard">
    <header className="restructuring-header"><div className="ms-head"><span className="label">Studio Restructuring</span><h1>{VIEWS.find((view) => view.id === "dashboard")?.label}</h1><p className="desc">Quand la trésorerie rompt-elle, que doit l’entreprise, et à qui ?</p></div>{p.canEdit && (p.plan.kind === "value" || p.position.kind === "value") ? <ExportMenu testid="cap13-export" options={[{ label: "Dossier de crise (Excel)", href: exportHref, testid: "cap13-export-xlsx" }, { label: "Dossier de crise (PDF)", href: exportHref.replace("/cap13-export?", "/cap13-dossier?"), testid: "cap13-export-pdf" }]} /> : null}</header>
    <FamilyTabs current="dashboard" label="Vues du Studio Restructuring" testid="restructuring-tabs" tabs={VIEWS.map((view) => ({ key: view.id, label: view.label, href: href(p, view.id) }))} />
    <Reading />
    <Filters p={p} />
    {p.notices.length ? <ul className="restructuring-notices" data-testid="dashboard-notices">{p.notices.map((n) => <li className="notice" key={n}>{n}</li>)}</ul> : null}
    <Tiles p={p} />
    <Scenarios p={p} />
    <Creditors p={p} />
    <Assets p={p} />
    <Alerts p={p} />
    <DossierSection p={p} actions={p.dossierActions} />
  </div>;
}

export default DashboardView;
