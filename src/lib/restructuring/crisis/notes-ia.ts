import { sha256 } from "@/lib/crypto";
import { callJson } from "@/lib/ia/client";
import { checkTagged, factsFingerprint, NOTE_PROMPT_VERSION, NoteOutput, noteSystem, noteUser, type Fact, type NoteKind, type StoredNote } from "./notes";

export class NoteRejected extends Error {}
export type NoteJournal = (detail: { model: string; promptVersion: string; inputHash: string; kind: NoteKind; facts: number; status: "ok" | "rejetee" | "echec" }) => Promise<void>;

/**
 * Cap 13, lot L7b : rédaction d'une note par le modèle. Il ne reçoit que les balises et leurs valeurs agrégées (aucun nom).
 * Une réponse avec un chiffre hors balise ou une balise inconnue est rejetée et rien n'est enregistré.
 */
export async function draftNote(kind: NoteKind, facts: Fact[], journal: NoteJournal, now = new Date()): Promise<StoredNote> {
  const system = noteSystem(kind);
  const user = noteUser(facts);
  const inputHash = sha256(`${NOTE_PROMPT_VERSION}\n${system}\n${user}`);
  let result;
  try { result = await callJson({ system, user, schema: NoteOutput, maxTokens: 4000 }); }
  catch (error) {
    await journal({ model: "n.d.", promptVersion: NOTE_PROMPT_VERSION, inputHash, kind, facts: facts.length, status: "echec" });
    throw error;
  }
  const sections = result.output.sections.map((s) => ({ title: s.intertitre.trim(), text: s.texte.trim() })).filter((s) => s.title || s.text).slice(0, 8);
  const check = checkTagged(sections, facts, "ia");
  await journal({ model: result.model, promptVersion: NOTE_PROMPT_VERSION, inputHash, kind, facts: facts.length, status: check.ok ? "ok" : "rejetee" });
  if (!check.ok) throw new NoteRejected(check.reason);
  return { sections, model: result.model, promptVersion: NOTE_PROMPT_VERSION, generatedAt: now.toISOString(), factsFingerprint: factsFingerprint(facts), editedAt: null };
}
