import { formatDate } from "@/lib/dates";
import { IA_MODEL, IA_PROVIDER } from "@/lib/ia/client";
import type { DashboardContext } from "@/lib/restructuring/crisis/dashboard-context";
import { NOTE_KINDS, PIECE_STATUS_LABEL, PROCEDURES, pieceRows, renderTagged, sectionsToText, type NoteKind, type ProcedureId } from "@/lib/restructuring/crisis/notes";
import { ActionForm } from "../studio-rh/hypotheses/ActionForm";
import type { FormState } from "../studio-rh/hypotheses/actions";
import { PanelHead } from "../studio-rh/masse-salariale/components";

type Action = (prev: FormState, f: FormData) => Promise<FormState>;
export type DossierActions = {
  procedure: Action;
  draft: Partial<Record<NoteKind, Action>>; save: Partial<Record<NoteKind, Action>>; remove: Partial<Record<NoteKind, Action>>;
  pieces: Partial<Record<ProcedureId, Action>>;
};

function Note({ p, kind, label, actions }: { p: DashboardContext; kind: NoteKind; label: string; actions?: DossierActions }) {
  const note = p.dossier.notes[kind];
  const stale = note && note.factsFingerprint !== p.factsFingerprint;
  return <article className="dossier-note-block" data-testid={`dossier-note-${kind}`}>
    <h3>{label}</h3>
    {note ? <>
      <p className="desc" data-testid={`dossier-note-${kind}-meta`}>Rédigée par {IA_PROVIDER} ({note.model}) le {formatDate(note.generatedAt.slice(0, 10))}{note.editedAt ? `, modifiée à la main le ${formatDate(note.editedAt.slice(0, 10))}` : ""}. Chaque chiffre est inséré par Clair.</p>
      {stale ? <p className="notice" data-testid={`dossier-note-${kind}-stale`}>Les chiffres du dossier ont changé depuis la rédaction : ils sont à jour dans le texte, mais relis le propos.</p> : null}
      <div className="dossier-note-text">{note.sections.map((s, i) => <section key={i}><h4>{renderTagged(s.title, p.facts)}</h4>{renderTagged(s.text, p.facts).split(/\n{2,}/).map((para, j) => <p key={j}>{para}</p>)}</section>)}</div>
      {actions?.save[kind] ? <details className="dossier-edit"><summary>Modifier le texte</summary>
        <ActionForm key={note.editedAt ?? note.generatedAt} action={actions.save[kind]!} submit="Enregistrer la note" testid={`dossier-note-${kind}-edit`} plain>
          <p className="desc">« ## » ouvre un intertitre. Garde les balises entre accolades : Clair les remplace par les chiffres du dossier.</p>
          <textarea name="text" className="input" rows={14} defaultValue={sectionsToText(note.sections)} aria-label={`Texte de la note : ${label}`} />
        </ActionForm>
        {actions.remove[kind] ? <ActionForm action={actions.remove[kind]!} submit="Supprimer la note" testid={`dossier-note-${kind}-delete`} danger compact confirm="Supprimer cette note ?" /> : null}
      </details> : null}
    </> : <p className="desc">Aucune note rédigée.</p>}
    {actions?.draft[kind] ? <ActionForm action={actions.draft[kind]!} submit={note ? "Rédiger à nouveau" : "Rédiger avec l’IA"} testid={`dossier-note-${kind}-draft`} plain confirm={note ? "La note actuelle et ses modifications seront remplacées." : undefined} /> : null}
  </article>;
}

export function DossierSection({ p, actions }: { p: DashboardContext; actions?: DossierActions }) {
  const proc = p.dossier.procedure ? PROCEDURES.find((x) => x.id === p.dossier.procedure)! : null;
  const rows = proc ? pieceRows(proc.id, p.dossier.pieces[proc.id] ?? {}, {
    plan: p.plan.kind === "value", claims: p.claims.kind === "value",
    planReason: p.plan.kind === "nd" ? p.plan.reason : null, claimsReason: p.claims.kind === "nd" ? p.claims.reason : null,
  }) : [];
  return <section className="panel restructuring-section" data-testid="dashboard-dossier">
    <PanelHead title="Dossier : notes et pièces à joindre" desc="Repris dans l’Excel et le PDF du dossier de crise" />
    {p.dossierUnreadable ? <p className="notice">Dossier enregistré illisible : rien n’est affiché ni remplacé.</p> : null}
    {actions ? <ActionForm key={p.dossier.procedure ?? "aucune"} action={actions.procedure} submit="Enregistrer" testid="dossier-procedure" className="filters bar">
      <div className="field-row"><label htmlFor="dossier-procedure-select">Procédure visée</label>
        <select id="dossier-procedure-select" name="procedure" className="select" defaultValue={p.dossier.procedure ?? ""}><option value="">Non choisie</option>{PROCEDURES.map((x) => <option key={x.id} value={x.id}>{x.label} ({x.article})</option>)}</select></div>
    </ActionForm> : <p className="desc">Procédure visée : {proc ? `${proc.label} (${proc.article})` : "non choisie"}.</p>}

    <h3>Notes</h3>
    <p className="desc" data-testid="dossier-ia">{p.iaReady ? <>Rédaction par {IA_PROVIDER} ({IA_MODEL}). Seuls des agrégats sont envoyés, sans aucun nom de créancier, de salarié ni de scénario ; chaque appel est journalisé.</> : <>IA non configurée sur cet environnement (aucune clé d’API {IA_PROVIDER}) : aucune donnée n’est envoyée et les notes ne peuvent pas être rédigées.</>}</p>
    {NOTE_KINDS.filter((k) => k.id === "synthese" || k.id === p.dossier.procedure).map((k) => <Note key={k.id} p={p} kind={k.id} label={k.label} actions={p.iaReady || p.dossier.notes[k.id] ? actions : undefined} />)}
    <details className="dossier-edit"><summary>Valeurs que les notes peuvent citer ({p.facts.length})</summary>
      <div className="table-wrap"><table className="data-table" data-testid="dossier-facts"><thead><tr><th scope="col">Balise</th><th scope="col">Valeur</th><th scope="col">Libellé</th></tr></thead><tbody>{p.facts.map((f) => <tr key={f.tag}><td><code>{`{${f.tag}}`}</code></td><td>{f.text}</td><td>{f.label}</td></tr>)}</tbody></table></div>
    </details>

    <h3>Pièces à joindre</h3>
    {!proc ? <p className="desc">Choisis la procédure visée pour afficher la liste des pièces.</p> : (() => {
      const table = <div className="table-wrap"><table className="data-table" data-testid="dossier-pieces"><thead><tr><th scope="col">{proc.article}</th><th scope="col">Pièce</th><th scope="col">État</th><th scope="col">Détail</th></tr></thead><tbody>
        {rows.map((r) => <tr key={r.id} data-piece={r.id} data-status={r.status}><td>{r.ref}</td><th scope="row" className="wrap">{r.label}</th>
          <td>{r.status === "produite" ? <strong>Produite par Clair</strong> : r.status === "nd" ? <span className="nd">n.d.</span> : actions?.pieces[proc.id] ? <select name={`piece-${r.id}`} className="select" defaultValue={r.status === "a_fournir" ? "" : r.status} aria-label={`État : ${r.label}`}><option value="">À fournir</option><option value="fournie">Fournie</option><option value="sans_objet">Sans objet</option></select> : PIECE_STATUS_LABEL[r.status]}</td>
          <td className="wrap">{r.detail}</td></tr>)}
      </tbody></table></div>;
      return actions?.pieces[proc.id] ? <ActionForm key={JSON.stringify(p.dossier.pieces[proc.id] ?? {})} action={actions.pieces[proc.id]!} submit="Enregistrer les pièces" testid="dossier-pieces-form">{table}</ActionForm> : table;
    })()}
    <p className="desc">Liste tirée de l’article {proc?.article ?? "R.611-18, R.611-22 ou R.621-1"} du Code de commerce ; formulation à vérifier sur Légifrance avant dépôt.</p>
  </section>;
}
