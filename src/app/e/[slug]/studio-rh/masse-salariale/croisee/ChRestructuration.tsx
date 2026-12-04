import "@/styles/croisee-library-projects.css";
import { Money } from "@/components/Money";
import { SearchableSelect } from "@/components/SearchableSelect";
import { BarChart, LineChart, type ChartSeries } from "@/components/charts";
import { companyAddress } from "@/lib/company-routing";
import { loadCroiseeProjects, projectWorkspaceHref } from "@/lib/croisee/projects";
import { formatDate, formatMonth } from "@/lib/dates";
import { fmtEtp4 } from "@/lib/rh/kpi/format";
import { nonRecurringBreakdown, type Metric } from "@/lib/restructuring/model";
import { CompanyDocumentError } from "@/lib/reporting/company-document-store";
import { ChartGuard, Tile } from "../components";
import type { CroiseeContext } from "./context";

const reasonOf = (metric: Metric) => metric.reason ?? "Valeur non disponible dans les scénarios comparés.";
function Value({ metric, etp = false, signed = false }: { metric: Metric; etp?: boolean; signed?: boolean }) {
  return metric.value === null ? <span className="nd" title={reasonOf(metric)}>n.d.</span> : etp ? <>{signed && metric.value > 0 ? "+" : ""}{fmtEtp4(metric.value)} ETP</> : <Money cents={metric.value} signed={signed} />;
}
function Cell({ metric, etp = false, signed = false }: { metric: Metric; etp?: boolean; signed?: boolean }) {
  return <><Value metric={metric} etp={etp} signed={signed} />{metric.value === null && <small>{reasonOf(metric)}</small>}</>;
}
const statusLabel = (value: string) => value === "fige" ? "Figé" : value === "brouillon" ? "Brouillon" : value;

export default async function ChRestructuration({ ctx }: { ctx: CroiseeContext }) {
  let data;
  try { data = await loadCroiseeProjects(ctx); }
  catch (error) { if (!(error instanceof CompanyDocumentError)) throw error; return <section className="panel"><h3>Restructuration</h3><p className="error">{error.message}</p></section>; }
  const model = data.model;
  const selected = { reference: data.reference?.id, proposal: data.proposal?.id };
  const hidden = Object.entries(ctx.state).filter(([key, value]) => typeof value === "string" && value && !["chapitre", "reference", "projet", "societe"].includes(key));
  const options = data.options.map(row => ({ value: row.id, label: `${row.name} · ${formatMonth(row.firstMonth)} → ${formatMonth(row.lastMonth)} · ${statusLabel(row.status)}` }));
  const costs: ChartSeries[] = [
    { key: "reference", name: "Référence", color: "var(--chart-2)", values: model.months.map(m => m.referenceCost.value), reasons: model.months.map(m => m.referenceCost.reason) },
    { key: "projet", name: "Projet", color: "var(--chart-1)", values: model.months.map(m => m.proposalCost.value), reasons: model.months.map(m => m.proposalCost.reason) },
  ];
  const cumulative: ChartSeries[] = [{ key: "cumul", name: "Économie nette cumulée", color: "var(--chart-1)", values: model.months.map(m => m.cumulative.value), reasons: model.months.map(m => m.cumulative.reason) }];
  const titles = model.months.map(m => formatMonth(m.month));
  const axis = model.months.map(m => `${m.month.slice(5)}/${m.month.slice(2, 4)}`);
  const breakdown = nonRecurringBreakdown(data.proposal);
  const hypothesesHref = (scenarioId?: string, view?: string) => {
    const query = new URLSearchParams();
    if (scenarioId) query.set("scenario", scenarioId);
    if (view) query.set("vue", view);
    return companyAddress(`/e/${ctx.slug}/studio-rh/hypotheses${query.size ? `?${query}` : ""}`, ctx.workspace.company?.id);
  };
  return <div className="cx-projects" data-testid="cx-projects">
    <section className="panel cx-projects-section"><div className="cx-projects-head"><div><h3>Référence et projet</h3><p className="desc">Scénarios de {ctx.workspace.company?.name ?? "la société sélectionnée"} · sélection explicite, même base figée et même horizon.</p></div><a className="btn" href={projectWorkspaceHref(ctx, selected)}>Ouvrir Studio Restructuring</a></div>
      <form method="get" action={ctx.base} className="filters bar cx-projects-filters cx-library-screen-only" aria-label="Scénarios de restructuration à comparer" data-testid="cx-projects-filters">
        <input type="hidden" name="chapitre" value="restructuration" /><input type="hidden" name="societe" value={ctx.workspace.company?.id ?? ""} />{hidden.map(([key, value]) => <input type="hidden" name={key} value={value ?? ""} key={key} />)}
        <label htmlFor="cx-projects-reference">Scénario de référence<SearchableSelect id="cx-projects-reference" className="select" name="reference" defaultValue={data.reference?.id ?? ""} required searchLabel="Scénario de référence" options={[{ value: "", label: "Choisir la référence…", disabled: true }, ...options]} /></label>
        <label htmlFor="cx-projects-projet">Scénario du projet<SearchableSelect id="cx-projects-projet" className="select" name="projet" defaultValue={data.proposal?.id ?? ""} required searchLabel="Scénario du projet" options={[{ value: "", label: "Choisir le projet…", disabled: true }, ...options]} /></label><button className="btn primary">Comparer</button>
      </form>
      {data.canEdit && <a className="btn cx-library-screen-only" href={hypothesesHref(data.reference?.id)}>Préparer ou dupliquer un scénario</a>}
      {data.options.length === 0 && <p className="desc">Aucun scénario pour cette société. {data.canEdit && <a href={hypothesesHref()}>Créer la référence dans les Hypothèses budgétaires</a>}</p>}
      {data.notices.map((notice, i) => <p className="error" key={i}>{notice}</p>)}
      <dl className="cx-projects-sources">{([["Référence", data.reference], ["Projet", data.proposal]] as const).map(([label, scenario]) => <div key={label}><dt>{label}</dt><dd>{scenario ? <><strong>{scenario.name}</strong> · {statusLabel(scenario.status)}<small>Horizon : {formatMonth(scenario.firstMonth)} → {formatMonth(scenario.lastMonth)} · base de {formatMonth(scenario.base.refMonth).toLowerCase()} · lecture du {formatDate(scenario.base.readAt.slice(0, 10))}.</small><a className="cx-library-screen-only" href={hypothesesHref(scenario.id, "postes")}>{data.canEdit && scenario.status === "brouillon" ? "Modifier les hypothèses" : "Ouvrir les hypothèses"}</a></> : "n.d. — scénario non sélectionné"}</dd></div>)}</dl>
    </section>
    {model.kind === "nd" && <section className="panel cx-projects-section" data-testid="cx-projects-unavailable"><h3>Comparaison</h3><p className="desc"><strong className="nd">n.d.</strong> — {model.reason}</p></section>}
    <dl className="facts ms-tiles four cx-tiles cx-projects-tiles" data-testid="cx-projects-metrics">
      <Tile testid="cx-projects-reference" label="Coût de référence sur l’horizon" value={<Value metric={model.totals.referenceCost} />} nd={model.totals.referenceCost.value === null} compare={model.totals.referenceCost.reason ?? "Coût employeur projeté"} />
      <Tile testid="cx-projects-projet" label="Coût du projet sur l’horizon" value={<Value metric={model.totals.proposalCost} />} nd={model.totals.proposalCost.value === null} compare={model.totals.proposalCost.reason ?? "Coûts ponctuels et remplacements inclus"} />
      <Tile testid="cx-projects-economie" label="Économie nette sur l’horizon" value={<Value metric={model.totals.savings} signed />} nd={model.totals.savings.value === null} compare={model.totals.savings.reason ?? "Référence − projet · coûts ponctuels déjà inclus"} />
      <Tile testid="cx-projects-equilibre" label="Retour à l’équilibre cumulé" value={model.payback.month ? formatMonth(model.payback.month) : "n.d."} nd={!model.payback.month} compare={model.payback.reason} />
      <Tile testid="cx-projects-ponctuels" label="Coûts ponctuels supplémentaires" value={<Value metric={model.totals.transitionCost} signed />} nd={model.totals.transitionCost.value === null} compare={model.totals.transitionCost.reason ?? "Projet − référence · déjà inclus"} />
      <Tile testid="cx-projects-sorties" label="Coûts de sortie du projet" value={<Value metric={model.totals.exitCost} />} nd={model.totals.exitCost.value === null} compare={model.totals.exitCost.reason ?? "Montants saisis · déjà inclus"} />
      <Tile testid="cx-projects-remplacements" label="Remplacements liés du projet" value={<Value metric={model.totals.replacementCost} />} nd={model.totals.replacementCost.value === null} compare={model.totals.replacementCost.reason ?? "Coût employeur sur l’horizon · déjà inclus"} />
      <Tile testid="cx-projects-etp" label="Écart ETP au dernier mois" value={<Value metric={model.endEtpDelta} etp signed />} nd={model.endEtpDelta.value === null} compare={model.endEtpDelta.reason ?? "Stock fin de mois · référence − projet"} />
    </dl>
    {model.months.length > 0 && <>
      <div className="cx-projects-charts"><section className="panel cx-projects-section"><h3>Coût employeur mensuel</h3><ChartGuard testid="cx-projects-costs" title="Coût employeur mensuel" series={costs}><LineChart testid="cx-projects-costs" label="Coût employeur mensuel de référence et du projet" categories={axis} categoryTitles={titles} series={costs} unit="eur" height={280} /></ChartGuard></section><section className="panel cx-projects-section"><h3>Économie nette cumulée</h3><ChartGuard testid="cx-projects-cumulative" title="Économie nette cumulée" series={cumulative}><BarChart testid="cx-projects-cumulative" label="Économie nette cumulée de la référence moins le projet" categories={axis} categoryTitles={titles} series={cumulative} unit="eur" height={280} /></ChartGuard></section></div>
      <section className="panel cx-projects-section"><h3>Suivi mensuel sur l’horizon</h3><p className="desc">Coûts ponctuels et remplacements déjà inclus dans le coût du projet. Les ETP sont des stocks contractuels de fin de mois.</p><div className="table-wrap scroll cx-projects-table-wrap" tabIndex={0} role="region" aria-label="Coûts et ETP mensuels du projet"><table className="data-table cx-projects-table" data-testid="cx-projects-monthly"><thead><tr><th>Mois</th><th>Référence</th><th>Projet</th><th>Économie nette</th><th>Économie cumulée</th><th>Ponctuels supplémentaires</th><th>Sorties du projet</th><th>Remplacements liés</th><th>ETP référence</th><th>ETP projet</th></tr></thead><tbody>{model.months.map(m => <tr key={m.month}><th scope="row">{formatMonth(m.month)}</th><td><Cell metric={m.referenceCost} /></td><td><Cell metric={m.proposalCost} /></td><td><Cell metric={m.savings} signed /></td><td><Cell metric={m.cumulative} signed /></td><td><Cell metric={m.transitionCost} signed /></td><td><Cell metric={m.exitCost} /></td><td><Cell metric={m.replacementCost} /></td><td><Cell metric={m.referenceEtp4} etp /></td><td><Cell metric={m.proposalEtp4} etp /></td></tr>)}</tbody></table></div></section>
    </>}
    <section className="panel cx-projects-section"><h3>Éléments non récurrents du projet</h3><p className="desc">Ventilation des montants saisis, déjà inclus dans le coût total du projet.</p><div className="table-wrap"><table className="data-table cx-library-table" data-testid="cx-projects-nonrecurring"><thead><tr><th>Catégorie</th><th>Mesures saisies</th><th>Coût chargé sur l’horizon</th></tr></thead><tbody>{breakdown.map(row => <tr key={row.id}><th scope="row">{row.label}</th><td>{data.proposal ? row.events : "n.d. — projet non sélectionné"}</td><td><Cell metric={row.total} /></td></tr>)}</tbody></table></div>{data.proposal && <a className="btn cx-library-screen-only" href={projectWorkspaceHref(ctx, selected, "measures")}>Voir le détail des mesures</a>}</section>
    <details className="panel cx-projects-section cx-library-vigilance"><summary>Sources, vigilance et définitions · ?</summary><p>Source : scénarios des Hypothèses budgétaires de la société sélectionnée, avec leur base figée. Les scénarios brouillons peuvent évoluer. Les coûts sont calculés par le moteur RH existant ; aucune indemnité légale ou conventionnelle n’est estimée ici.</p><p>Économie nette = coût de référence − coût du projet. Les coûts ponctuels supplémentaires représentent le non-récurrent du projet moins celui de référence. Ces coûts et les remplacements sont déjà inclus : ne pas les ajouter ou les soustraire une seconde fois.</p><p>Retour à l’équilibre : premier mois non négatif après un déficit cumulé observé, sans rechute jusqu’à la fin de l’horizon. Aucun délai n’est extrapolé. Les coûts projetés ne constituent pas un calendrier de trésorerie.</p><p>Un coût de sortie absent reste n.d. ; un mois n.d. rend les totaux et cumuls concernés n.d. L’écart englobe toutes les différences d’hypothèses et ne démontre pas à lui seul un effet causal des départs.</p>{model.warnings.map((warning, i) => <p key={i}>{warning}</p>)}</details>
  </div>;
}
