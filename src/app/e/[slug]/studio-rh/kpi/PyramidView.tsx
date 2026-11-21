import { BarChart } from "@/components/charts";
import { formatDate, formatMonth } from "@/lib/dates";
import { isMonth } from "@/lib/connectors/months";
import { contractNatureLabel } from "@/lib/dsn/labels";
import type { PyramidData } from "./pyramid-data";
import { PrintAction } from "../reporting-social/PrintAction";
const tenureLabels: Record<string, string> = { "0": "< 1", "1": "1–2", "3": "3–4", "5": "5–9", "10": "10+" };
const count = (value: number) => new Intl.NumberFormat("fr-FR").format(value);
export function PyramidView({ slug, data }: { slug: string; data: PyramidData }) {
  const { model, month, months, mode, width, nature, establishment, ctx } = data;
  const hasValues = model.classified > 0;
  const first = model.bands.findIndex(b => (b.count ?? 0) > 0);
  const last = model.bands.findLastIndex(b => (b.count ?? 0) > 0);
  const bands = mode === "age" && first >= 0 ? model.bands.slice(first, last + 1) : model.bands;
  return <div className="pyramid-view" data-testid="pyramid-view">
    <div className="pyramid-heading"><div><h2>Pyramide</h2><p className="desc">{mode === "age" ? "Âges des personnes" : "Ancienneté des contrats"} · {isMonth(month) ? formatMonth(month) : "Mois indisponible"}</p></div>
      <details className="kpi-vigilance"><summary>Vigilance <span aria-hidden="true">?</span></summary><div className="kpi-vigilance-body">
        <p>{mode === "age" ? "Les dates de naissance sont des compléments déclarés dans Clair, non des informations lues dans PayFit ou la DSN. Une personne présente n’est comptée qu’une fois, même avec plusieurs contrats." : "Durée depuis le début de chaque contrat présent. Deux contrats d’une même personne comptent deux fois. Ce calcul ne reconstitue pas l’ancienneté légale du salarié."}</p>
        {[...data.notices, ...model.notices, ...(model.reason ? [model.reason] : [])].map((text, i) => <p key={i}>{text}</p>)}
      </div></details>
    </div>
    <form method="get" className="filters bar kpi-bar pyramid-filters" aria-label="Périmètre de la pyramide">
      <input type="hidden" name="vue" value="pyramide" />{ctx.collab.workspace.company && <input type="hidden" name="societe" value={ctx.collab.workspace.company.id} />}
      <div className="field-row"><label htmlFor="pyramid-mode">Répartition</label><select className="select" id="pyramid-mode" name="type" defaultValue={mode === "age" ? "age" : "anciennete"}><option value="age">Âges</option><option value="anciennete">Ancienneté des contrats</option></select></div>
      <div className="field-row"><label htmlFor="pyramid-month">Mois</label><select className="select" id="pyramid-month" name="mois" defaultValue={month}>{!months.includes(month) && <option value={month}>Mois indisponible</option>}{[...months].reverse().map(m => <option key={m} value={m}>{formatMonth(m)}</option>)}</select></div>
      {mode === "age" && <div className="field-row"><label htmlFor="pyramid-bands">Tranches d’affichage</label><select className="select" id="pyramid-bands" name="tranches" defaultValue={String(width)}><option value="5">5 ans</option><option value="10">10 ans</option></select></div>}
      <div className="field-row"><label htmlFor="pyramid-nature">Nature</label><select className="select" id="pyramid-nature" name="nature" defaultValue={nature}><option value="">Natures comptées</option>{nature && !ctx.collab.natures.codes.includes(nature) && <option value={nature}>Nature indisponible</option>}{ctx.collab.natures.codes.map(n => <option key={n} value={n}>{contractNatureLabel(n)}</option>)}</select></div>
      {ctx.collab.establishments.length > 1 && <div className="field-row"><label htmlFor="pyramid-etab">Établissement</label><select className="select" id="pyramid-etab" name="etab" defaultValue={establishment}><option value="">Tous</option>{establishment && !ctx.collab.establishments.some(e => e.id === establishment) && <option value={establishment}>Établissement indisponible</option>}{ctx.collab.establishments.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}</select></div>}
      <button className="btn" type="submit">Afficher</button>
    </form>
    <div className="pyramid-context"><p className="desc">Population en fin de mois · date d’observation {model.date ? formatDate(model.date) : "n.d."} · {ctx.collab.chosen === "payfit" ? "PayFit" : ctx.collab.chosen === "dsn" ? "DSN" : "source indisponible"}</p><div className="pyramid-export">{model.kind !== "nd" && <><a className="btn" href={data.exportHref}>Exporter Excel</a><PrintAction /></>}</div></div>
    {model.kind === "nd" ? <p className="notice" data-testid="pyramid-unavailable">n.d. — {model.reason} <a href={`/e/${slug}/donnees`}>Vérifier les sources</a></p> : <>
      <dl className="facts kpi-tiles pyramid-tiles"><div><dt>Population identifiée</dt><dd>{model.lowerBound ? "≥ " : ""}{count(model.population!)} {model.unit}</dd></div><div><dt>{mode === "age" ? "Dates de naissance renseignées" : "Contrats classés"}</dt><dd>{count(model.classified)}</dd></div><div><dt>Non classés</dt><dd>{count(model.missing)}{model.withoutPerson > 0 && <small> · {count(model.withoutPerson)} contrat(s) sans personne</small>}</dd></div></dl>
      {model.kind === "partial" && <p className="notice" data-testid="pyramid-partial">Répartition partielle — {model.reason} Les valeurs du graphique portent uniquement sur la population classée.</p>}
      <section className="panel pyramid-panel" aria-labelledby="pyramid-chart-title"><h3 id="pyramid-chart-title">{mode === "age" ? "Répartition par âge" : "Ancienneté des contrats présents"}</h3>
        {model.population === 0 ? <p className="desc">Aucune personne ni aucun contrat dans la population retenue à cette date.</p> : hasValues ? <BarChart testid="pyramid-chart" label={`${mode === "age" ? "Âges des personnes renseignées" : "Ancienneté des contrats"} au ${model.date}`} categories={bands.map(b => mode === "age" ? (b.key === "100" ? "100+" : `${b.key}–${Number(b.key) + width - 1}`) : (tenureLabels[b.key] ?? b.label))} categoryTitles={bands.map(b => b.label)} series={[{ key: "population", name: model.unit, color: "#155cff", values: bands.map(b => b.count), reasons: bands.map(() => "Date individuelle absente") }]} unit="nombre" /> : <p className="desc" data-testid="pyramid-no-dates">n.d. — aucune date de naissance exploitable pour les personnes présentes. Un éditeur peut compléter les dates ci-dessous.</p>}
        {hasValues && <div className="table-wrap" tabIndex={0} role="region" aria-label="Tableau de la pyramide"><table className="data-table kpi-table"><thead><tr><th scope="col">Tranche</th><th scope="col" className="num">{mode === "age" ? "Personnes renseignées" : "Contrats"}</th></tr></thead><tbody>{bands.map(b => <tr key={b.key}><th scope="row">{b.label}</th><td className="num">{b.count === null ? <span className="nd" title="Aucune date individuelle exploitable">n.d.</span> : count(b.count)}</td></tr>)}</tbody></table></div>}
      </section>
    </>}
    <details className="panel pyramid-method" data-testid="pyramid-definition"><summary>Définitions <span aria-hidden="true">?</span></summary><dl><div><dt>Population</dt><dd>Contrats présents au dernier jour du mois selon les natures et établissements retenus. Les contrôles de couverture et la borne basse sont ceux des effectifs du référentiel de la société.</dd></div><div><dt>Âge</dt><dd>Nombre d’années révolues entre la date de naissance déclarée et la date d’observation. Une personne compte une fois. Pour le 29 février, le changement d’année intervient le 1er mars d’une année non bissextile. Les tranches de 5 ou 10 ans sont un choix d’affichage ; la dernière regroupe 100 ans et plus. Les tranches extérieures vides sont masquées à l’écran ; les zéros entre deux tranches renseignées sont conservés.</dd></div><div><dt>Ancienneté du contrat</dt><dd>Nombre d’années révolues depuis la date de début du contrat présent, sans reprise de contrats précédents ni ancienneté conventionnelle. Tranches d’affichage : moins de 1 an, 1–2, 3–4, 5–9, 10 ans et plus.</dd></div><div><dt>Couverture</dt><dd>Une date absente n’est jamais remplacée par zéro. Les barres et le tableau décrivent uniquement les personnes ou contrats classés ; le nombre non classé reste visible séparément.</dd></div></dl></details>
  </div>;
}
