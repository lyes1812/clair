import { ExportMenu } from "@/components/ExportMenu";
import { Money, MoneyUnitLabel } from "@/components/Money";
import { companyAddress } from "@/lib/company-routing";
import { formatDate, formatMonth } from "@/lib/dates";
import { isMonth } from "@/lib/connectors/months";
import { dateTimeFmt } from "@/lib/connectors/labels";
import { PAYROLL_BOOK_DEFINITIONS, PAYROLL_BOOK_PAGE_SIZE, type PayrollBookModel, type PayrollBookRow } from "@/lib/rh/payroll-book";
import { formatPayrollItemCents, type PayrollItemMoney } from "@/lib/rh/payroll-items";
import { PrintAction } from "../reporting-social/PrintAction";

export type PayrollBookViewProps = { slug: string; model: PayrollBookModel; months: string[]; notices: string[]; companyId: string | null; workspaceName: string; printMode?: boolean };
const number = (value: number) => new Intl.NumberFormat("fr-FR").format(value);
const monthLabel = (month: string) => isMonth(month) ? formatMonth(month) : "Mois indisponible";
function Amount({ amount }: { amount: PayrollItemMoney }) {
  return amount.kind === "value" ? <Money cents={amount.cents} exactText={formatPayrollItemCents(amount.cents)} /> : <span className="nd" title={amount.reason}>n.d.<span className="book-sr"> — {amount.reason}</span></span>;
}
export function payrollBookQuery(model: PayrollBookModel, companyId: string | null, extras: Record<string, string> = {}): string {
  const params = new URLSearchParams({ vue: "livre", mois: model.month });
  if (companyId) params.set("societe", companyId);
  if (model.filter.rubricKey) params.set("rubrique", model.filter.rubricKey);
  if (model.filter.nature) params.set("nature", model.filter.nature);
  if (model.detailsAllowed && model.filter.q) params.set("q", model.filter.q);
  for (const [key, value] of Object.entries(extras)) params.set(key, value);
  return params.toString();
}
function Source({ row, slug, companyId, expanded }: { row: PayrollBookRow; slug: string; companyId: string | null; expanded: boolean }) {
  return <details className="book-source" open={expanded}><summary>Source <span aria-hidden="true">?</span></summary><div>{row.provenance.map((source, index) => <p key={`${source.recordId}-${index}`}>
    {source.syncId ? <a href={companyAddress(`/e/${slug}/donnees/synchro/${encodeURIComponent(source.syncId)}`, companyId)}>Lecture appliquée</a> : "Lecture non renseignée"} · {source.period} · {source.path}
  </p>)}</div></details>;
}
function BookRows({ rows, slug, companyId, printMode }: { rows: PayrollBookRow[]; slug: string; companyId: string | null; printMode: boolean }) {
  return <div className="table-wrap book-scroll" tabIndex={0} role="region" aria-label="Lignes du livre des rémunérations">
    <table className="data-table kpi-table book-table" data-testid="payroll-book-rows"><caption className="book-sr">Lignes source des rémunérations après filtres ; les rubriques sont indépendantes.</caption>
      <thead><tr><th scope="col">Collaborateur / contrat</th><th scope="col">Famille / type DSN</th><th scope="col">Compte</th><th className="num" scope="col">Montant</th><th scope="col">Période / versement</th><th scope="col">Source</th></tr></thead>
      <tbody>{rows.map((row, index) => <tr key={`${row.id}-${index}`}><th scope="row">
        {row.personKey ? <a href={companyAddress(`/e/${slug}/studio-rh/collaborateurs/p/${encodeURIComponent(row.personKey)}`, companyId)}>{row.personLabel ?? "Nom non renseigné"}</a> : <span className="nd">{row.attachment === "no-contract" ? "Sans contrat dans la source" : "Collaborateur non rattaché"}</span>}
        {row.contractKey ? <a className="book-sub" href={companyAddress(`/e/${slug}/studio-rh/collaborateurs/c/${encodeURIComponent(row.contractKey)}`, companyId)}>{row.contractLabel ?? "Contrat rattaché"}</a> : <span className="book-sub">{row.attachment === "no-contract" ? "Ligne sans contrat" : "Rattachement n.d."}</span>}
      </th><td>{row.rubricLabel}</td><td>{row.accountId ?? "Sans objet"}{row.accountLabel && <span className="book-sub">{row.accountLabel}</span>}</td><td className="num"><Amount amount={row.amount} /></td><td>
        {row.startDate || row.endDate ? <span>{formatDate(row.startDate)} → {formatDate(row.endDate)}</span> : "Mois du journal"}
        {row.paymentDate && <span className="book-sub">Versé le {formatDate(row.paymentDate)}</span>}
      </td><td><Source row={row} slug={slug} companyId={companyId} expanded={printMode} /></td></tr>)}</tbody>
    </table>
  </div>;
}

export function PayrollBookView({ slug, model, months, notices, companyId, workspaceName, printMode = false }: PayrollBookViewProps) {
  const base = `/e/${slug}/studio-rh/kpi`;
  const sourceLabel = model.source === "payfit" ? "Journal comptable de paie PayFit" : model.source === "dsn" ? "Rémunérations DSN · S21.G00.51" : "Source indisponible";
  const date = model.readAt ? new Date(model.readAt) : null;
  const sourceRead = date && Number.isFinite(date.getTime()) ? dateTimeFmt.format(date) : "n.d.";
  const reasons = [...new Set([...notices, ...model.notices, ...(model.reason ? [model.reason] : [])])];
  const query = payrollBookQuery(model, companyId);
  const tableRows = printMode ? model.rows : model.pageRows;
  return <div className={`payroll-book${printMode ? " book-print-view" : ""}`} data-testid="payroll-book">
    <div className="book-heading"><div>{printMode ? <h1>Livre de paie</h1> : <h2>Livre de paie</h2>}<p className="desc">Rémunérations lues · {monthLabel(model.month)}</p></div>
      <div className="book-actions">{printMode ? <><a className="btn" href={`${base}?${query}`}>Retour au livre</a><PrintAction disabled={model.kind === "nd"} /></> : <ExportMenu options={[
        { label: "Excel · toutes les lignes filtrées", href: `${base}/payroll-book/export?${payrollBookQuery(model, companyId, { detail: model.detailsAllowed ? "1" : "0" })}` },
        { label: "PDF · préparer le document", href: `${base}/payroll-book/print?${query}` },
      ]} />}</div>
    </div>
    <p className="book-company" data-testid="payroll-book-company">{workspaceName}</p>
    {!printMode && <form className="filters bar kpi-bar book-filters" method="get" action={base} aria-label="Filtres du livre de paie" data-testid="payroll-book-filters">
      <input type="hidden" name="vue" value="livre" />{companyId && <input type="hidden" name="societe" value={companyId} />}
      <label className="field-row"><span>Mois clos</span><select className="select" name="mois" defaultValue={model.month}>
        {!months.includes(model.month) && <option value={model.month}>{monthLabel(model.month)}</option>}
        {[...months].reverse().map(month => <option key={month} value={month}>{monthLabel(month)}</option>)}
      </select></label>
      <label className="field-row"><span>{model.source === "dsn" ? "Type de rémunération DSN" : "Famille comptable"}</span><select className="select" name="rubrique" defaultValue={model.filter.rubricKey}>
        <option value="">Toutes · totaux séparés</option>{model.filter.rubricKey && !model.rubrics.some(r => r.key === model.filter.rubricKey) && <option value={model.filter.rubricKey}>Rubrique indisponible</option>}
        {model.rubrics.map(rubric => <option key={rubric.key} value={rubric.key}>{rubric.label}</option>)}
      </select></label>
      <label className="field-row"><span>Nature du contrat lu</span><select className="select" name="nature" defaultValue={model.filter.nature}>
        <option value="">Toutes · lignes non rattachées incluses</option>{model.filter.nature && !model.natures.some(n => n.value === model.filter.nature) && <option value={model.filter.nature}>Nature indisponible</option>}
        {model.natures.map(nature => <option key={nature.value} value={nature.value}>{nature.label}</option>)}
      </select></label>
      {model.detailsAllowed && <label className="field-row book-search"><span>Rechercher</span><input type="search" name="q" maxLength={80} defaultValue={model.filter.q} placeholder="Collaborateur, contrat, compte…" /></label>}
      <div className="book-actions"><button className="btn" type="submit">Afficher</button><a href={companyAddress(`${base}?vue=livre`, companyId)}>Dernier mois clos</a></div>
    </form>}
    <p className="book-context">{sourceLabel} · lecture du {sourceRead}{!model.detailsAllowed && " · vue agrégée"}</p>
    <details className="book-vigilance" open={printMode} data-testid="payroll-book-vigilance"><summary>Vigilance <span aria-hidden="true">?</span></summary><div>
      <p>Le livre reprend les rémunérations disponibles dans la source, avec leurs dates et rattachements. Le détail complet des bulletins et le net ne sont pas disponibles dans cette lecture.</p>
      {model.source === "dsn" ? <p>Les types DSN peuvent se recouvrir. Aucun total général n’est calculé entre types.</p> : <p>Les familles comptables ne sont pas les rubriques détaillées des bulletins. Aucun total général n’est calculé entre familles.</p>}
      {reasons.map(reason => <p key={reason}>{reason}</p>)}
    </div></details>
    {model.kind === "nd" ? <section className="panel book-panel" data-testid="payroll-book-unavailable"><h3>n.d. — lecture indisponible</h3><p>{model.reason}</p><a href={companyAddress(`/e/${slug}/donnees`, companyId)}>Vérifier les sources</a></section> : <>
      <dl className="facts book-counts"><div><dt>Lignes retenues</dt><dd>{number(model.selectedRows)}</dd></div><div><dt>Sans rattachement certain</dt><dd>{number(model.unlinkedRows)}</dd></div><div><dt>Sans montant exploitable</dt><dd>{number(model.missingAmounts)}</dd></div></dl>
      <section className="panel book-panel"><div className="book-section-heading"><h3>Totaux par {model.source === "dsn" ? "type DSN" : "famille comptable"}</h3><span className="desc"><MoneyUnitLabel /></span></div>
        {model.totals.length ? <div className="table-wrap book-scroll" tabIndex={0} role="region" aria-label="Totaux indépendants du livre de paie"><table className="data-table kpi-table" data-testid="payroll-book-totals"><thead><tr><th scope="col">{model.source === "dsn" ? "Type DSN" : "Famille"}</th><th className="num" scope="col">Occurrences</th><th className="num" scope="col">Montant</th></tr></thead><tbody>{model.totals.map(total => <tr key={total.key}><th scope="row">{total.label}</th><td className="num">{number(total.occurrences)}</td><td className="num"><Amount amount={total.amount} /></td></tr>)}</tbody></table></div> : <p className="desc">Aucune ligne ne correspond aux filtres.</p>}
        {!model.detailsAllowed && <p className="desc book-foot" data-testid="payroll-book-reader">Le détail nominatif est réservé aux éditeurs et administrateurs.</p>}
      </section>
      {model.detailsAllowed && <section className="panel book-panel"><div className="book-section-heading"><h3>Lignes source</h3><span className="desc">{printMode ? `${number(model.selectedRows)} ligne(s) filtrée(s)` : `Page ${number(model.page)} / ${number(model.pages)} · ${PAYROLL_BOOK_PAGE_SIZE} lignes au plus`}</span></div>
        {tableRows.length ? <BookRows rows={tableRows} slug={slug} companyId={companyId} printMode={printMode} /> : <p className="desc">Aucune ligne ne correspond aux filtres.</p>}
        {!printMode && model.pages > 1 && <nav className="book-pagination" aria-label="Pages du livre de paie">{model.page > 1 && <a className="btn" href={`${base}?${payrollBookQuery(model, companyId, { page: String(model.page - 1) })}`}>Page précédente</a>}<span>{number(model.page)} / {number(model.pages)}</span>{model.page < model.pages && <a className="btn" href={`${base}?${payrollBookQuery(model, companyId, { page: String(model.page + 1) })}`}>Page suivante</a>}</nav>}
      </section>}
    </>}
    <details className="panel book-panel book-method" open={printMode} data-testid="payroll-book-definitions"><summary>Définitions <span aria-hidden="true">?</span></summary><dl>{PAYROLL_BOOK_DEFINITIONS.map(definition => <div key={definition.term}><dt>{definition.term}</dt><dd>{definition.definition}</dd></div>)}</dl></details>
  </div>;
}
