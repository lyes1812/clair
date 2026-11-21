"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/workspace";
import { CompanyDocumentError, loadCompanyDocument, saveCompanyDocument } from "@/lib/reporting/company-document-store";
import { BDESE_KEY, BDESE_REGIMES, BdeseError, bdeseDossier, emptyBdeseState, parseBdeseState, putBdeseRow, removeBdeseRow, replaceBdeseDossier, rowFromBdeseForm } from "@/lib/reporting/bdese";

export type BdeseFormState = { error?: string; ok?: string } | undefined;
const fail = (error: unknown): BdeseFormState => ({ error: error instanceof BdeseError || error instanceof CompanyDocumentError ? error.message : "Enregistrement impossible. Recharge la page avant de réessayer." });
function revision(form: FormData): number {
  const raw = String(form.get("revision") ?? "");
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new BdeseError("Révision absente ou invalide. Recharge la page.");
  return Number(raw);
}
const refresh = (slug: string) => revalidatePath(`/e/${slug}/studio-rh/reporting-social`);
export async function saveBdeseScopeAction(slug: string, companyId: string, year: number, _previous: BdeseFormState, form: FormData): Promise<BdeseFormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (workspace.company?.id !== companyId) return { error: "La société affichée a changé. Recharge ce dossier avant de saisir." };
  try {
    const expected = revision(form); const current = await loadCompanyDocument(workspace.id, BDESE_KEY, parseBdeseState, emptyBdeseState);
    if (current.revision !== expected) throw new BdeseError("Le dossier a changé dans un autre onglet. Recharge la page avant de réessayer.");
    const regime = String(form.get("regime") ?? "");
    if (!BDESE_REGIMES.some(r => r.id === regime)) throw new BdeseError("Choisis le cadre du dossier.");
    const agreementReference = String(form.get("agreementReference") ?? "").trim();
    const dossier = bdeseDossier(current, year);
    const next = replaceBdeseDossier(current, { ...dossier, regime: regime as typeof dossier.regime, agreementReference });
    await saveCompanyDocument(workspace.id, session.user.id, BDESE_KEY, expected, next, parseBdeseState, { operation: "scope-saved", itemCount: next.dossiers.reduce((n, d) => n + d.rows.length, 0) });
  } catch (error) { return fail(error); }
  refresh(slug); return { ok: "Cadre du dossier enregistré." };
}
export async function saveBdeseRowAction(slug: string, companyId: string, year: number, rowId: string | null, _previous: BdeseFormState, form: FormData): Promise<BdeseFormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (workspace.company?.id !== companyId) return { error: "La société affichée a changé. Recharge ce dossier avant de saisir." };
  try {
    const expected = revision(form); const current = await loadCompanyDocument(workspace.id, BDESE_KEY, parseBdeseState, emptyBdeseState);
    if (current.revision !== expected) throw new BdeseError("Le dossier a changé dans un autre onglet. Recharge la page avant de réessayer.");
    const row = rowFromBdeseForm(form, rowId ?? randomUUID(), new Date().toISOString(), session.user.name);
    const next = putBdeseRow(current, year, row, rowId !== null);
    await saveCompanyDocument(workspace.id, session.user.id, BDESE_KEY, expected, next, parseBdeseState, { operation: rowId ? "row-updated" : "row-added", itemCount: next.dossiers.reduce((n, d) => n + d.rows.length, 0) });
  } catch (error) { return fail(error); }
  refresh(slug); return { ok: "Information enregistrée dans le dossier de la société." };
}
export async function deleteBdeseRowAction(slug: string, companyId: string, year: number, rowId: string, _previous: BdeseFormState, form: FormData): Promise<BdeseFormState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (workspace.company?.id !== companyId) return { error: "La société affichée a changé. Recharge ce dossier avant de saisir." };
  try {
    const expected = revision(form); const current = await loadCompanyDocument(workspace.id, BDESE_KEY, parseBdeseState, emptyBdeseState);
    if (current.revision !== expected) throw new BdeseError("Le dossier a changé dans un autre onglet. Recharge la page avant de réessayer.");
    const next = removeBdeseRow(current, year, rowId);
    await saveCompanyDocument(workspace.id, session.user.id, BDESE_KEY, expected, next, parseBdeseState, { operation: "row-removed", itemCount: next.dossiers.reduce((n, d) => n + d.rows.length, 0) });
  } catch (error) { return fail(error); }
  refresh(slug); return { ok: "Information retirée du dossier." };
}
