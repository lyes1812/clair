"use server";

import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/workspace";
import { ProviderError } from "@/lib/connectors/http";
import { isMonth, monthRange } from "@/lib/connectors/months";
import { RhPayslipError, resumeRhPayslipScan, startRhPayslipScan } from "@/lib/payroll/rh-payslips-store";

export type RhPayslipSyncState = { error?: string; ok?: string } | undefined;
const wrongCompany = "La société de ce formulaire a changé. Recharge les données avant de réessayer.";

export async function launchRhPayslips(slug: string, companyId: string, _previous: RhPayslipSyncState, form: FormData): Promise<RhPayslipSyncState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (!workspace.company || workspace.company.id !== companyId) return { error: wrongCompany };
  const from = form.get("from"), to = form.get("to");
  const currentMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit" }).format(new Date());
  if (!isMonth(from) || !isMonth(to) || from > to || to > currentMonth || monthRange(from, to).length > 24) return { error: "Choisis une période de 24 mois au plus, sans mois futur." };
  try { await startRhPayslipScan(workspace.id, session.user.id, from, to); }
  catch (error) {
    return { error: error instanceof RhPayslipError ? error.message
      : error instanceof ProviderError ? "La connexion PayFit ne permet pas cette lecture de bulletins. Vérifie ses droits ou réessaie."
        : "Lecture des compléments des bulletins indisponible. Aucune donnée de paie remplacée." };
  }
  revalidatePath(`/e/${slug}/donnees/payfit`);
  revalidatePath(`/e/${slug}/studio-rh`, "layout");
  return { ok: "Lecture des compléments lancée. Seuls les bulletins des mois confirmés clôturés par PayFit seront traités." };
}

export async function resumeRhPayslips(slug: string, companyId: string, _previous: RhPayslipSyncState, _form: FormData): Promise<RhPayslipSyncState> {
  const { workspace } = await requireWorkspace(slug, "editor");
  if (!workspace.company || workspace.company.id !== companyId) return { error: wrongCompany };
  try { await resumeRhPayslipScan(workspace.id); }
  catch (error) { return { error: error instanceof RhPayslipError ? error.message : "Reprise des compléments indisponible. Réessaie depuis la société sélectionnée." }; }
  revalidatePath(`/e/${slug}/donnees/payfit`);
  revalidatePath(`/e/${slug}/studio-rh`, "layout");
  return { ok: "Reprise demandée ; le traitement continue depuis son dernier point enregistré." };
}
