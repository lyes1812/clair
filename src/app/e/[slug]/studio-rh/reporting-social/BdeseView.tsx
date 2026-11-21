import { GlossaryLink } from "@/components/GlossaryLink";
import { DONNEES_TERMS } from "@/lib/glossary/donnees";
import { ExportMenu } from "@/components/ExportMenu";
import { formatDate } from "@/lib/dates";
import { BDESE_CHAPTERS, BDESE_DEFINITION, BDESE_REGIMES, BDESE_SOURCES, BDESE_STATUSES, bdeseCounts, bdeseHorizon, type BdeseChapter, type BdeseDossier, type BdeseRow } from "@/lib/reporting/bdese";
import type { SocialReport } from "@/lib/reporting/social";
import { BdeseDeleteForm, BdeseRowForm, BdeseScopeForm } from "./BdeseForms";
import { PrintAction } from "./PrintAction";
import { ReportView } from "./ReportView";
const statusLabel = (status: BdeseRow["status"]) => BDESE_STATUSES.find(s => s.id === status)!.label;
function Source({ row }: { row: BdeseRow }) {
  let href: string | null = null;
  try { const url = new URL(row.source); if (["https:", "http:"].includes(url.protocol)) href = url.href; } catch { /* Référence documentaire textuelle. */ }
  return <>{href ? <a href={href} target="_blank" rel="noopener noreferrer">{row.source}</a> : row.source || <span className="muted">n.d. — référence non renseignée</span>}{row.sourceDate && <small className="desc">Source du {formatDate(row.sourceDate)}</small>}<small className="desc">{row.author} · {formatDate(row.updatedAt.slice(0, 10))}</small></>;
}
function RowTable({ rows, editors, actions }: { rows: BdeseRow[]; editors?: boolean; actions?: (row: BdeseRow) => React.ReactNode }) {
  return <div className="table-wrap bdese-table-wrap"><table className="table bdese-table"><thead><tr><th>Information</th><th>Année</th><th>Origine</th><th>Valeur</th><th>Statut</th><th>Source et suivi</th>{editors && <th>Modifier</th>}</tr></thead><tbody>{rows.map(row => <tr key={row.id}>
    <th scope="row">{row.title}{row.comment && <small className="desc">{row.comment}</small>}</th><td>{row.year}</td><td>{row.origin === "perspective" ? "Perspective saisie" : "Saisie observée"}</td>
    <td>{row.value !== null ? <>{row.value}{row.unit && <small className="desc">{row.unit}</small>}</> : <span className="muted">{row.status === "not_applicable" ? "Non applicable — voir motif" : "n.d. — non renseigné"}</span>}</td>
    <td><span className="tag">{statusLabel(row.status)}</span></td><td><Source row={row} /></td>{editors && <td>{actions?.(row)}</td>}
  </tr>)}</tbody></table></div>;
}
export function BdeseView({ slug, companyId, companyName, workspaceName, dossier, revision, chapter, canEdit, report }: {
  slug: string; companyId: string; companyName: string; workspaceName: string; dossier: BdeseDossier; revision: number; chapter: BdeseChapter; canEdit: boolean; report: SocialReport | null;
}) {
  const base = `/e/${slug}/studio-rh/reporting-social`;
  const address = (target: BdeseChapter) => `${base}?vue=bdese&annee=${dossier.year}&chapitre=${target}&societe=${companyId}`;
  const selected = BDESE_CHAPTERS.find(c => c.id === chapter)!;
  const rows = dossier.rows.filter(row => row.chapter === chapter).sort((a, b) => a.year - b.year || a.title.localeCompare(b.title, "fr"));
  const counts = bdeseCounts(dossier);
  return <article className="bdese-dossier" data-testid="bdese-dossier">
    <header className="rs-report-head"><div><span className="label">Dossier de préparation</span><h2><span id="rs-chapitres">BDESE · {dossier.year}</span><GlossaryLink slug={slug} term={DONNEES_TERMS.bdese} /></h2><p className="rs-workspace" data-testid="bdese-company">Société : {companyName}</p><p className="desc">Horizon : {dossier.year - 2} → {dossier.year + 3} · perspectives distinguées des données observées</p></div>
      <div className="actions bdese-screen-only"><ExportMenu options={[{ label: "Excel · dossier annuel", href: `${base}/bdese-export?annee=${dossier.year}&societe=${companyId}` }]} /><PrintAction /><small className="desc">Exports : dossier enregistré</small></div>
    </header>
    <form method="get" action={base} className="filters bar bdese-screen-only" aria-label="Année du dossier BDESE"><input type="hidden" name="vue" value="bdese" /><input type="hidden" name="societe" value={companyId} /><label className="field-row"><span>Année de référence</span><input className="input" name="annee" type="number" min={2000} max={2100} required defaultValue={dossier.year} /></label><label className="field-row"><span>Chapitre</span><select className="select" name="chapitre" defaultValue={chapter}>{BDESE_CHAPTERS.map(item => <option value={item.id} key={item.id}>{item.id} · {item.label}</option>)}</select></label><button className="btn" type="submit">Ouvrir le dossier</button></form>
    <dl className="facts bdese-counts" data-testid="bdese-counts">{BDESE_STATUSES.map(status => <div key={status.id}><dt>{status.label}</dt><dd>{counts[status.id]}</dd></div>)}</dl>
    <details className="rs-context" data-testid="bdese-context"><summary>Vigilance et cadre du dossier <span aria-hidden="true">?</span></summary><div className="rs-context-body"><p>{BDESE_DEFINITION}</p><p>Le cadre est choisi pour cette société. Plusieurs sociétés dans un espace Clair ne constituent pas automatiquement un groupe ou une UES.</p><p>Les compteurs décrivent les informations saisies ; ils ne mesurent pas la complétude réglementaire. L’export Excel et le PDF reprennent tout le dossier annuel, y compris les chapitres non renseignés.</p><p>Les documents sont référencés par leur nom ou un lien ; ils restent dans leur emplacement d’origine.</p><ul>{BDESE_SOURCES.map(source => <li key={source.href}><a href={source.href} target="_blank" rel="noopener noreferrer">{source.label}</a></li>)}</ul></div></details>
    <section className="panel bdese-scope" aria-labelledby="bdese-scope-title"><h3 id="bdese-scope-title">Cadre du dossier</h3><p data-testid="bdese-regime">{BDESE_REGIMES.find(r => r.id === dossier.regime)!.label}{dossier.regime === "accord" && dossier.agreementReference && ` · ${dossier.agreementReference}`}</p>
      {canEdit && <details className="bdese-screen-only"><summary>Modifier le cadre</summary><BdeseScopeForm key={`scope-${companyId}-${dossier.year}`} slug={slug} companyId={companyId} dossier={dossier} revision={revision} /></details>}
      <div className="bdese-horizon" aria-label="Années couvertes">{bdeseHorizon(dossier.year).map(year => <span className="tag" key={year}>{year}{year > dossier.year ? " · perspective" : ""}</span>)}</div>
    </section>
    <div className="bdese-work-section">
      <nav aria-label="Chapitres BDESE" className="bdese-chapter-nav" data-testid="bdese-chapters">{BDESE_CHAPTERS.map(item => <a href={address(item.id)} aria-current={item.id === chapter ? "page" : undefined} key={item.id} data-testid={`bdese-chapter-${item.id}`}><span>{item.id}</span><strong>{item.label}</strong><small>{dossier.rows.filter(row => row.chapter === item.id).length} information(s)</small></a>)}</nav>
      <section className="panel bdese-section" aria-labelledby="bdese-selected-title" data-testid="bdese-selected"><header><span className="label">Chapitre {chapter}</span><h3 id="bdese-selected-title">{selected.label}</h3></header>
        {rows.length ? <RowTable rows={rows} editors={canEdit} actions={row => <details><summary>Modifier l’information</summary><BdeseRowForm key={`row-${companyId}-${dossier.year}-${row.id}`} slug={slug} companyId={companyId} referenceYear={dossier.year} revision={revision} chapter={chapter} row={row} /><BdeseDeleteForm key={`delete-${companyId}-${dossier.year}-${row.id}`} slug={slug} companyId={companyId} referenceYear={dossier.year} revision={revision} rowId={row.id} /></details>} /> : <p className="desc" data-testid="bdese-empty-chapter">n.d. — aucune information renseignée dans ce chapitre pour ce dossier.</p>}
        {canEdit && <details className="bdese-screen-only bdese-add"><summary>{chapter === "00" ? "Ajouter une référence de document" : "Ajouter une information"}</summary><BdeseRowForm key={`add-${companyId}-${dossier.year}-${chapter}`} slug={slug} companyId={companyId} referenceYear={dossier.year} revision={revision} chapter={chapter} /></details>}
      </section>
    </div>
    <section className="bdese-print-only" data-testid="bdese-print-dossier"><h3>Dossier annuel · toutes les rubriques</h3>{BDESE_CHAPTERS.map(item => <section key={item.id}><h4>{item.id} · {item.label}</h4>{dossier.rows.some(row => row.chapter === item.id) ? <RowTable rows={dossier.rows.filter(row => row.chapter === item.id)} /> : <p>n.d. — chapitre non renseigné.</p>}</section>)}</section>
    <details className="rs-context bdese-clair-data" data-testid="bdese-clair-data"><summary>Repères RH disponibles dans Clair <span aria-hidden="true">?</span></summary><div className="rs-context-body"><p className="desc">Population paramétrée dans Clair, distincte des effectifs réglementaires. Ces repères restent rattachés à leur source et à leur année ; ils ne sont pas recopiés dans les saisies du dossier.</p>{report ? <ReportView report={report} slug={slug} workspaceName={workspaceName} /> : <p>n.d. — aucune lecture close disponible pour l’année {dossier.year}.</p>}<a className="bdese-screen-only" href={`${base}?vue=rapport&mode=civil&annee=${dossier.year}&societe=${companyId}`}>Ouvrir le rapport de synthèse</a></div></details>
    <footer className="bdese-print-definition"><p>{BDESE_DEFINITION}</p><p>Source des informations du dossier : saisie dans Clair, avec références et dates portées sur chaque ligne.</p><ul>{BDESE_SOURCES.map(source => <li key={source.href}>{source.label} : {source.href}</li>)}</ul></footer>
  </article>;
}
