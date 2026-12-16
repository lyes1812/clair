import { isMonth } from "@/lib/connectors/months";
import { loadPayrollContext } from "@/lib/payroll/context";
import { buildExploration, explorationDefaultMonth, type ExplorationAxis } from "@/lib/rh/exploration";
import { buildExplorationAbsences } from "@/lib/rh/exploration-absences";
import { loadKpiContext } from "@/lib/rh/kpi-context";
import { buildPayfitPayrollItems } from "@/lib/rh/payroll-items";
import { loadDsnPayrollItems } from "@/lib/rh/payroll-items-store";
import { loadCollabContext } from "@/lib/rh/view";
import type { ExplorationViewFilters, ExplorationViewOptions } from "./ExplorationView";

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
export const MODES = ["tree", "rubrique", "pointage", "pivot"] as const;
export type Mode = (typeof MODES)[number];
const AXES: ExplorationAxis[] = ["team", "nature", "establishment", "state"];
const axis = (value: string, fallback: ExplorationAxis) => AXES.includes(value as ExplorationAxis) ? value as ExplorationAxis : fallback;

export async function loadExplorationData(slug: string, mode: Mode, sp: Search) {
  const payrollContext = mode === "rubrique" ? await loadPayrollContext(slug) : null;
  const pointageContext = mode === "pointage" ? await loadKpiContext(slug, {}) : null;
  const ctx = payrollContext?.kpi.collab ?? pointageContext?.collab ?? await loadCollabContext(slug);
  const data = ctx.data;
  const knownMonths = [...new Set([
    ...(data?.coverage.map(c => c.month) ?? []),
    ...(payrollContext?.input?.months ?? []),
  ])].filter(isMonth).sort();
  const requested = one(sp.mois);
  const readMonths = ctx.chosen === "payfit"
    ? mode === "rubrique"
      ? (payrollContext?.input?.months ?? payrollContext?.read?.months ?? []).filter(m => !payrollContext?.input?.openMonths.includes(m))
      : data?.build.inputs.source === "payfit" ? data.build.inputs.scopeMonths : []
    : null;
  // Un mois demandé hors couverture ne recycle jamais le dernier mois disponible.
  const month = sp.mois !== undefined ? requested : explorationDefaultMonth(mode, knownMonths, readMonths, data?.build.referenceDate) || "";
  const months = [...new Set([...knownMonths, ...(isMonth(month) ? [month] : [])])].sort();
  const filters: ExplorationViewFilters = {
    month, q: one(sp.q).trim().slice(0, 80),
    establishment: mode === "rubrique" ? "" : one(sp.etab).slice(0, 180),
    nature: mode === "rubrique" ? "" : one(sp.nature).slice(0, 180),
    team: mode === "rubrique" ? "" : one(sp.equipe).slice(0, 180),
    rowAxis: axis(one(sp.lignes), "team"), colAxis: axis(one(sp.colonnes), "nature"),
    measure: one(sp.mesure) === "contracts" ? "contracts" : "persons",
    rubric: one(sp.rubrique).slice(0, 180),
  };
  const options: ExplorationViewOptions = {
    months, establishments: ctx.establishments.map(e => ({ value: e.id, label: e.label })), natures: [], teams: [],
  };
  if (mode === "rubrique" && payrollContext) {
    const payroll = ctx.chosen === "dsn"
      ? await loadDsnPayrollItems(ctx, month)
      : buildPayfitPayrollItems({ month, input: payrollContext.input, rh: data,
          readAt: payrollContext.read?.startedAt.toISOString() ?? null,
          syncId: payrollContext.read?.syncId ?? null, unavailable: payrollContext.unavailable });
    return { ctx, mode, filters, options, payroll, notices: payroll.notices };
  }
  if (!data) return { ctx, mode, filters, options, notices: [] as string[] };
  const exploration = buildExploration(data, month, {
    natures: ctx.natures.codes, establishments: filters.establishment ? [filters.establishment] : undefined,
    q: filters.q, nature: filters.nature, team: filters.team,
  });
  options.natures = exploration.natures.map(c => ({ value: c.key, label: c.value === null ? `${c.label} · n.d.` : c.label }));
  options.teams = exploration.teams.map(c => ({ value: c.key, label: c.value === null ? `${c.label} · n.d.` : c.label }));
  filters.nature = exploration.natures.find(c => c.key === filters.nature || c.value === filters.nature)?.key ?? filters.nature;
  filters.team = exploration.teams.find(c => c.key === filters.team || c.value === filters.team)?.key ?? filters.team;
  const absences = mode === "pointage" ? buildExplorationAbsences(exploration, pointageContext?.input?.absences ?? null,
    data.build.inputs.source === "payfit" ? data.build.inputs.syncId : null,
    { knownContractKeys: data.contracts.map(c => c.contractKey), observedContractKeys: buildExploration(data, month, { natures: ctx.natures.codes }).rows.map(r => r.contractKey) }) : undefined;
  const notices = [...new Set([...exploration.notices, ...(absences?.notices ?? []), ...(absences?.reason ? [absences.reason] : [])])];
  return { ctx, mode, filters, options, exploration, absences, notices };
}
