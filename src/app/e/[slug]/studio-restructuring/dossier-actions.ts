"use server";

import { revalidatePath } from "next/cache";
import { recordEvent } from "@/lib/events";
import { IaRefused, IaUnavailable, iaConfigured } from "@/lib/ia/client";
import { loadDashboardContext } from "@/lib/restructuring/crisis/dashboard-context";
import { DossierError, updateDossier } from "@/lib/restructuring/crisis/dossier-store";
import { checkTagged, factsFingerprint, isNoteKind, isProcedure, PIECES, sectionsFromText, type NoteKind, type PieceStatus, type ProcedureId } from "@/lib/restructuring/crisis/notes";
import { draftNote, NoteRejected } from "@/lib/restructuring/crisis/notes-ia";
import { requireWorkspace } from "@/lib/workspace";
import type { FormState } from "../studio-rh/hypotheses/actions";

// Cap 13, lot L7b : procédure visée, notes rédigées par l'IA (agrégats seulement), pièces à joindre.
const failure = (error: unknown, fallback: string): FormState => ({ error: error instanceof DossierError ? error.message : fallback });
const done = (slug: string, ok: string): FormState => { revalidatePath(`/e/${slug}/studio-restructuring`); return { ok }; };

export async function saveProcedureAction(slug: string, _previous: FormState, form: FormData): Promise<FormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  const raw = String(form.get("procedure") ?? "");
  const procedure: ProcedureId | null = raw === "" ? null : isProcedure(raw) ? raw : null;
  if (raw !== "" && !procedure) return { error: "Procédure inconnue." };
  try { await updateDossier(workspace.id, session.user.id, (d) => ({ ...d, procedure }), { operation: "procedure", procedure }); }
  catch (error) { return failure(error, "Enregistrement refusé. Recharge la page avant de réessayer."); }
  return done(slug, procedure ? "Procédure visée enregistrée." : "Procédure visée retirée.");
}

/** Rédaction par Mistral : seules les balises et leurs valeurs agrégées partent ; l'appel est journalisé sans texte. */
export async function draftNoteAction(slug: string, kind: NoteKind, query: Record<string, string>, _previous: FormState, _form: FormData): Promise<FormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (!isNoteKind(kind)) return { error: "Note inconnue." };
  if (!iaConfigured()) return { error: "IA non configurée : aucune clé d’API Mistral sur cet environnement. Rien n’a été envoyé." };
  const ctx = await loadDashboardContext(slug, query);
  if (ctx.dossierUnreadable) return { error: "Dossier enregistré illisible : rien n’a été envoyé." };
  let note;
  try {
    note = await draftNote(kind, ctx.facts, (detail) => recordEvent(workspace.id, session.user.id, "ia.called", { task: "note", ...detail }));
  } catch (error) {
    if (error instanceof IaUnavailable || error instanceof IaRefused || error instanceof NoteRejected) return { error: `${error.message} Rien n’a été enregistré.` };
    return { error: "La rédaction a échoué. Rien n’a été enregistré." };
  }
  try { await updateDossier(workspace.id, session.user.id, (d) => ({ ...d, notes: { ...d.notes, [kind]: note } }), { operation: "note-drafted", note: kind, model: note.model }); }
  catch (error) { return failure(error, "La note rédigée n’a pas pu être enregistrée."); }
  return done(slug, "Note rédigée : relis-la avant de l’utiliser.");
}

/** Note relue et modifiée à la main : « ## intertitre » puis le texte. Les balises restent remplacées par Clair. */
export async function saveNoteAction(slug: string, kind: NoteKind, query: Record<string, string>, _previous: FormState, form: FormData): Promise<FormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (!isNoteKind(kind)) return { error: "Note inconnue." };
  const raw = String(form.get("text") ?? "");
  if (raw.length > 30_000) return { error: "Note trop longue." };
  const sections = sectionsFromText(raw);
  const ctx = await loadDashboardContext(slug, query);
  const check = checkTagged(sections, ctx.facts, "saisie");
  if (!check.ok) return { error: check.reason };
  if (!ctx.dossier.notes[kind]) return { error: "Aucune note à modifier : fais-la d’abord rédiger." };
  try {
    await updateDossier(workspace.id, session.user.id, (d) => {
      const current = d.notes[kind];
      if (!current) throw new DossierError("La note a été supprimée entre-temps.");
      return { ...d, notes: { ...d.notes, [kind]: { ...current, sections, editedAt: new Date().toISOString(), factsFingerprint: factsFingerprint(ctx.facts) } } };
    }, { operation: "note-edited", note: kind });
  } catch (error) { return failure(error, "Enregistrement refusé. Recharge la page avant de réessayer."); }
  return done(slug, "Note enregistrée.");
}

export async function deleteNoteAction(slug: string, kind: NoteKind, _previous: FormState, _form: FormData): Promise<FormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (!isNoteKind(kind)) return { error: "Note inconnue." };
  try { await updateDossier(workspace.id, session.user.id, (d) => { const notes = { ...d.notes }; delete notes[kind]; return { ...d, notes }; }, { operation: "note-deleted", note: kind }); }
  catch (error) { return failure(error, "Suppression refusée. Recharge la page avant de réessayer."); }
  return done(slug, "Note supprimée.");
}

/** État des pièces que le dirigeant fournit : fournie, sans objet, ou à fournir (champ vide). */
export async function savePiecesAction(slug: string, procedure: ProcedureId, _previous: FormState, form: FormData): Promise<FormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (!isProcedure(procedure)) return { error: "Procédure inconnue." };
  const next: Record<string, PieceStatus> = {};
  for (const p of PIECES[procedure]) {
    if (p.clair === "oui") continue;
    const v = String(form.get(`piece-${p.id}`) ?? "");
    if (v === "fournie" || v === "sans_objet") next[p.id] = v;
    else if (v !== "") return { error: "État de pièce inconnu." };
  }
  try { await updateDossier(workspace.id, session.user.id, (d) => ({ ...d, pieces: { ...d.pieces, [procedure]: next } }), { operation: "pieces", procedure, count: Object.keys(next).length }); }
  catch (error) { return failure(error, "Enregistrement refusé. Recharge la page avant de réessayer."); }
  return done(slug, "Pièces enregistrées.");
}
