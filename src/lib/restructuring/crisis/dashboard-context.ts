import { exerciseReports } from "@/lib/fec/report";
import { fecCoverage } from "@/lib/fec/import";
import type { FecCheck } from "@/lib/fec/controls";
import { requireWorkspace } from "@/lib/workspace";
import { iaConfigured } from "@/lib/ia/client";
import { getDossier } from "./dossier-store";
import { factsFingerprint, noteFacts } from "./notes";
import { buildScenarioPlan } from "./cashplan";
import { loadCashContext } from "./cash-context";
import type { CrisisQuery } from "./context";
import { availableAssets, crisisRatio, dashboardAlerts, scenarioRows, topCreditors } from "./dashboard";

// Cap 13, lot L6 : tableau de bord de crise. Il relit la vue Trésorerie (même chargement, mêmes calculs) et calcule
// chaque scénario enregistré, pour que ses chiffres soient ceux de l'écran des scénarios, au centime.
export async function loadDashboardContext(slug: string, query: CrisisQuery) {
  // Le scénario demandé (export) reste lu ; l'écran du tableau de bord ne l'affiche pas.
  const cash = await loadCashContext(slug, query);
  const { workspace } = await requireWorkspace(slug);
  const plan = cash.plan;
  const scenarioPlans = plan.kind === "value" && !cash.settingsUnreadable
    ? cash.settings.scenarios.map((s) => buildScenarioPlan(plan, cash.settings, s, { generated: cash.generated.flows, overdue: cash.generated.overdue }))
    : null;
  const scenarios = plan.kind === "value" && scenarioPlans ? scenarioRows(plan, scenarioPlans) : null;
  const assets = availableAssets(cash.position, cash.settings.overdraftCents);
  const ratio = crisisRatio(assets, cash.claims);
  const creditors = cash.claims.kind === "value" ? topCreditors(cash.claims.claims) : null;

  let fecChecks: FecCheck[] | null = null;
  let fecReason: string | null = null;
  if (cash.ledger.kind === "pennylane") {
    // Lot L9 : contrôles de la lecture Pennylane (P01, P02) ; F01 à F09 portent sur un fichier FEC.
    fecChecks = cash.ledger.checks;
  } else if (cash.exercise) {
    const exercise = (await fecCoverage(workspace.id)).find((e) => !e.pending && e.filename === cash.exercise!.filename);
    const report = exercise ? (await exerciseReports(workspace.id, [exercise]))[0] : null;
    fecChecks = report?.checks ?? null;
    fecReason = report?.reason ?? null;
  } else fecReason = "Aucun FEC appliqué dans Données ni lecture Pennylane des comptes de bilan : aucun contrôle.";
  const alerts = dashboardAlerts({
    fecChecks, fecReason, bankAccounts: cash.bankAccounts, claims: cash.claims,
    uncategorized: cash.categorizationStats?.none ?? null, toReview: cash.categorizationStats?.review ?? null,
    plan: plan.kind === "value" ? { startBelowFloor: plan.startBelowFloor, overdraftSaisi: cash.settings.overdraftCents !== null } : null,
  });
  // Lot L7b : notes et pièces du dossier ; valeurs citables par les notes (agrégats seulement).
  const dossier = await getDossier(workspace.id);
  const facts = noteFacts({ asOf: cash.asOf, position: cash.position, plan, claims: cash.claims, assets, ratio, scenarioPlans, overdraftCents: cash.settings.overdraftCents, creditors });
  return {
    ...cash, scenarios, scenarioPlans, assets, ratio, creditors, alerts, fecChecks, fecReason,
    dossier: dossier.settings, dossierUnreadable: dossier.unreadable, facts, factsFingerprint: factsFingerprint(facts), iaReady: iaConfigured(),
  };
}
export type DashboardContext = Awaited<ReturnType<typeof loadDashboardContext>>;
