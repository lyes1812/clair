import "@/styles/restructuring.css";
import "@/styles/cap13-dossier.css";
import { formatDate } from "@/lib/dates";
import type { ColumnSpec, ExportCell, SheetSpec } from "@/lib/export/xlsx";
import { formatParis } from "@/lib/export/xlsx";
import { formatEuros } from "@/lib/money";
import { loadDashboardContext } from "@/lib/restructuring/crisis/dashboard-context";
import { CONFIDENTIAL, crisisWorkbook, dossierFingerprint } from "@/lib/restructuring/crisis/export";
import { recordDossierEdition } from "@/lib/restructuring/crisis/versions";
import { requireWorkspace } from "@/lib/workspace";
import { PrintDossier } from "./PrintDossier";

export const dynamic = "force-dynamic";

// Cap 13, lot L7 : dossier de crise imprimable (PDF par le navigateur). Il affiche les feuilles du classeur Excel, cellule
// par cellule, sans autre calcul : écran = Excel = PDF au centime. Chaque ouverture est une édition versionnée et journalisée.
// Il nomme les créanciers : réservé aux éditeurs et administrateurs de l'espace.

function Cell({ value, column }: { value: ExportCell | undefined; column: ColumnSpec }) {
  if (value === undefined || value === "") return <td />;
  if (typeof value === "object" && "nd" in value) return <td className={column.kind === "text" ? undefined : "num"}><span className="nd">n.d.</span> <small className="dossier-reason">{value.nd}</small></td>;
  if (typeof value === "object") return <td className="num">{value.exact.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}</td>;
  if (typeof value === "number") return <td className="num">{column.kind === "eur" ? formatEuros(value) : value.toLocaleString("fr-FR")}</td>;
  return <td className={column.kind === "date" ? "num" : undefined}>{column.kind === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDate(value) : value}</td>;
}

function Sheet({ sheet, title, wide = false, testid }: { sheet: SheetSpec; title?: string; wide?: boolean; testid: string }) {
  return <section className={`dossier-section${wide ? " wide" : ""}`} data-testid={testid}>
    <h3>{title ?? sheet.name}</h3>
    {sheet.rows.length ? <table className="data-table dossier-table">
      <thead><tr>{sheet.columns.map((c) => <th scope="col" key={c.key} className={c.kind === "text" ? undefined : "num"}>{c.header}</th>)}</tr></thead>
      <tbody>{sheet.rows.map((row, i) => <tr key={i} data-row={typeof row[0] === "string" ? row[0] : undefined}>{sheet.columns.map((c, j) => <Cell key={c.key} value={row[j]} column={c} />)}</tr>)}</tbody>
    </table> : <p className="desc">Aucune ligne.</p>}
    {sheet.note ? <p className="dossier-note">{sheet.note}</p> : null}
  </section>;
}

export default async function DossierPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const { session, workspace } = await requireWorkspace(slug, "editor");
  const raw = await searchParams;
  const query = Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === "string"));
  const ctx = await loadDashboardContext(slug, query);
  const generatedAt = new Date().toISOString();
  const spec = crisisWorkbook({ ...ctx, generatedAt });
  if (!spec) return <div className="panel"><h1>Dossier de crise</h1><p className="nd" data-testid="dossier-nd">n.d. — aucun FEC appliqué et aucun solde de départ saisi : rien à éditer.</p></div>;
  const version = await recordDossierEdition(workspace.id, session.user.id, { format: "pdf", fingerprint: dossierFingerprint(spec), scenario: ctx.scenarioPlan?.kind === "value" ? ctx.scenarioPlan.scenario.name : null });
  const get = (name: string) => spec.sheets.find((s) => s.name === name) ?? null;
  const claims = get("Créances");
  const rankIndex = claims ? claims.columns.findIndex((c) => c.key === "rank") : -1;
  const suretes: SheetSpec | null = claims ? { ...claims, name: "Sûretés", rows: claims.rows.filter((r) => r[rankIndex] === "Garanti par une sûreté"), note: "Créances classées « Garanti par une sûreté » (rang choisi dans Clair, jamais supposé). La nature et l’assiette de la sûreté sont à joindre par le conseil." } : null;
  const annexes: [SheetSpec | null, string, boolean][] = [
    [get("Plan 13 semaines"), "Annexe 1 · Plan de trésorerie à 13 semaines", true],
    [get("Passif par rang et échéance"), "Annexe 2 · État des créances : échéancier par rang", true],
    [claims, "Annexe 3 · État des créances : détail", true],
    [get("Disponibilités"), "Annexe 4 · Actif disponible : comptes de trésorerie", false],
    [suretes, "Annexe 5 · Sûretés", true],
  ];
  const back = `/e/${slug}/studio-restructuring?${new URLSearchParams({ vue: "dashboard", ...(ctx.exercise ? { exercice: ctx.exercise.filename } : {}), ...(ctx.asOf ? { date: ctx.asOf } : {}) })}`;
  const sum = get("Synthèse");
  const creditors = get("Premiers créanciers");
  const notes = get("Notes");
  const pieces = get("Pièces à joindre");
  return <article className="dossier" data-testid="cap13-dossier" data-version={version.number}>
    <div className="dossier-screen-only dossier-actions"><a className="btn" href={back}>Retour au tableau de bord</a><PrintDossier /></div>
    <header className="dossier-cover">
      <p className="dossier-mark" data-testid="dossier-mark">{CONFIDENTIAL}</p>
      <h1>Dossier de crise · {workspace.name}</h1>
      <dl className="dossier-meta">
        <div><dt>Version</dt><dd data-testid="dossier-version">v{version.number}{version.sameAs ? ` (mêmes données que la v${version.sameAs})` : ""}</dd></div>
        <div><dt>Édité le</dt><dd>{formatParis(generatedAt)}</dd></div>
        {spec.filters.map((f) => <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}
        <div><dt>Empreinte des données (SHA-256)</dt><dd className="dossier-hash" data-testid="dossier-fingerprint">{version.fingerprint}</dd></div>
      </dl>
    </header>
    <h2>Tableau de bord</h2>
    {sum ? <Sheet sheet={sum} title="Synthèse" testid="dossier-synthese" /> : null}
    {creditors ? <Sheet sheet={creditors} title="Dix premiers créanciers" testid="dossier-creditors" /> : null}
    {ctx.alerts.length ? <section className="dossier-section" data-testid="dossier-alerts"><h3>Alertes</h3><ul>{ctx.alerts.map((a, i) => <li key={i}><strong>{a.source}</strong> : {a.text}</li>)}</ul></section> : null}
    {notes ? <section className="dossier-section dossier-notes" data-testid="dossier-notes"><h2>Notes</h2>
      {notes.rows.map((r, i) => <div key={i}>{r[0] !== notes.rows[i - 1]?.[0] ? <><h3>{String(r[0])}</h3><p className="dossier-note">{String(r[3])}</p></> : null}<h4>{String(r[1])}</h4>{String(r[2]).split(/\n{2,}/).map((para, j) => <p key={j}>{para}</p>)}</div>)}
      <p className="dossier-note">{notes.note}</p></section> : null}
    {pieces ? <Sheet sheet={pieces} title={`Pièces à joindre · ${spec.filters.find((f) => f.label === "Procédure visée")?.value ?? ""}`} testid="dossier-pieces" /> : null}
    <h2 className="dossier-annexes">Annexes chiffrées</h2>
    {annexes.map(([sheet, title, wide], i) => sheet ? <Sheet key={title} sheet={sheet} title={title} wide={wide} testid={`dossier-annexe-${i + 1}`} /> : null)}
    <footer className="dossier-foot">{CONFIDENTIAL} · v{version.number} · {version.fingerprint.slice(0, 16)}… · Les chiffres sont ceux du classeur Excel de la même version, au centime. Le plan est une projection à partir d’hypothèses saisies ; il ne constate pas un état de cessation des paiements.</footer>
  </article>;
}
