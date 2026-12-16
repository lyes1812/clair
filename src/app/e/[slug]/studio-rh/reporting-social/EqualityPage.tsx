import "@/styles/equality.css";
import { FamilyTabs } from "@/components/FamilyTabs";
import { requireWorkspace, workspaceDisplayName } from "@/lib/workspace";
import { companyAddress } from "@/lib/company-routing";
import { loadCompanyDocument, CompanyDocumentError } from "@/lib/reporting/company-document-store";
import { EQUALITY_KEY, EQUALITY_SOURCES, emptyEquality, equalityCoverage, indicatorDefinitions, parseEquality, REGIME_LABELS } from "@/lib/reporting/equality";
import { REPORTING_VUES } from "./tabs";
import { EqualityCalculationPanel } from "./EqualityCalculationPanel";
import { EqualityForm } from "./EqualityForms";

type Search = Record<string, string | string[] | undefined>;
const one = (v: Search[string]) => (Array.isArray(v) ? v[0] : v) ?? "";
export async function EqualityPage({ slug, search }: { slug: string; search: Search }) {
  const { workspace } = await requireWorkspace(slug);
  let data;
  try { data = await loadCompanyDocument(workspace.id, EQUALITY_KEY, parseEquality, emptyEquality); }
  catch (error) { if (!(error instanceof CompanyDocumentError)) throw error; return <section className="panel"><h1>Index égalité FH</h1><p className="error">{error.message}</p></section>; }
  const selectedId = one(search.campagne);
  const campaigns = [...data.campaigns].sort((a, b) => b.to.localeCompare(a.to));
  const selected = selectedId ? campaigns.find(row => row.id === selectedId) : campaigns[0];
  const base = `/e/${slug}/studio-rh/reporting-social`;
  const link = (path: string) => companyAddress(path, workspace.company?.id);
  const editor = workspace.role !== "reader";
  const coverage = selected ? equalityCoverage(selected) : null;
  return <div className="rs-page equality-page" data-testid="equality-page">
    <header><span className="label">Studio RH</span><h1>Reporting social</h1><p className="desc">{workspaceDisplayName(workspace)}</p></header>
    <FamilyTabs label="Entrées Reporting social" testid="rs-tabs" current="index" tabs={REPORTING_VUES.map(v => ({ key: v.key, label: v.label, href: link(`${base}?vue=${v.key}`), soon: "soon" in v ? v.soon : false }))} />
    <div className="equality-heading"><div><h2>Index égalité FH</h2><p className="desc">Calcul de l’Index et dossier de préparation</p></div></div>
    {selectedId && !selected && <p className="notice">Cette période est introuvable pour la société sélectionnée.</p>}
    <nav className="equality-periods rs-screen-only" aria-label="Périodes Index égalité">{campaigns.map(row => <a key={row.id} className={`btn${row.id === selected?.id ? " primary" : ""}`} href={link(`${base}?vue=index&campagne=${row.id}`)} aria-current={row.id === selected?.id ? "page" : undefined}>{row.from} → {row.to}</a>)}</nav>
    {!selected && <section className="panel"><h3>Aucune période renseignée</h3><p className="desc">Crée une période de douze mois pour préparer le dossier de cette société.</p></section>}
    {selected && <>
      <EqualityCalculationPanel slug={slug} companyId={workspace.company?.id ?? ""} revision={data.revision} campaign={selected} editor={editor} workspaceName={workspaceDisplayName(workspace)} />
      <details className="panel" data-testid="equality-results"><summary>Résultats Égapro repris · facultatif</summary><a className="btn rs-screen-only" href={link(`${base}/equality-export?campagne=${selected.id}`)}>Exporter les résultats saisis</a><h3>{selected.from} → {selected.to}</h3><p className="desc">{REGIME_LABELS[selected.regime]} · {selected.status === "preparing" ? "En préparation" : selected.status === "ready" ? "Contrôles de saisie effectués" : "Déclaration Égapro renseignée"}</p>
        <dl className="facts"><div><dt>Note globale saisie depuis Égapro</dt><dd>{selected.score === null ? "n.d. — résultat non renseigné" : `${selected.score} / 100`}</dd></div><div><dt>Indicateurs documentés</dt><dd>{coverage?.total ? `${coverage.entered} / ${coverage.total}` : "n.d. — régime non déterminé ou non assujetti déclaré"}</dd></div><div><dt>Maximum calculable documenté</dt><dd>{coverage?.calculableMaximum === null ? "n.d. — statuts incomplets" : `${coverage?.calculableMaximum ?? 0} / 100`}</dd></div></dl>
        {selected.applicabilityReason && <p>{selected.applicabilityReason}</p>}
        <div className="table-wrap"><table><thead><tr><th>Indicateur</th><th>Statut</th><th>Résultat saisi</th><th>Points</th><th>Source / motif</th></tr></thead><tbody>{indicatorDefinitions(selected.regime).map(def => { const row = selected.indicators[def.id]; return <tr key={def.id}><th scope="row">{def.label}</th><td>{row.status === "missing" ? "À renseigner" : row.status === "entered" ? "Résultat saisi" : "Non calculable"}</td><td>{row.value || "n.d."}</td><td>{row.points === null ? "n.d." : `${row.points} / ${def.maximum}`}</td><td>{row.status === "not-calculable" ? row.reason : row.source || "n.d. — source à renseigner"}{row.sourceDate && ` · ${row.sourceDate}`}</td></tr>; })}</tbody></table></div>
        {selected.scoreSource && <p className="desc">Référence de la note : {selected.scoreSource}{selected.declarationDate && ` · déclaration renseignée du ${selected.declarationDate}`}</p>}
      </details>
      {editor && <details className="panel rs-screen-only"><summary>Période, régime et résultats déclarés</summary><EqualityForm key={`${selected.id}-${data.revision}`} slug={slug} companyId={workspace.company?.id ?? ""} revision={data.revision} campaign={selected} year={Number(selected.to.slice(0, 4))} /></details>}
    </>}
    {editor && <details className="panel rs-screen-only"><summary>Ajouter une période</summary><EqualityForm slug={slug} companyId={workspace.company?.id ?? ""} revision={data.revision} year={new Date().getFullYear()} /></details>}
    <details className="panel" data-testid="equality-vigilance"><summary>Vigilance et définitions · ?</summary><p>Le calcul de Clair utilise les compléments réglementaires enregistrés dans cette société. Les éventuels résultats repris d’Égapro restent identifiés séparément par leur référence. La déclaration est à effectuer dans l’outil officiel.</p><p>Le régime est déclaré par l’utilisateur. Les effectifs paramétrés dans Clair ne déterminent pas l’assujettissement réglementaire. Une donnée manquante reste « à renseigner » ; une non-calculabilité exige un motif réglementaire documenté.</p><p>Le maximum calculable additionne les maxima des indicateurs dont un résultat est saisi, lorsque tous les statuts sont renseignés. Le seuil officiel est de 75 points pour déterminer la calculabilité d’une note. Cette couverture ne constitue pas une note ni une validation du dossier.</p><ul>{EQUALITY_SOURCES.map(source => <li key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.label}</a></li>)}</ul></details>
  </div>;
}
