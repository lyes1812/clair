"use server";

import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/workspace";
import { ProviderError } from "@/lib/connectors/http";
import { CompanyDocumentError, PayfitInsightsError, refreshStoredPayfitInsights } from "@/lib/rh/payfit-insights-store";

export type InsightSyncState = { error?: string; ok?: string } | undefined;
export async function completePayfitInsights(slug: string, companyId: string, revision: number, _previous: InsightSyncState, _form: FormData): Promise<InsightSyncState> {
  const { workspace, session } = await requireWorkspace(slug, "editor");
  if (!workspace.company || workspace.company.id !== companyId) return { error: "La société de ce formulaire a changé. Recharge les données avant de réessayer." };
  try { await refreshStoredPayfitInsights(workspace.id, session.user.id, revision); }
  catch (error) {
    return { error: error instanceof PayfitInsightsError || error instanceof CompanyDocumentError ? error.message
      : error instanceof ProviderError ? "La connexion PayFit ne permet pas cette lecture RH. Vérifie ses droits ou réessaie."
        : "Lecture RH complémentaire indisponible. Aucune donnée de paie remplacée." };
  }
  revalidatePath(`/e/${slug}/donnees/payfit`);
  revalidatePath(`/e/${slug}/studio-rh`, "layout");
  return { ok: "Données RH complétées pour la société sélectionnée. L’historique de paie et les lectures de bulletins sont conservés." };
}
