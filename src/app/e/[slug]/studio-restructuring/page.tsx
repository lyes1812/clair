import { loadRestructuringContext } from "@/lib/restructuring/context";
import { loadCrisisContext } from "@/lib/restructuring/crisis/context";
import { RestructuringView } from "./RestructuringView";
import { loadCashContext } from "@/lib/restructuring/crisis/cash-context";
import { CrisisView } from "./CrisisView";
import { CashPlanView } from "./CashPlanView";
import { DashboardView } from "./DashboardView";
import { loadDashboardContext } from "@/lib/restructuring/crisis/dashboard-context";
import { GENERATED_SOURCES } from "@/lib/restructuring/crisis/cashplan";
import { addCashFlowAction, addCashMeasureAction, adjustGeneratedLineAction, createCashScenarioAction, deleteCashFlowAction, deleteCashMeasureAction, deleteCashScenarioAction, saveCashStartAction, saveClaimsAction, saveCrisisRanksAction, saveExitAction, toggleCashSourceAction } from "./actions";
import { addRestructuringHireAction } from "./hire-actions";
import { deleteNoteAction, draftNoteAction, saveNoteAction, savePiecesAction, saveProcedureAction } from "./dossier-actions";
import { NOTE_KINDS, PROCEDURES } from "@/lib/restructuring/crisis/notes";
import { canonicalJson, sha256 } from "@/lib/crypto";

export const dynamic = "force-dynamic";
export default async function RestructuringPage({ params, searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const query = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  // Cap 13 lit le FEC, pas les scénarios RH : son contexte est chargé seul.
  if (query.vue === "crisis") {
    const crisis = await loadCrisisContext(slug, query);
    return <CrisisView {...crisis} saveRanks={crisis.canEdit ? saveCrisisRanksAction.bind(null, slug) : undefined} saveClaims={crisis.canEdit && !crisis.claimsUnreadable ? saveClaimsAction.bind(null, slug) : undefined} />;
  }
  if (query.vue === "dashboard") {
    const ctx = await loadDashboardContext(slug, query);
    const q = Object.fromEntries(Object.entries(query).filter((e): e is [string, string] => typeof e[1] === "string"));
    const editable = ctx.canEdit && !ctx.dossierUnreadable;
    const kinds = NOTE_KINDS.map((k) => k.id);
    const dossierActions = editable ? {
      procedure: saveProcedureAction.bind(null, slug),
      draft: Object.fromEntries(kinds.map((k) => [k, draftNoteAction.bind(null, slug, k, q)])),
      save: Object.fromEntries(kinds.map((k) => [k, saveNoteAction.bind(null, slug, k, q)])),
      remove: Object.fromEntries(kinds.map((k) => [k, deleteNoteAction.bind(null, slug, k)])),
      pieces: Object.fromEntries(PROCEDURES.map((x) => [x.id, savePiecesAction.bind(null, slug, x.id)])),
    } : undefined;
    return <DashboardView {...ctx} dossierActions={dossierActions} />;
  }
  if (query.vue === "cash") {
    const cash = await loadCashContext(slug, query);
    const editable = cash.canEdit && !cash.settingsUnreadable;
    const selected = cash.scenarioPlan?.kind === "value" ? cash.scenarioPlan.scenario : null;
    const scenarioActions = {
      create: createCashScenarioAction.bind(null, slug),
      remove: Object.fromEntries(cash.settings.scenarios.map((scenario) => [scenario.id, deleteCashScenarioAction.bind(null, slug, scenario.id)])),
      addMeasure: selected ? addCashMeasureAction.bind(null, slug, selected.id) : undefined,
      removeMeasure: selected ? Object.fromEntries(selected.measures.map((measure) => [measure.id, deleteCashMeasureAction.bind(null, slug, selected.id, measure.id)])) : {},
    };
    return <CashPlanView {...cash} addFlow={editable ? addCashFlowAction.bind(null, slug) : undefined} saveStart={editable ? saveCashStartAction.bind(null, slug) : undefined}
      deleteFlow={editable ? Object.fromEntries(cash.settings.flows.map((flow) => [flow.id, deleteCashFlowAction.bind(null, slug, flow.id)])) : undefined}
      scenarioActions={editable ? scenarioActions : undefined}
      sourceActions={editable ? {
        toggle: Object.fromEntries(GENERATED_SOURCES.map((g) => [g.id, toggleCashSourceAction.bind(null, slug, g.id, !cash.settings.generated.sources[g.id])])),
        adjust: Object.fromEntries(cash.generated.flows.map((line) => [line.id, adjustGeneratedLineAction.bind(null, slug, line.id)])),
      } : undefined} />;
  }
  const context = await loadRestructuringContext(slug, query);
  const versions = Object.fromEntries(context.proposal?.hypotheses.filter((h) => h.kind === "depart").map((h) => [h.id, sha256(canonicalJson(h))]) ?? []);
  const saveExit = context.canEdit && context.proposal?.status === "brouillon" ? saveExitAction.bind(null, slug, context.proposal.id, versions) : undefined;
  const addHire = context.canEdit && context.proposal?.status === "brouillon" ? addRestructuringHireAction.bind(null, slug, context.proposal.id) : undefined;
  return <RestructuringView {...context} saveExit={saveExit} addHire={addHire} />;
}
