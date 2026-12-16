import "@/styles/croisee-complements.css";
import { Money } from "@/components/Money";
import { GlossaryLink } from "@/components/GlossaryLink";
import { companyAddress } from "@/lib/company-routing";
import { CROISEE_TERMS as T } from "@/lib/glossary/croisee";
import { COMPLEMENT_DEFINITIONS, COMPLEMENT_UNIT_LABELS, type ComplementEntry } from "@/lib/croisee/complements";
import type { ComplementTable } from "@/lib/croisee/complements-model";
import type { ExportCell } from "@/lib/export/xlsx";
import { CroiseeComplementForm, CroiseeComplementImport } from "./CroiseeComplementForm";
import { loadCroiseeComplements } from "./CroiseeComplement-data";
import type { CroiseeContext } from "./context";

const number = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 4 });
const pct = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 2 });
const TERMS: Record<string, string> = { commentaire: T.commentaire, "effectifs-sexe": T.structureEffectif, "effectifs-csp": T.structureEffectif, "effectifs-anciennete-legale": T.structureEffectif, "effectifs-etp-budget": T.etpFinMois, "effectifs-postes": T.echeancesContrat, "effectifs-essai": T.echeancesContrat, "effectifs-motifs": T.journalMouvements, "absences-arrets": T.arrets, "fixe-variable-iccp": T.nonRecurrents, "fixe-variable-calendrier": T.calendrierPrimes, "fixe-variable-rigidite": T.rigidite, "paie-compta-decaissements": T.decaissements, "paie-compta-decaissements-estimes": T.decaissements };
function Value({ value, kind }: { value: ExportCell; kind: string }) {
  if (typeof value === "object" && "nd" in value) return <span className="nd" title={value.nd}>n.d.</span>;
  if (typeof value === "object") return <>{kind === "pourcent" ? pct.format(value.exact) : number.format(value.exact)}</>;
  if (typeof value === "number") return kind === "eur" ? <Money cents={value} /> : <>{kind === "etp" ? number.format(value / 10_000) : kind === "pourcent" ? pct.format(value / 10_000) : number.format(value)}</>;
  return <>{value}</>;
}
function AutomaticTable({ table }: { table: ComplementTable }) {
  return <article className="cx-complement-auto" id={`cx-complement-${table.id}`} data-testid={`cx-complement-auto-${table.id}`}>
    <div className="cx-complement-heading"><h4>{table.title}</h4><span className="tag">Source existante</span></div>
    {table.status === "Observé à la lecture" && table.sourceDate && <p className="tile-foot">Caractéristiques lues dans PayFit le {table.sourceDate} ; aucun historique reconstitué.</p>}
    {table.rows.length > 0 && <div className="cx-complement-scroll"><table><caption className="sr-only">{table.title}</caption><thead><tr>{table.columns.map(c => <th key={c.label} scope="col">{c.label}</th>)}</tr></thead><tbody>{table.rows.map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j}><Value value={v} kind={table.columns[j]?.kind ?? "text"} /></td>)}</tr>)}</tbody></table></div>}
    {table.reason && <p className="tile-foot"><strong>Vigilance :</strong> {table.reason}</p>}
    <details className="cx-complement-source"><summary>Définition et source</summary><p>{table.definition}</p><p>Source : {table.source}</p>{table.sourceDate && <p>Date de référence : {table.sourceDate}</p>}</details>
  </article>;
}
function DeclaredEntry({ entry, ctx, reason }: { entry: ComplementEntry; ctx: CroiseeContext; reason: string | null }) {
  return <div className="cx-complement-entry" data-testid={`cx-complement-entry-${entry.id}`}>
    {reason && !ctx.canEdit ? <p className="tile-foot"><span className="nd">n.d.</span> — {reason}</p> : <>
      <div className="cx-complement-heading"><strong>{entry.label}</strong><span className="tag">{entry.status === "draft" ? "Brouillon" : "Documenté"}</span></div>
      {entry.unit === "texte" ? <p className="cx-complement-comment">{entry.value ?? "Non renseigné"}</p> : <p className="cx-complement-declared-value">{entry.value === null ? <span className="nd">n.d.</span> : <>{entry.value.replace(".", ",")} {COMPLEMENT_UNIT_LABELS[entry.unit]}</>}</p>}
      <details className="cx-complement-source"><summary>Définition et source</summary><p>{entry.definition}</p><p>{entry.source || "Source non renseignée"}{entry.sourceDate && ` · ${entry.sourceDate}`}</p></details>
    </>}
  </div>;
}
export default async function CroiseeComplementPanel({ ctx }: { ctx: CroiseeContext }) {
  const model = await loadCroiseeComplements(ctx);
  const definitions = COMPLEMENT_DEFINITIONS.filter(d => d.chapter === ctx.chapter.id);
  const metricByTable: Record<string, string> = { "payfit-sexe": "effectifs-sexe", "payfit-statut-conventionnel": "effectifs-csp", "payfit-essai": "effectifs-essai", "payfit-motifs-sortie": "effectifs-motifs", "payslip-cpNBalanceDays4": "absences-soldes", "payslip-cpN1BalanceDays4": "absences-soldes", "payslip-rttBalanceDays4": "absences-soldes", "payslip-overtime-hours": "fixe-variable-heures-sup", "payslip-overtime-gross": "fixe-variable-heures-sup", "payslip-iccp": "fixe-variable-iccp" };
  const automaticMetrics = new Set(model.tables.filter(table => table.status === "Observé à la lecture" || table.status === "Lu dans les bulletins").flatMap(table => metricByTable[table.id] ? [metricByTable[table.id]] : []));
  const optionalDefinitions = definitions.filter(definition => automaticMetrics.has(definition.id) && !model.entries.some(entry => entry.metric === definition.id));
  const declaredDefinitions = definitions.filter(definition => !optionalDefinitions.includes(definition));
  const company = ctx.workspace.company?.id;
  const scope = model.scope;
  const visibility = model.visibility;
  const editable = Boolean(ctx.canEdit && company && scope && model.document);
  if (!definitions.length && !model.tables.length && !model.error) return null;
  const hypothesisHref = companyAddress(`/e/${ctx.slug}/studio-rh/hypotheses${ctx.scenario.selected ? `?scenario=${encodeURIComponent(ctx.scenario.selected.scenario.id)}` : ""}`, company);
  return <section className="panel cx-complements" id="cx-complements" data-testid="cx-complements" aria-labelledby="cx-complements-title">
    <div className="cx-complement-heading"><div><h3 id="cx-complements-title">Analyses complémentaires</h3><p className="tile-foot">{scope ? `${ctx.service.label} · ${scope.from} → ${scope.to}` : "Choisis une période couverte pour documenter les compléments."}</p></div><span className="tag">Société sélectionnée</span></div>
    {model.error && <p role="alert">{model.error}</p>}
    {model.tables.length > 0 && <div className="cx-complement-grid">{model.tables.map(t => <AutomaticTable key={t.id} table={t} />)}</div>}
    {["effectifs", "budget", "effets"].includes(ctx.chapter.id) && <p className="cx-complement-links"><a href={hypothesisHref}>Ouvrir les hypothèses du scénario</a>{ctx.chapter.id === "effectifs" && <a href={companyAddress(`/e/${ctx.slug}/studio-rh/kpi?vue=pyramide`, company)}>Compléter les dates dans Pyramide</a>}</p>}
    {["synthese", "fixe-variable", "effets"].includes(ctx.chapter.id) && <p className="cx-complement-links"><a href={companyAddress(`/e/${ctx.slug}/studio-rh/masse-salariale#actual-non-recurring`, company)}>Gérer les éléments non récurrents réels</a></p>}
    {ctx.chapter.id === "absences" && <p className="cx-complement-links"><a href={companyAddress(`/e/${ctx.slug}/parametres#unites-compteurs`, company)}>Régler les unités des compteurs CP/RTT</a><a href={ctx.href({ chapitre: "paie-compta" })}>Consulter les provisions en Paie &amp; comptabilité</a></p>}
    {["absences", "fixe-variable"].includes(ctx.chapter.id) && <p className="cx-complement-links"><a href={companyAddress(`/e/${ctx.slug}/donnees/payfit`, company)}>Lire les données complémentaires des bulletins PayFit</a></p>}
    {definitions.length > 0 && <>
      {declaredDefinitions.length > 0 && <p className="tile-foot">Les données ci-dessous sont déclarées et sourcées. Elles restent distinctes des calculs de Clair et ne sont ajoutées ni à la masse salariale ni au scénario.</p>}
      <div className="cx-complement-declarations">{declaredDefinitions.map(d => {
        const entries = model.entries.filter(e => e.metric === d.id);
        const entryScope = scope ? d.id === "commentaire" ? { ...scope, from: scope.to } : scope : null;
        return <article className="cx-complement-declaration" key={d.id} id={`cx-complement-${d.id}`}>
          <div className="cx-complement-heading"><h4>{d.label}{d.id === "commentaire" && scope ? ` · ${scope.to}` : ""} <GlossaryLink slug={ctx.slug} term={TERMS[d.id] ?? T.source} label={d.label} /></h4><span className="tag">{entries.some(e => e.status === "documented") ? "Documenté" : "À documenter"}</span></div>
          {entries.length ? entries.map(e => <div key={e.id}><DeclaredEntry entry={e} ctx={ctx} reason={visibility.has(e.id) ? visibility.get(e.id) ?? null : "Contrôle de visibilité indisponible pour cette ligne."} />{editable && <details className="cx-complement-editor"><summary>Modifier ce complément</summary><CroiseeComplementForm slug={ctx.slug} company={company!} chapter={ctx.chapter.id} scope={e.scope} revision={model.document!.revision} definition={d} entry={e} /></details>}</div>) : <p className="tile-foot"><span className="nd">n.d.</span> — Aucun complément documenté pour ce périmètre.</p>}
          {editable && entryScope && <details className="cx-complement-editor"><summary>{d.id === "commentaire" ? "Ajouter un commentaire du mois" : "Ajouter une donnée sourcée"}</summary><p className="tile-foot">{d.definition} Une valeur vide reste non renseignée ; zéro doit être explicite.</p><CroiseeComplementForm slug={ctx.slug} company={company!} chapter={ctx.chapter.id} scope={entryScope} revision={model.document!.revision} definition={d} /></details>}
        </article>;
      })}</div>
      {editable && scope && optionalDefinitions.length > 0 && <details className="cx-complement-editor"><summary>Ajouter un complément aux données PayFit</summary><p className="tile-foot">La saisie reste distincte de la source automatique ; aucune donnée PayFit n’est remplacée.</p>{optionalDefinitions.map(definition => <section key={definition.id}><h4>{definition.label}</h4><CroiseeComplementForm slug={ctx.slug} company={company!} chapter={ctx.chapter.id} scope={scope} revision={model.document!.revision} definition={definition} /></section>)}</details>}
      {editable && scope && <><details className="cx-complement-source"><summary>Codes des indicateurs pour l’import</summary><ul>{definitions.map(d => <li key={d.id}><code>{d.id}</code> — {d.label} · unités : {d.units.join(", ")}</li>)}</ul></details><CroiseeComplementImport slug={ctx.slug} company={company!} chapter={ctx.chapter.id} scope={ctx.chapter.id === "synthese" ? { ...scope, from: scope.to } : scope} revision={model.document!.revision} /></>}
    </>}
  </section>;
}
