import { loadCompanyDocument } from "@/lib/reporting/company-document-store";
import { COMPLEMENT_KEY, complementGroupVisibility, complementScope, emptyComplements, parseComplements, selectedComplements, type ComplementDocument, type ComplementScope } from "@/lib/croisee/complements";
import { complementSheets, globalRaiseEffects, projectionRows, safeSum, visibleComplementTable, type ComplementTable } from "@/lib/croisee/complements-model";
import { settingValue } from "@/lib/croisee/settings-format";
import { memoByContext } from "@/lib/croisee/memo";
import { publicReason } from "@/lib/croisee/public";
import { monthBounds } from "@/lib/connectors/months";
import { withService } from "@/lib/payroll/engine";
import { listActualEvents } from "@/lib/payroll/non-recurring-store";
import { getRcPayslipScan } from "@/lib/payroll/rc-payslips-store";
import { buildRcPayslipPeriod } from "@/lib/payroll/rc-payslips";
import { buildActualNonRecurring } from "@/lib/payroll/non-recurring";
import { resolveLiveNonRecurring } from "@/lib/payroll/live-non-recurring";
import { rcCostsCoveredByPayroll } from "@/lib/payroll/rc-cost-coverage";
import { getDemography } from "@/lib/rh/demography-store";
import { loadPyramidBirthDates } from "@/lib/rh/pyramid-birth-dates";
import { completedYears, pyramidOf } from "@/lib/rh/pyramid";
import { headcountAt } from "@/lib/rh/headcount";
import { hireKey, project } from "@/lib/budget/engine";
import type { Hypothesis } from "@/lib/budget/types";
import type { ExportCell } from "@/lib/export/xlsx";
import type { CroiseeContext } from "./context";
import { loadCroiseePayfitTables } from "./CroiseePayfit-data";
import { loadCroiseePayslipTables } from "./CroiseePayslip-data";

const nd = (reason: string): ExportCell => ({ nd: reason });
const column = (label: string, kind: ComplementTable["columns"][number]["kind"] = "text") => ({ label, kind });
const blocked = (id: string, title: string, reason: string, source: string, definition: string): ComplementTable => ({ id, title, columns: [column("Observation")], rows: [], reason, source, definition });
export const croiseeComplementPeriod = (ctx: CroiseeContext): ComplementScope | null => ctx.period?.months.length ? { from: ctx.period.months[0], to: ctx.period.months.at(-1)!, service: complementScope(ctx.service.value) } : null;

async function realNonRecurring(ctx: CroiseeContext): Promise<ComplementTable> {
  const definition = "Coûts déjà inclus dans la paie réelle, à ne pas ajouter. Les RC exigent un coût chargé confirmé ; une indemnité nominale ne le remplace pas. Les tuilages calendaires sont des estimations, non un coût juridique. Aucun élément identifié ne signifie pas absence de coût.";
  const title = "Indemnités de départ, RC et tuilages identifiés";
  if (!ctx.period) return blocked("non-recurrents", title, "Période non disponible.", "Paie réelle et bulletins PayFit déjà lus", definition);
  const [pay, events, scan] = await Promise.all([ctx.load.payroll(), listActualEvents(ctx.workspace.id), getRcPayslipScan(ctx.workspace.id)]);
  const months = ctx.period.months;
  const filtered = ctx.service.value !== undefined;
  const input = pay.input && filtered ? withService(pay.input, ctx.service.value!) : pay.input;
  const syncId = pay.read?.syncId ?? null;
  const rcPeriod = buildRcPayslipPeriod(scan, months, syncId, events, filtered);
  const live = resolveLiveNonRecurring({ declared: buildActualNonRecurring(input, events, months, syncId), rcPeriod, months, syncId, serviceFiltered: filtered, sourceIncluded: rcCostsCoveredByPayroll(input, rcPeriod) });
  const names = { licenciement: "Licenciement", "rupture-conventionnelle": "Rupture conventionnelle", tuilage: "Tuilage", autre: "Autre élément identifié" };
  const rows: ExportCell[][] = [];
  for (const month of months) for (const kind of Object.keys(names) as (keyof typeof names)[]) {
    const selected = live.entries.filter(e => e.month === month && e.kind === kind);
    if (!selected.length) continue;
    const amount = selected.every(e => e.amount !== null) ? safeSum(selected.map(e => e.amount!)) : null;
    rows.push([month, names[kind], amount ?? nd(publicReason(selected.find(e => e.amount === null)?.reason ?? "Montant chargé non confirmé.")), selected.some(e => e.estimated) ? "Estimation calendaire" : "Identifié dans la source"]);
  }
  return { id: "non-recurrents", title, columns: [column("Mois"), column("Nature"), column("Coût chargé", "eur"), column("Qualification")], rows, source: `Journal réel, identifications et lecture des bulletins déjà enregistrés${pay.read ? ` ; lecture ${pay.read.startedAt.toISOString().slice(0, 10)}` : ""}`, sourceDate: pay.read?.startedAt.toISOString().slice(0, 10), definition, sensitive: true, reason: filtered ? "Les événements réels ne sont pas ventilés par service. Retire ce filtre pour consulter les coûts identifiés." : rows.length ? undefined : live.reasons.length ? "Aucun montant chargé identifié pour ce périmètre ; consulter les éléments réels et leur couverture." : "Aucun élément identifié sur la période ; cela ne démontre pas l’absence de coût." };
}

async function demographicTables(ctx: CroiseeContext): Promise<ComplementTable[]> {
  const source = "Référentiel RH, dates PayFit et compléments documentés de Pyramide, société affichée";
  if (!ctx.period || ctx.service.value !== undefined) return [blocked("pyramide", "Âges et durée des contrats", ctx.service.value !== undefined ? "La Pyramide ne dispose pas d’une ventilation fiable par service. Retire le filtre pour consulter cette répartition." : "Période non disponible.", source, "Aucun âge inféré. La durée du contrat ne vaut pas ancienneté légale.")];
  const kpi = await ctx.load.kpi(); const data = kpi.collab.data; const chosen = kpi.collab.chosen;
  const month = ctx.period.months.at(-1)!; const date = monthBounds(month).end;
  if (!data || !chosen || (kpi.input?.openMonths ?? []).includes(month)) return [blocked("pyramide", "Âges et durée des contrats", "Référentiel ou mois clos non disponible.", source, "Population comptée selon les paramètres RH de la société.")];
  let births = new Map<string, string>(); let birthReason: string | null = null;
  try { const settings = await getDemography(ctx.workspace.id); births = (await loadPyramidBirthDates({ workspaceId: ctx.workspace.id, source: chosen, inputs: data.build.inputs, persons: data.persons, settings })).dates; }
  catch { birthReason = "Dates complémentaires de naissance illisibles : aucune substitution par une valeur vide."; }
  const threshold = settingValue(ctx.settings.confidentialite);
  const opts = { natures: kpi.collab.natures.codes };
  const hc = headcountAt(data, date, opts);
  const present = new Set(hc.kind !== "nd" ? hc.contractKeys : []);
  const contracts = data.contracts.filter(c => present.has(c.contractKey));
  const personKeys = [...new Set(contracts.flatMap(c => c.personKey ? [c.personKey] : []))];
  return (["age", "tenure"] as const).map(mode => {
    const p = pyramidOf(data, date, opts, mode, births);
    const title = mode === "age" ? "Âges : moyenne et tranches" : "Durée des contrats : moyenne et tranches";
    const definition = `${mode === "age" ? "Personnes distinctes présentes, dates de naissance complémentaires rattachées à la source ; âge en années révolues." : "Contrats présents, durée depuis leur date de début en années révolues ; aucune continuité ni reprise d’ancienneté légale supposée."} Date de référence : ${date}. Une donnée manquante ou une population en borne basse empêche le calcul de la moyenne.`;
    if (mode === "age" && birthReason) return blocked(`pyramide-${mode}`, title, birthReason, source, definition);
    const values = mode === "age" ? personKeys.map(key => completedYears(births.get(key) ?? "", date)) : contracts.map(c => completedYears(c.startDate ?? "", date));
    const mean = p.kind === "value" && values.length && values.every(v => v !== null) ? { exact: values.reduce((a, b) => a + b!, 0) / values.length } : nd(p.reason ?? "Population vide ou incomplète.");
    const countCell = (count: number | null): ExportCell => count === null ? nd("Dates non disponibles.") : !ctx.canEdit && (threshold === null || (count > 0 && count < threshold)) ? nd(threshold === null ? "Seuil de confidentialité non défini." : "Tranche sous le seuil de confidentialité.") : count;
    // Masquer tout le tableau si une seule tranche permettrait de retrouver
    // un petit groupe par soustraction depuis le total et les autres tranches.
    const smallBand = p.bands.some(b => b.count !== null && b.count > 0 && threshold !== null && b.count < threshold);
    return { id: `pyramide-${mode}`, title, columns: [column("Repère"), column("Valeur", "nombre")], rows: [["Moyenne (années révolues)", mean], ...p.bands.map(b => [b.label, countCell(b.count)]), ["Population classée", countCell(p.classified)], ["Dates manquantes", countCell(p.missing)]], rowKinds: ["etp"], source: `${source} ; référence ${date}`, sourceDate: date, status: p.kind === "value" ? "Calculé" : "Partiel", definition, reason: p.reason ?? undefined, sensitive: true, population: mode === "tenure" || smallBand ? null : p.population };
  });
}

async function scenarioTables(ctx: CroiseeContext): Promise<ComplementTable[]> {
  const chapter = ctx.chapter.id;
  const titles = chapter === "effectifs" ? ["Projection du dernier trimestre", "ETP du scénario de référence"] : chapter === "budget" ? ["Plan de départ, congés et retours", "Simulation des remplacements", "Coût d’intégration des recrutements"] : ["Tuilages projetés", "Masse, niveau et report", "Changements de structure du scénario"];
  const s = await ctx.load.scenario();
  if (s.kind !== "value" || !ctx.period) return titles.map((title, i) => blocked(`scenario-${i}`, title, "Sélectionne un scénario lisible couvrant la période.", "Scénario retenu dans les filtres", "Aucun scénario de repli ni projection extrapolée."));
  const { full, proj } = s; const { base, hypotheses, scenario } = full;
  const source = `Scénario retenu ; base figée de ${base.refMonth}, lecture ${base.readAt.slice(0, 10)} ; conventions du scénario`;
  const months = ctx.period.months; const service = ctx.service.value;
  if (service !== undefined && chapter !== "effectifs") return titles.map((title, i) => blocked(`scenario-${i}`, title, "Plans et binômes disponibles sur tous les services uniquement : les changements datés empêchent de les affecter au service de la base figée.", source, "Aucun rattachement au service initial à la place du service à la date d’effet. Retire le filtre pour consulter les hypothèses du scénario."));
  const related = (h: Hypothesis): boolean => {
    if (service === undefined) return true;
    if (h.kind === "embauche" || h.kind === "ponctuel") return h.service === service;
    if ("contractKey" in h) return base.contracts.find(c => c.contractKey === h.contractKey)?.service === service;
    return false;
  };
  const selected = hypotheses.filter(related);
  const projection = (id: string, title: string, selectedMonths: string[]): ComplementTable => ({ id, title, columns: [column("Mois"), column("Coût chargé", "eur"), column("ETP fin de mois", "etp"), column("Contrats comptés", "nombre")], rows: projectionRows(proj, selectedMonths, service), source, sourceDate: base.readAt.slice(0, 10), status: "Projeté", definition: "Projection du moteur budgétaire existant. ETP fin de mois du scénario, distincts des ETP budgétés et des ETP moyens. Aucun mois absent n’est extrapolé.", sensitive: true });
  if (chapter === "effectifs") return [projection("projection-q4", "Projection du dernier trimestre", [10, 11, 12].map(m => `${ctx.period!.year}-${m}`)), projection("etp-scenario", "ETP du scénario de référence", months)];
  const departures = selected.filter((h): h is Extract<Hypothesis, { kind: "depart" }> => h.kind === "depart");
  const hires = selected.filter((h): h is Extract<Hypothesis, { kind: "embauche" }> => h.kind === "embauche");
  const absences = selected.filter((h): h is Extract<Hypothesis, { kind: "absence" }> => h.kind === "absence");
  const linkedHires = hires.filter(h => h.replaces && hypotheses.some(d => d.kind === "depart" && d.id === h.replaces));
  const contributions = proj.kind === "value" ? proj.months.filter(p => p.kind === "value").flatMap(p => p.contributions.filter(c => service === undefined || c.service === service).map(c => ({ month: p.month, ...c }))) : [];
  const results: ComplementTable[] = [];
  if (chapter === "budget") {
    const planRows: ExportCell[][] = [];
    for (const month of months) {
      const deps = departures.filter(d => d.lastPaidDate.slice(0, 7) === month);
      const abs = absences.filter(a => a.from.slice(0, 7) <= month && a.to.slice(0, 7) >= month);
      const starts = hires.filter(h => h.start.slice(0, 7) === month);
      // Un retour n'est pas affirmé à partir de la seule fin d'une hypothèse
      // d'absence : pas d'assimilation fin de maintien de salaire / reprise.
      planRows.push([month, deps.length, abs.length, starts.length, nd("Retour non documenté dans les hypothèses ; complément sourcé ci-dessous.")]);
    }
    results.push({ id: "budget-plan", title: "Plan de départ, congés et retours", columns: [column("Mois"), column("Départs explicités", "nombre"), column("Hypothèses d’absence actives", "nombre"), column("Embauches explicités", "nombre"), column("Retours")], rows: planRows, source, definition: "Comptage des hypothèses explicitement saisies, distinct des flux observés et des postes autorisés. Zéro signifie aucune hypothèse de cette nature dans le scénario retenu.", sensitive: true });
    const linkedIds = new Set(linkedHires.flatMap(h => [h.id, h.replaces!]));
    const counterfactual = linkedHires.length ? project(base, scenario.firstMonth, scenario.lastMonth, hypotheses.filter(h => !linkedIds.has(h.id)), scenario.conventions) : null;
    const noriaRows = months.map(month => {
      const a = proj.kind === "value" ? proj.months.find(p => p.month === month) : null;
      const b = counterfactual?.kind === "value" ? counterfactual.months.find(p => p.month === month) : null;
      // Le contre-scénario utilise exactement le moteur et ses conventions.
      // Service filtré : pas de différence à partir des totaux entreprise.
      const value = a?.kind === "value" && b?.kind === "value" && service === undefined ? safeSum([a.cost, -b.cost]) : null;
      return [month, value ?? nd(service !== undefined ? "Comparaison des binômes disponible sur tous les services uniquement." : !linkedHires.length ? "Aucune embauche liée à un départ dans le scénario." : "Projection de référence non disponible.")];
    });
    results.push({ id: "budget-noria", title: "Simulation des remplacements", columns: [column("Mois"), column("Écart de coût chargé", "eur")], rows: noriaRows, source, definition: "Coût du scénario moins coût du même scénario sans les binômes explicites embauche ↔ départ. Les fins contractuelles et toutes les autres hypothèses sont conservées. Un écart inclut le calendrier et les coûts de sortie : il ne représente pas uniquement un écart de salaire à quotité constante.", sensitive: true });
    const hireKeys = new Set(hires.map(h => hireKey(h.id)));
    const integrationRows = months.map(month => {
      const current = contributions.filter(c => c.month === month);
      const pay = current.filter(c => c.contractKey && hireKeys.has(c.contractKey) && !["ponctuel", "sortie"].includes(c.kind));
      const extra = current.filter(c => c.kind === "ponctuel" && c.contractKey && hireKeys.has(c.contractKey));
      const p = proj.kind === "value" ? proj.months.find(m => m.month === month) : null;
      return [month, p?.kind === "value" && hires.length ? safeSum(pay.map(c => c.cost)) ?? nd("Total hors précision entière.") : nd("Aucun recrutement ou mois non projeté."), extra.length ? safeSum(extra.map(c => c.cost)) ?? nd("Total hors précision entière.") : nd("Aucun coût d’intégration ponctuel explicitement rattaché à une embauche.")];
    });
    results.push({ id: "budget-integration", title: "Coût des recrutements et intégration", columns: [column("Mois"), column("Rémunération projetée des recrutements", "eur"), column("Coûts ponctuels explicitement rattachés", "eur")], rows: integrationRows, source, definition: "Contributions calculées par le moteur : embauches et hausses rattachées ; coûts ponctuels seulement si liés à l’embauche. Ce détail est déjà compris dans la projection et n’est pas à ajouter.", sensitive: true });
  }
  if (chapter === "effets") {
    const overlap = months.map(month => {
      const current = contributions.filter(c => c.month === month && c.kind === "embauche" && linkedHires.some(h => h.id === c.hypothesisId));
      const costs = current.flatMap(c => c.nonRecurringCents !== undefined ? [c.nonRecurringCents] : []);
      return [month, costs.length ? safeSum(costs) ?? nd("Total hors précision entière.") : nd("Aucun chevauchement explicitement calculé pour les binômes de ce mois.")];
    });
    results.push({ id: "effets-tuilages", title: "Tuilages projetés", columns: [column("Mois"), column("Coût chargé du chevauchement", "eur")], rows: overlap, source, definition: "Coût de l’entrant pendant les jours où le salarié remplacé reste payé. Binôme explicite, prorata et arrondis du moteur budgétaire ; déjà inclus dans la projection. Aucune hypothèse de passation créée automatiquement.", sensitive: true });
    const effects = globalRaiseEffects(hypotheses, ctx.period.year);
    results.push({ id: "effets-masse-niveau-report", title: "Masse, niveau et report : grille globale", columns: [column("Repère"), column("Variation", "pourcent")], ...effects, source, definition: "Lecture de la grille globale de l’année, salaire et effectif constants, décembre N−1 = indice 1. Taux successifs composés comme dans le moteur. Masse = moyenne des indices mensuels − 1 ; niveau = indice décembre − 1 ; report = 12 × indice décembre / somme des indices − 1. Sans grille uniforme, aucun taux de repli.", sensitive: false });
    const changes = selected.filter(h => h.kind === "changement" || h.kind === "categorie");
    results.push({ id: "effets-changements", title: "Changements documentés dans le scénario", columns: [column("Nature"), column("Nombre d’hypothèses", "nombre")], rows: changes.length ? [["Service, quotité ou poste (hypothèses datées)", changes.filter(h => h.kind === "changement").length], ["Catégorie de contrat (classification du scénario)", changes.filter(h => h.kind === "categorie").length]] : [], reason: changes.length ? undefined : "Aucun changement renseigné dans le scénario.", source, definition: "Recensement des hypothèses, sans l’assimiler à un effet CSP chiffré. Le montant d’effet de structure professionnelle doit être documenté séparément.", sensitive: true });
  }
  return results.map(t => ({ ...t, sourceDate: base.readAt.slice(0, 10), status: "Projeté" }));
}

export const loadCroiseeComplements = memoByContext(async (ctx: CroiseeContext) => {
  const scope = croiseeComplementPeriod(ctx); let document: ComplementDocument | null = null; let error: string | null = null;
  try { document = await loadCompanyDocument(ctx.workspace.id, COMPLEMENT_KEY, parseComplements, emptyComplements); }
  catch { error = "Compléments indisponibles ou illisibles. Les informations conservées n’ont pas été remplacées."; }
  const rawTables: ComplementTable[] = [];
  const chapter = ctx.chapter.id;
  const tasks: Promise<ComplementTable[]>[] = [];
  if (["fixe-variable", "effets", "synthese"].includes(chapter)) tasks.push(realNonRecurring(ctx).then(t => [t]));
  if (chapter === "effectifs") tasks.push(demographicTables(ctx));
  if (chapter === "effectifs") tasks.push(loadCroiseePayfitTables(ctx));
  if (["absences", "fixe-variable", "effectifs"].includes(chapter)) tasks.push(loadCroiseePayslipTables(ctx));
  if (["effectifs", "budget", "effets"].includes(chapter)) tasks.push(scenarioTables(ctx));
  const loaded = await Promise.allSettled(tasks);
  for (const r of loaded) if (r.status === "fulfilled") rawTables.push(...r.value); else rawTables.push(blocked(`lecture-${rawTables.length}`, "Lecture complémentaire", "Source indisponible : aucune valeur de substitution.", "Lectures de la société affichée", "La source doit être rétablie avant de présenter un résultat."));
  const threshold = settingValue(ctx.settings.confidentialite);
  // Le contrôle précède la sélection : un lecteur ne doit pas retrouver un petit
  // groupe en comparant plusieurs services ou une période cumulée à un mois.
  const visibility = complementGroupVisibility(document?.entries ?? [], ctx.canEdit, threshold);
  const entries = document && scope ? selectedComplements(document, chapter, scope) : [];
  const tables = rawTables.map(t => visibleComplementTable(t, ctx.canEdit, threshold));
  return { scope, document, entries, tables, error, threshold, visibility };
});

export async function loadCroiseeComplementSheets(ctx: CroiseeContext) {
  const model = await loadCroiseeComplements(ctx);
  const sheets = complementSheets(model.entries, model.tables, ctx.canEdit, model.threshold, model.visibility);
  if (model.error) sheets.push({ name: "Compléments indisponibles", columns: [column("Observation")].map(c => ({ header: c.label, key: "observation", kind: c.kind })), rows: [[nd(model.error)]] });
  return sheets;
}
