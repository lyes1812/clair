import "@/styles/croisee-library-projects.css";
import { formatDate } from "@/lib/dates";
import { LIBRARY_THEMES, libraryThemeLabel, OFFICIAL_LIBRARY_HOSTS, OFFICIAL_LIBRARY_PORTALS } from "@/lib/croisee/library";
import { loadCroiseeLibrary } from "@/lib/croisee/library-data";
import { CompanyDocumentError } from "@/lib/reporting/company-document-store";
import { LibraryArchiveForm, LibraryConventionForm, LibraryFavoriteForm, LibraryReferenceForm } from "./LibraryForms";
import type { CroiseeContext } from "./context";

export default async function ChJuridique({ ctx }: { ctx: CroiseeContext }) {
  let data;
  try { data = await loadCroiseeLibrary(ctx); }
  catch (error) { if (!(error instanceof CompanyDocumentError)) throw error; return <section className="panel"><h3>Bibliothèque juridique</h3><p className="error">{error.message}</p></section>; }
  const convention = data.document.convention;
  const hidden = Object.entries(ctx.state).filter(([key, value]) => typeof value === "string" && value && !["chapitre", "jq", "jtheme", "jfavoris", "societe"].includes(key));
  const archived = data.document.references.filter(row => row.archived);
  return <div className="cx-library" data-testid="cx-library">
    <section className="panel cx-library-section"><h3>Convention collective déclarée</h3>
      {convention.idcc ? <dl className="facts"><div><dt>IDCC déclaré</dt><dd>{convention.idcc}</dd></div><div><dt>Intitulé déclaré</dt><dd>{convention.title || "n.d. — intitulé non renseigné"}</dd></div><div><dt>Source</dt><dd>{convention.source} · lecture du {formatDate(convention.readDate)}</dd></div></dl> : <p className="desc">n.d. — aucune convention collective déclarée dans Clair pour cette société.</p>}
      {convention.note && <p>{convention.note}</p>}
      {data.canEdit && <details className="cx-library-screen-only"><summary>{convention.idcc ? "Modifier la déclaration" : "Déclarer la convention collective"}</summary><LibraryConventionForm key={`convention-${data.companyId}`} slug={ctx.slug} companyId={data.companyId} revision={data.document.revision} convention={convention} /></details>}
    </section>
    <section className="panel cx-library-section"><h3>Références de la société</h3>
      <form method="get" action={ctx.base} className="filters bar cx-library-filters cx-library-screen-only" aria-label="Filtres de la bibliothèque juridique">
        <input type="hidden" name="chapitre" value="juridique" /><input type="hidden" name="societe" value={data.companyId} />{hidden.map(([key, value]) => <input type="hidden" name={key} value={value ?? ""} key={key} />)}
        <label>Rechercher<input className="input" type="search" name="jq" defaultValue={data.selection.q} maxLength={120} placeholder="Titre, référence ou note" /></label>
        <label>Thème<select className="select" name="jtheme" defaultValue={data.selection.theme}><option value="">Tous les thèmes</option>{LIBRARY_THEMES.map(theme => <option value={theme.id} key={theme.id}>{theme.label}</option>)}</select></label>
        <label className="cx-library-check"><input type="checkbox" name="jfavoris" value="1" defaultChecked={data.selection.favoritesOnly} />Mes favoris uniquement</label><button className="btn">Afficher</button>
      </form>
      <p className="desc">{data.rows.length} référence(s) active(s) dans le périmètre affiché · les exports reprennent ces filtres.</p>
      {data.rows.length ? <div className="table-wrap cx-library-table-wrap"><table className="data-table cx-library-table" data-testid="cx-library-references"><thead><tr><th>Titre et référence</th><th>Thème</th><th>Dates déclarées</th><th>Note et suivi</th><th className="cx-library-screen-only">Actions</th></tr></thead><tbody>{data.rows.map(row => <tr key={row.id}><th scope="row"><a href={row.url} target="_blank" rel="noreferrer">{row.title}</a><small>{row.reference}</small><small className="cx-library-print-only">{row.url}</small></th><td>{libraryThemeLabel(row.theme)}</td><td>Version : {row.versionDate ? formatDate(row.versionDate) : "n.d. — non renseignée"}<small>Lecture : {formatDate(row.readDate)}</small></td><td>{row.note || "Aucune note saisie."}<small>{row.author} · {formatDate(row.updatedAt.slice(0, 10))}</small></td><td className="cx-library-screen-only"><LibraryFavoriteForm key={`fav-${data.companyId}-${row.id}`} slug={ctx.slug} companyId={data.companyId} revision={data.favoritesRevision} referenceId={row.id} active={data.favoriteIds.includes(row.id)} />{data.canEdit && <details><summary>Modifier la référence</summary><LibraryReferenceForm key={`ref-${data.companyId}-${row.id}`} slug={ctx.slug} companyId={data.companyId} revision={data.document.revision} row={row} /><LibraryArchiveForm key={`archive-${data.companyId}-${row.id}`} slug={ctx.slug} companyId={data.companyId} revision={data.document.revision} row={row} /></details>}</td></tr>)}</tbody></table></div> : <p className="desc" data-testid="cx-library-empty">Aucune référence active ne correspond à ces filtres.</p>}
      {data.canEdit && <details className="cx-library-screen-only"><summary>Ajouter une référence</summary><LibraryReferenceForm key={`new-${data.companyId}`} slug={ctx.slug} companyId={data.companyId} revision={data.document.revision} /></details>}
      {data.canEdit && archived.length > 0 && <details className="cx-library-screen-only"><summary>Archives · {archived.length} référence(s)</summary><ul className="cx-library-archives">{archived.map(row => <li key={row.id}><strong>{row.title}</strong><span>{row.reference}</span><LibraryArchiveForm key={`restore-${data.companyId}-${row.id}`} slug={ctx.slug} companyId={data.companyId} revision={data.document.revision} row={row} /></li>)}</ul></details>}
    </section>
    <section className="panel cx-library-section"><h3>Accès aux portails officiels</h3><ul className="cx-library-portals">{OFFICIAL_LIBRARY_PORTALS.map(portal => <li key={portal.url}><a href={portal.url} target="_blank" rel="noreferrer">{portal.title}</a><p className="desc">{portal.detail}</p></li>)}</ul></section>
    <details className="panel cx-library-section cx-library-vigilance"><summary>Vigilance et définitions · ?</summary><p>Cette bibliothèque conserve des références documentaires et des notes saisies. Clair ne rédige aucun résumé juridique, ne valide pas l’applicabilité d’un texte et n’en déduit aucune indemnité ni règle conventionnelle. Le document source reste sur son site d’origine.</p><p>La date de lecture indique quand le document a été consulté ; la date de version est déclarée séparément. Vérifie la version et le périmètre applicables dans la source officielle.</p><p>Les favoris sont propres à ton compte et à la société sélectionnée. L’archivage retire une référence de la liste active sans supprimer son contenu ; un éditeur peut la restaurer.</p><p>Sites acceptés : {OFFICIAL_LIBRARY_HOSTS.join(", ")}.</p></details>
  </div>;
}
