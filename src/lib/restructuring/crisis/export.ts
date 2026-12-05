import { formatDate } from "@/lib/dates";
import type { ColumnSpec, ExportCell, SheetSpec, WorkbookSpec } from "@/lib/export/xlsx";
import type { CashContext } from "./cash-context";
import { DIRECTIONS, FLOW_CATEGORIES, GENERATED_SOURCES, RECURRENCES, START_SOURCE_LABELS, WEEK_COUNT, type PlanValue, type ScenarioPlan } from "./cashplan";
import type { GeneratedPlan } from "./sources";
import type { AvailableAssets, CrisisRatio, ScenarioRow, TopCreditor } from "./dashboard";
import { DEBT_NATURES, RANKS, type Amount, type CrisisItem, type CrisisPosition } from "./model";
import { canonicalJson, sha256 } from "@/lib/crypto";
import type { FecCheck } from "@/lib/fec/controls";
import { categoryLabel, type CategorizedFlow } from "@/lib/bank/categories";
import { claimsSchedule, exigibilityLabel, HORIZON_WEEKS, weekStartOf, type ClaimsView } from "./claims";
import type { DashboardAlert } from "./dashboard";
import { NOTE_KINDS, PIECE_STATUS_LABEL, PROCEDURES, pieceRows, renderTagged, type DossierSettings, type Fact } from "./notes";

// Cap 13, lot 3 — classeur Excel du dossier de crise : ce que montrent les deux vues, au centime, sans recalcul.
// Une valeur absente sort « n.d. » avec sa raison, jamais zéro. Le détail par tiers porte des noms de créanciers :
// l'export est réservé aux éditeurs et administrateurs de l'espace (contrôlé par la route).

export type CrisisExportContext = Pick<CashContext, "workspaceName" | "exercise" | "asOf" | "position" | "plan" | "scenarioPlan" | "settings" | "fecStart" | "openItems" | "supplierNet"> & {
  generatedAt: string; generated?: GeneratedPlan;
  /** Lot L9 : source des écritures (FEC ou lecture Pennylane des comptes de bilan). */
  ledger?: CashContext["ledger"];
  /** Lot L6 : tableau de bord (mêmes objets que l'écran). */
  scenarios?: { rows: ScenarioRow[]; unavailable: string[] } | null;
  assets?: AvailableAssets; ratio?: CrisisRatio;
  creditors?: { top: TopCreditor[]; count: number; totalCents: number; topCents: number } | null;
  /** Lot L7 : passif par créance, flux bancaires catégorisés, contrôles et hypothèses. */
  claims?: ClaimsView;
  bankFlows?: CategorizedFlow[]; bankFlowsUnreadable?: boolean;
  bankAccounts?: { masked: string; warnings: string[] }[];
  fecChecks?: FecCheck[] | null; fecReason?: string | null;
  alerts?: DashboardAlert[];
  scenarioPlans?: ScenarioPlan[] | null;
  /** Lot L7b : notes et pièces du dossier, valeurs des balises. */
  dossier?: DossierSettings; facts?: Fact[]; factsFingerprint?: string;
};
type PositionValue = Extract<CrisisPosition, { kind: "value" }>;
type ScenarioValue = Extract<ScenarioPlan, { kind: "value" }>;

const cell = (amount: Amount): ExportCell => amount.cents === null ? { nd: amount.reason ?? "Valeur non disponible." } : amount.cents;
const text = (key: string, header: string, width: number): ColumnSpec => ({ key, header, kind: "text", width });
const eur = (key: string, header: string, width = 20): ColumnSpec => ({ key, header, kind: "eur", width });
const rankLabel = (id: string | null) => RANKS.find((rank) => rank.id === id)?.label ?? "Non choisi";
const weekHeader = (w: PlanValue["weeks"][number]) => `S${w.index} ${formatDate(w.from).slice(0, 5)}→${formatDate(w.to).slice(0, 5)}`;
const NOT_DUE = "Dettes comptabilisées, échues et non échues confondues : ce n’est pas le passif exigible. Le FEC ne porte aucune date d’échéance.";

function summary(ctx: CrisisExportContext): SheetSpec {
  const rows: ExportCell[][] = [];
  const position = ctx.position;
  if (position.kind === "value") {
    rows.push(
      ["Disponibilités", cell(position.cash.available), position.cash.available.reason ?? `Au ${formatDate(position.asOf)} · comptes 51 hors 519, 53, 54, soldes débiteurs`],
      ["Dettes comptabilisées", cell(position.totalDebt), position.totalDebt.reason ?? NOT_DUE],
      ["Disponibilités − dettes", cell(position.coverage), position.coverage.reason ?? "Indicateur de couverture, pas une prévision"],
      ["Valeurs mobilières de placement", cell(position.securities), position.securities.reason ?? "Comptes 50, hors disponibilités"],
    );
  } else rows.push(["Trésorerie et dettes à date", { nd: position.reason }, position.reason]);
  const plan = ctx.plan;
  if (plan.kind === "value") {
    const low = plan.weeks[plan.lowPoint.week - 1];
    rows.push(
      ["Solde de départ du plan", plan.start.cents, `${START_SOURCE_LABELS[plan.start.source]} · au ${formatDate(plan.start.date)}`],
      ["Découvert autorisé", ctx.settings.overdraftCents ?? { nd: "Non saisi : la rupture se mesure par rapport à zéro." }, ctx.settings.overdraftCents === null ? "Non saisi : la rupture se mesure par rapport à zéro." : "Saisi dans Clair"],
      ["Point bas du plan de base", plan.lowPoint.cents, `Fin de semaine ${plan.lowPoint.week} · ${formatDate(low.to)}`],
      ["Solde de fin de semaine au moment de la rupture", plan.rupture ? plan.rupture.cents : "", plan.rupture ? `Rupture en semaine ${plan.rupture.week}, du ${formatDate(plan.rupture.from)} au ${formatDate(plan.rupture.to)}` : `Aucune rupture sur ${WEEK_COUNT} semaines, avec les flux saisis`],
      [`Solde de fin de semaine ${WEEK_COUNT}`, plan.weeks[WEEK_COUNT - 1].closing, `Au ${formatDate(plan.horizonEnd)}`],
    );
  } else rows.push(["Plan de trésorerie à 13 semaines", { nd: plan.reason }, plan.reason]);
  if (ctx.scenarios) {
    for (const r of ctx.scenarios.rows.slice(1)) {
      rows.push(
        [`Scénario « ${r.name} » : point bas`, r.lowPoint.cents, `Fin de semaine ${r.lowPoint.week} · ${formatDate(r.lowPoint.to)}`],
        [`Scénario « ${r.name} » : solde à la rupture`, r.rupture ? r.rupture.cents : "", r.rupture ? `Rupture en semaine ${r.rupture.week}, du ${formatDate(r.rupture.from)} au ${formatDate(r.rupture.to)}` : `Aucune rupture sur ${WEEK_COUNT} semaines`],
        [`Scénario « ${r.name} » : reporté après la semaine ${WEEK_COUNT}`, r.beyondCents, r.inapplicable ? `${r.inapplicable} mesure(s) non appliquée(s)` : "Toujours dû, hors de l’horizon"],
      );
    }
  }
  if (ctx.assets) {
    const a = ctx.assets;
    rows.push(a.kind === "nd" ? ["Actif disponible", { nd: a.reason }, a.reason] : ["Actif disponible", a.totalCents, `Disponibilités ${(a.availableCents / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} € + autorisation de découvert non tirée ${a.undrawnCents === null ? "non comptée (découvert autorisé non saisi)" : `${(a.undrawnCents / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} €`}, au ${formatDate(a.asOf)}`]);
  }
  if (ctx.ratio) {
    const r = ctx.ratio;
    rows.push(r.kind === "nd" ? ["Actif disponible / passif exigible échu", { nd: r.reason }, r.reason] : ["Passif exigible échu", r.echuCents, "Créances échues à la date d’arrêté, hors charges à payer et factures payées depuis"]);
    if (r.kind === "value") rows.push(["Actif disponible / passif exigible échu", "", `${(r.hundredths / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · indicateur seulement : appréciation juridique réservée au professionnel`]);
  }
  const sp = ctx.scenarioPlan;
  if (sp?.kind === "value" && !ctx.scenarios) {
    rows.push(
      [`Scénario « ${sp.scenario.name} » : point bas`, sp.plan.lowPoint.cents, `Fin de semaine ${sp.plan.lowPoint.week}`],
      [`Scénario « ${sp.scenario.name} » : écart sur le point bas`, sp.lowPointDelta, "Scénario − plan de base"],
      [`Scénario « ${sp.scenario.name} » : solde à la rupture`, sp.plan.rupture ? sp.plan.rupture.cents : "", sp.plan.rupture ? `Rupture en semaine ${sp.plan.rupture.week}` : "Aucune rupture sur 13 semaines"],
      [`Scénario « ${sp.scenario.name} » : reporté après la semaine ${WEEK_COUNT}`, sp.beyondCents, "Toujours dû, hors de l’horizon"],
    );
  }
  return {
    name: "Synthèse", columns: [text("metric", "Indicateur", 58), eur("amount", "Montant EUR", 24), text("observations", "Observations", 90)], rows,
    note: `${NOT_DUE} Le plan à 13 semaines est une projection à partir d’hypothèses saisies ; il ne constate pas un état de cessation des paiements.`,
  };
}

function positionSheets(position: PositionValue): SheetSpec[] {
  const item = (nature: string, side: string, i: CrisisItem): ExportCell[] => [nature, i.accountId, i.accountName ?? { nd: "Libellé de compte absent du FEC." }, i.auxiliary ?? "", i.auxiliaryLabel ?? "", side, i.cents];
  const ranks = position.ranks;
  return [
    {
      name: "Dettes par nature",
      columns: [text("nature", "Nature", 44), text("accounts", "Comptes lus", 52), text("rank", "Rang choisi", 30), eur("debt", "Dette EUR"), eur("debit", "Soldes débiteurs non déduits EUR", 34)],
      rows: [
        ...position.natures.map((n) => [n.label, n.accounts, rankLabel(n.rank), cell(n.debt), cell(n.debitBalances)]),
        ["Total des dettes comptabilisées", "", "", cell(position.totalDebt), ""],
      ],
      note: `Soldes créditeurs au ${formatDate(position.asOf)}. Les soldes débiteurs des mêmes comptes (acomptes, avances, crédits de TVA) ne sont jamais déduits. ${NOT_DUE}`,
    },
    {
      name: "Dettes par tiers",
      columns: [text("nature", "Nature", 40), text("account", "Compte", 14), text("label", "Libellé du compte", 40), text("aux", "Compte auxiliaire", 20), text("auxLabel", "Tiers", 40), text("side", "Sens du solde", 16), eur("balance", "Solde EUR")],
      rows: position.natures.flatMap((n) => [...n.items.map((i) => item(n.label, "Créditeur", i)), ...n.debitItems.map((i) => item(n.label, "Débiteur", i))]),
      note: "Un solde par compte et par compte auxiliaire. Un solde débiteur n’est pas déduit de la dette de la nature. Le nom du tiers n’existe que pour les FEC déposés après la lecture du libellé auxiliaire.",
    },
    {
      name: "Disponibilités",
      columns: [text("account", "Compte", 14), text("label", "Libellé du compte", 44), eur("balance", "Solde débiteur EUR", 24)],
      rows: [...position.cash.items.map((i): ExportCell[] => [i.accountId, i.accountName ?? { nd: "Libellé de compte absent du FEC." }, i.cents]), ["Total des disponibilités", "", cell(position.cash.available)], ["Soldes bancaires nets, découverts compris", "", cell(position.cash.net)]],
      note: "Comptes de banque, d’établissements financiers et de caisse. Un compte créditeur est un découvert : il est classé en dette bancaire.",
    },
    {
      name: "Dettes par rang",
      columns: [text("rank", "Rang", 34), text("natures", "Natures classées", 70), eur("debt", "Dette EUR")],
      rows: ranks.kind === "value" ? ranks.totals.map((r) => [r.label, r.natures.join(", "), cell(r.total)]) : [["Répartition par rang", "", { nd: ranks.reason }]],
      note: "Rang choisi par l’espace pour chaque nature de dette. Clair ne qualifie aucune créance et ne suppose aucun rang ; ce classement par nature est à valider avec le conseil de l’entreprise.",
    },
  ];
}

function weeksSheet(name: string, plan: PlanValue, note: string): SheetSpec {
  const line = (label: string, values: number[], total: number | ""): ExportCell[] => [label, ...values, total];
  const sum = (pick: (w: PlanValue["weeks"][number]) => number) => plan.weeks.reduce((t, w) => t + pick(w), 0);
  return {
    name, columns: [text("line", "Ligne", 44), ...plan.weeks.map((w) => eur(`s${w.index}`, weekHeader(w), 18)), eur("total", "Total EUR")],
    rows: [
      ...plan.rows.filter((r) => r.direction === "in").map((r) => line(`Encaissements · ${r.label}`, r.weeks, r.total)),
      line("Total encaissements", plan.weeks.map((w) => w.inflow), sum((w) => w.inflow)),
      ...plan.rows.filter((r) => r.direction === "out").map((r) => line(`Décaissements · ${r.label}`, r.weeks, r.total)),
      line("Total décaissements", plan.weeks.map((w) => w.outflow), sum((w) => w.outflow)),
      line("Variation de la semaine", plan.weeks.map((w) => w.net), sum((w) => w.net)),
      line("Solde de fin de semaine", plan.weeks.map((w) => w.closing), ""),
    ],
    note,
  };
}

const traceSheet = (name: string, plan: PlanValue, note: string): SheetSpec => ({
  name, columns: [text("week", "Semaine", 12), { key: "date", header: "Date", kind: "date", width: 14 }, text("line", "Ligne ou mesure", 70), eur("amount", "Montant EUR (encaissement +, décaissement −)", 40)],
  rows: plan.weeks.flatMap((w) => w.contributions.map((c): ExportCell[] => [`S${w.index}`, c.date, c.label, c.cents])),
  note,
});

function planSheets(ctx: CrisisExportContext, plan: PlanValue): SheetSpec[] {
  const ignored = new Map(plan.ignored.map((line) => [line.flowId, line.reason]));
  const floor = plan.floor.source === "decouvert" ? "le découvert autorisé saisi" : "zéro (découvert autorisé non saisi)";
  return [
    weeksSheet("Plan 13 semaines", plan, `Semaines calendaires du lundi au dimanche ; départ au ${formatDate(plan.start.date)}. Seuls les flux datés après la date de départ comptent. Seuil de rupture : ${floor}. Le solde est lu en fin de semaine.`),
    traceSheet("Détail des flux du plan", plan, "Chaque montant du plan remonte à une ligne saisie dans Clair, ou à une ligne calculée (onglet « Lignes calculées »), et à sa date."),
    {
      name: "Flux saisis",
      columns: [text("label", "Libellé", 44), text("category", "Catégorie", 24), text("direction", "Sens", 16), text("recurrence", "Fréquence", 18), { key: "date", header: "Date ou première date", kind: "date", width: 22 }, { key: "until", header: "Jusqu’au", kind: "date", width: 14 }, eur("amount", "Montant EUR"), text("observations", "Observations", 70)],
      rows: [...ctx.settings.flows].sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label)).map((f): ExportCell[] => [
        f.label, FLOW_CATEGORIES.find((c) => c.id === f.category)!.label, DIRECTIONS.find((d) => d.id === f.direction)!.label, RECURRENCES.find((r) => r.id === f.recurrence)!.label,
        f.date, f.until ?? "", f.amountCents, ignored.has(f.id) ? `Hors du plan : ${ignored.get(f.id)}` : "Dans le plan",
      ]),
      note: "Montant toujours positif ; le sens fait le signe. Une ligne hors du plan n’est ni déplacée ni reportée automatiquement.",
    },
    ...generatedSheet(ctx, ignored),
  ];
}

/** Lignes calculées (L5) des sources ajoutées au plan, avec leur calcul et la correction éventuelle de l'utilisateur. */
function generatedSheet(ctx: CrisisExportContext, ignored: Map<string, string>): SheetSpec[] {
  const g = ctx.settings.generated;
  const on = GENERATED_SOURCES.filter((s) => g.sources[s.id]);
  if (!on.length || !ctx.generated) return [];
  const rows: ExportCell[][] = [];
  for (const source of on) {
    const note = ctx.generated.notes.find((n) => n.source === source.id);
    if (note?.kind === "nd") rows.push([source.label, "", "", "", "", "", "", { nd: note.reason ?? "Non calculable." }, "", "", ""]);
    for (const f of ctx.generated.flows.filter((line) => line.source === source.id).sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label))) {
      const adj = g.adjustments[f.id];
      const status = adj?.removed ? "Retirée par l’utilisateur" : ignored.has(f.id) ? `Hors du plan : ${ignored.get(f.id)}` : adj?.amountCents !== undefined ? "Dans le plan, montant corrigé" : "Dans le plan";
      rows.push([source.label, f.label, FLOW_CATEGORIES.find((c) => c.id === f.category)!.label, DIRECTIONS.find((d) => d.id === f.direction)!.label, RECURRENCES.find((r) => r.id === f.recurrence)!.label, f.date, f.until ?? "", f.amountCents, adj?.removed ? "" : adj?.amountCents ?? f.amountCents, status, f.basis]);
    }
  }
  return [{
    name: "Lignes calculées",
    columns: [text("source", "Source", 34), text("label", "Ligne", 44), text("category", "Catégorie", 20), text("direction", "Sens", 14), text("recurrence", "Fréquence", 16), { key: "date", header: "Date ou première date", kind: "date", width: 20 }, { key: "until", header: "Jusqu’au", kind: "date", width: 14 }, eur("computed", "Montant calculé EUR"), eur("kept", "Montant retenu EUR"), text("status", "Statut", 30), text("basis", "Calcul", 90)],
    rows,
    note: "Lignes recalculées à chaque lecture depuis le passif et les relevés bancaires catégorisés ; seules les corrections de l’utilisateur sont enregistrées.",
  }];
}

function scenarioSheets(sp: ScenarioValue): SheetSpec[] {
  const weeks = sp.plan.weeks;
  return [
    {
      name: "Scénario - comparaison", columns: [text("line", "Solde de fin de semaine", 30), ...weeks.map((w) => eur(`s${w.index}`, weekHeader(w), 18))],
      rows: [["Plan de base", ...sp.comparison.map((c) => c.base)], [`Scénario « ${sp.scenario.name} »`, ...sp.comparison.map((c) => c.scenario)], ["Écart (scénario − base)", ...sp.comparison.map((c) => c.delta)]],
      note: "Le plan de base n’est jamais modifié par un scénario.",
    },
    {
      name: "Scénario - mesures", columns: [text("measure", "Mesure", 60), text("effect", "Effet", 70), eur("beyond", `Reporté après la semaine ${WEEK_COUNT} EUR`, 34)],
      rows: sp.outcomes.map((o): ExportCell[] => [o.label, o.inapplicable ? `Non appliquée : ${o.inapplicable}` : "Appliquée", o.beyondCents]),
      note: `Un montant décalé après la semaine ${WEEK_COUNT} reste dû. Clair ne calcule ni majoration ni pénalité de retard, et ne dit pas si un délai sera accordé.`,
    },
    weeksSheet("Scénario - plan", sp.plan, `Plan de trésorerie du scénario « ${sp.scenario.name} ».`),
    traceSheet("Scénario - détail des flux", sp.plan, "Chaque montant du scénario remonte à sa mesure, et la mesure à la ligne du plan de base."),
  ];
}

function creditorsSheet(c: NonNullable<CrisisExportContext["creditors"]>): SheetSpec {
  return {
    name: "Premiers créanciers",
    columns: [text("rank", "#", 6), text("creditor", "Créancier", 44), text("nature", "Nature", 26), text("rankLabel", "Rang", 30), eur("echu", "Échu EUR"), eur("aechoir", "À échoir EUR"), eur("nd", "Sans échéance EUR"), eur("total", "Total dû EUR")],
    rows: [
      ...c.top.map((g, i): ExportCell[] => [String(i + 1), g.creditor, g.natureLabel, g.rank === null ? "Non saisi" : g.rank === "mixte" ? "Mixte" : rankLabel(g.rank), g.echuCents, g.aEchoirCents, g.ndCents, g.totalCents]),
      ["", `Dix premiers sur ${c.count} créanciers`, "", "", "", "", "", c.topCents],
      ["", "Passif exigible", "", "", "", "", "", c.totalCents],
    ],
    note: "Créances du passif exigible (hors charges à payer et factures payées depuis) regroupées par nature et par créancier, classées par montant dû décroissant.",
  };
}

const nombre = (key: string, header: string, width = 12): ColumnSpec => ({ key, header, kind: "nombre", width });
const date = (key: string, header: string, width = 14): ColumnSpec => ({ key, header, kind: "date", width });
const SOURCE_LABEL = { balance: "Balance âgée", fec: "FEC" } as const;
const ORIGIN_LABEL = { saisie: "Saisie", apprise: "Règle apprise", regle: "Référentiel", ia: "Proposition IA" } as const;
const CHECK_STATUS = { ok: "Conforme", fail: "Constat", nd: "n.d." } as const;
const LEVEL_LABEL = { fort: "Avertissement fort", avertissement: "Avertissement", information: "Information" } as const;

/** Passif exigible par rang et par échéance : échu, semaines 1 à 13 (même calendrier que le plan), au-delà, sans échéance. */
function scheduleSheet(claims: ClaimsView): SheetSpec {
  const columns = [text("rank", "Rang", 30), nombre("count", "Créances"), eur("echu", "Échu EUR", 18)];
  if (claims.kind === "nd") return { name: "Passif par rang et échéance", columns, rows: [["Passif par créance", "", { nd: claims.reason }]], note: claims.reason };
  const weeks = Array.from({ length: HORIZON_WEEKS }, (_, i) => eur(`s${i + 1}`, `S${i + 1} ${formatDate(weekStartOf(claims.asOf, i + 1)).slice(0, 5)}`, 16));
  const { rows, total } = claimsSchedule(claims.claims);
  const line = (r: typeof total): ExportCell[] => [r.label, r.count, r.echuCents, ...r.weeks, r.auDelaCents, r.ndCents, r.totalCents];
  return {
    name: "Passif par rang et échéance",
    columns: [...columns, ...weeks, eur("audela", "Au-delà EUR", 18), eur("nd", "Sans échéance EUR", 20), eur("total", "Total EUR", 20)],
    rows: [...rows.map(line), line(total)],
    note: `Créances du passif exigible au ${formatDate(claims.asOf)}, hors charges à payer et factures payées depuis. Semaine 1 = semaine calendaire (lundi → dimanche) qui contient la date d’arrêté ; la colonne porte son lundi. Une créance sans rang n’est jamais classée d’office.`,
  };
}

/** Une ligne par créance, avec sa source, son échéance, son rang et leur origine. */
function claimsSheet(claims: ClaimsView): SheetSpec {
  const columns = [text("creditor", "Créancier", 36), text("nature", "Nature", 26), text("source", "Source", 14), text("account", "Compte", 12), text("aux", "Auxiliaire", 14), text("invoice", "Facture", 18), date("invoiceDate", "Date de facture"), date("due", "Échéance"), text("dueOrigin", "Échéance lue ou saisie", 20), text("exig", "Exigibilité", 28), text("rank", "Rang", 28), text("rankOrigin", "Rang choisi pour", 18), eur("amount", "Montant EUR", 18), text("match", "Rapprochement FEC", 34), text("paid", "Paiement après l’arrêté", 40)];
  if (claims.kind === "nd") return { name: "Créances", columns, rows: [["Passif par créance", "", "", "", "", "", "", "", "", "", "", "", { nd: claims.reason }, "", ""]], note: claims.reason };
  const exig = (c: (typeof claims.claims)[number]): ExportCell => c.exigibility.kind === "nd" ? { nd: c.exigibility.reason } : c.exigibility.kind === "non_exigible" ? `Non exigible : ${c.exigibility.reason}` : exigibilityLabel(c.exigibility, claims.asOf);
  return {
    name: "Créances", columns,
    rows: claims.claims.map((c): ExportCell[] => [
      c.creditor, c.natureLabel, SOURCE_LABEL[c.source], c.accountId ?? "", c.auxiliary ?? "", c.invoice ?? "", c.invoiceDate ?? "", c.dueDate ?? "",
      c.dueOrigin === "lue" ? "Lue" : c.dueOrigin === "saisie" ? "Saisie dans Clair" : "", exig(c),
      c.rank ? rankLabel(c.rank) : "Non choisi", c.rankOrigin === "nature" ? "La nature" : c.rankOrigin === "creance" ? "Cette créance" : "",
      c.amountCents, c.fecMatch ? `Règle ${c.fecMatch.rule} · ${formatDate(c.fecMatch.date)}${c.fecMatch.pieceRef ? ` · pièce ${c.fecMatch.pieceRef}` : ""}` : c.source === "balance" ? "Aucune écriture rapprochée" : "",
      c.paid ? `Payée le ${formatDate(c.paid.date)} (règle ${c.paid.rule}) · ${c.paid.label}` : "",
    ]),
    note: `Passif au ${formatDate(claims.asOf)} : une créance par facture de la balance âgée, puis une par solde créditeur du FEC hors fournisseurs couverts par la balance. Une échéance absente est n.d., jamais supposée.`,
  };
}

/** Flux des relevés bancaires appliqués avec leur catégorie, son origine et le motif. */
function bankFlowsSheet(flows: CategorizedFlow[], unreadable: boolean): SheetSpec {
  return {
    name: "Flux bancaires catégorisés",
    columns: [date("date", "Date"), text("label", "Libellé", 50), text("counterparty", "Contrepartie", 28), text("tier", "Tiers retenu", 26), eur("amount", "Montant EUR (encaissement +, décaissement −)", 30), text("category", "Catégorie", 28), text("origin", "Origine", 18), text("reason", "Règle ou motif", 40), text("confidence", "Confiance", 12), text("review", "À revoir", 40)],
    rows: [...flows].sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key)).map((f): ExportCell[] => [
      f.date, f.label, f.counterparty ?? "", f.tier ?? "", f.amountCents, categoryLabel(f.category) ?? "Non catégorisé", f.source ? ORIGIN_LABEL[f.source] : "",
      f.reason ?? "", f.confidence === null ? "" : `${Math.round(f.confidence * 100)} %`, f.review ? `Oui${f.reviewReason ? ` : ${f.reviewReason}` : ""}` : "",
    ]),
    note: `${unreadable ? "Catégories enregistrées illisibles : les flux sont listés sans elles. " : ""}Mouvements des relevés appliqués dans Données, dédoublonnés. Un flux non catégorisé n’entre dans aucune ligne calculée.`,
  };
}

/** Contrôles : alertes du tableau de bord, FEC F01 à F09, balance âgée ↔ FEC, continuité des relevés bancaires. */
function controlsSheet(ctx: CrisisExportContext): SheetSpec {
  const rows: ExportCell[][] = [];
  for (const a of ctx.alerts ?? []) rows.push(["Alerte du tableau de bord", a.source, LEVEL_LABEL[a.level], a.text]);
  if (ctx.fecChecks) for (const c of ctx.fecChecks) rows.push([`${c.code} · ${c.label}`, c.code.startsWith("P") ? "Pennylane" : "FEC", CHECK_STATUS[c.status], c.detail]);
  else rows.push(["Contrôles F01 à F09", "FEC", "n.d.", ctx.fecReason ?? "Aucun rapport de contrôle."]);
  const claims = ctx.claims;
  if (claims?.kind === "value") {
    const c = claims.control;
    rows.push(c.kind === "nd" ? ["Balance âgée ↔ FEC 401", "Balance âgée", "n.d.", c.reason]
      : ["Balance âgée ↔ FEC 401", "Balance âgée", c.gapCents === 0 ? "Conforme" : c.strong ? "Constat (écart significatif)" : "Constat", `Balance âgée ${formatEur(c.agedCents)} ; FEC ${formatEur(c.fecCents)} ; écart ${formatEur(c.gapCents)} ; ${c.lines.length} fournisseur(s) en écart.`]);
  } else if (claims) rows.push(["Balance âgée ↔ FEC 401", "Balance âgée", "n.d.", claims.reason]);
  if (ctx.bankAccounts) {
    if (!ctx.bankAccounts.length) rows.push(["Continuité des relevés", "Relevés bancaires", "n.d.", "Aucun relevé bancaire appliqué."]);
    for (const a of ctx.bankAccounts) rows.push(a.warnings.length ? [`Continuité des relevés · ${a.masked}`, "Relevés bancaires", "Constat", a.warnings.join(" ")] : [`Continuité des relevés · ${a.masked}`, "Relevés bancaires", "Conforme", "Soldes continus, aucun trou de plus de 5 jours ouvrés, historique suffisant."]);
  }
  return {
    name: "Contrôles", columns: [text("check", "Contrôle", 60), text("source", "Source", 20), text("status", "Statut", 26), text("detail", "Détail", 110)], rows,
    note: "Constats des contrôles automatiques de Clair. Un contrôle n.d. n’a pas pu être fait, avec sa raison.",
  };
}

/** Hypothèses saisies dans Clair qui font les chiffres du dossier. */
function hypothesesSheet(ctx: CrisisExportContext): SheetSpec {
  const s = ctx.settings;
  const plan = ctx.plan.kind === "value" ? ctx.plan : null;
  const rows: ExportCell[][] = [
    ["Solde de départ", plan ? START_SOURCE_LABELS[plan.start.source] : "n.d.", plan ? plan.start.cents : { nd: ctx.plan.kind === "nd" ? ctx.plan.reason : "n.d." }, plan ? `Au ${formatDate(plan.start.date)}` : ""],
    ["Découvert autorisé", s.overdraftCents === null ? "Non saisi" : "Saisi", s.overdraftCents ?? "", s.overdraftCents === null ? "La rupture se mesure par rapport à zéro ; aucune autorisation non tirée n’est comptée dans l’actif disponible." : "Seuil de rupture du plan"],
    ...GENERATED_SOURCES.map((g): ExportCell[] => ["Lignes calculées · " + g.label, s.generated.sources[g.id] ? "Ajoutées au plan" : "Non ajoutées", "", ""]),
    ["Lignes de flux saisies", `${s.flows.length} ligne(s)`, "", "Onglet « Flux saisis »"],
  ];
  if (ctx.position.kind === "value") for (const n of ctx.position.natures) rows.push([`Rang de la nature · ${n.label}`, rankLabel(n.rank), "", n.rank ? "Choisi dans Clair" : "Aucun rang supposé"]);
  if (ctx.claims?.kind === "value") {
    const cl = ctx.claims.claims;
    rows.push(["Échéances saisies créance par créance", `${cl.filter((c) => c.dueOrigin === "saisie").length} créance(s)`, "", "Onglet « Créances », colonne « Échéance lue ou saisie »"]);
    rows.push(["Rangs choisis créance par créance", `${cl.filter((c) => c.rankOrigin === "creance").length} créance(s)`, "", "Onglet « Créances », colonne « Rang choisi pour »"]);
  }
  for (const sp of ctx.scenarioPlans ?? []) {
    if (sp.kind === "nd") { rows.push(["Scénario", "n.d.", "", sp.reason]); continue; }
    if (!sp.outcomes.length) rows.push([`Scénario « ${sp.scenario.name} »`, "Aucune mesure", "", ""]);
    for (const o of sp.outcomes) rows.push([`Scénario « ${sp.scenario.name} »`, o.label, o.beyondCents || "", o.inapplicable ? `Non appliquée : ${o.inapplicable}` : "Appliquée"]);
  }
  return {
    name: "Hypothèses", columns: [text("hyp", "Hypothèse", 56), text("value", "Valeur", 70), eur("amount", "Montant EUR", 20), text("obs", "Observations", 70)], rows,
    note: `Hypothèses enregistrées dans Clair (révision ${s.revision}). Le montant d’une mesure de scénario est ce qu’elle reporte après la semaine ${WEEK_COUNT}.`,
  };
}
const formatEur = (cents: number) => `${(cents / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

/** Notes du dossier : texte affiché, balises remplacées par les valeurs du dossier. */
export function notesSheet(ctx: CrisisExportContext): SheetSpec | null {
  const d = ctx.dossier;
  const facts = ctx.facts ?? [];
  if (!d) return null;
  const kinds = NOTE_KINDS.filter((k) => d.notes[k.id] && (k.id === "synthese" || k.id === d.procedure));
  if (!kinds.length) return null;
  const rows: ExportCell[][] = [];
  for (const k of kinds) {
    const n = d.notes[k.id]!;
    const status = `${n.editedAt ? `Rédigée par ${n.model}, modifiée à la main le ${formatDate(n.editedAt.slice(0, 10))}` : `Rédigée par ${n.model} le ${formatDate(n.generatedAt.slice(0, 10))}`}${ctx.factsFingerprint && n.factsFingerprint !== ctx.factsFingerprint ? " ; les chiffres ont changé depuis la rédaction" : ""}`;
    n.sections.forEach((sec, i) => rows.push([k.label, renderTagged(sec.title, facts), renderTagged(sec.text, facts), i === 0 ? status : ""]));
  }
  return {
    name: "Notes", columns: [text("note", "Note", 36), text("section", "Intertitre", 40), text("text", "Texte", 120), text("status", "Rédaction", 50)], rows,
    note: "Texte rédigé par l’IA à partir d’agrégats seulement, puis relu. Chaque chiffre est inséré par Clair depuis le dossier, jamais tapé par le modèle.",
  };
}

/** Pièces à joindre à la demande pour la procédure visée. */
export function piecesSheet(ctx: CrisisExportContext): SheetSpec | null {
  const d = ctx.dossier;
  if (!d?.procedure) return null;
  const proc = PROCEDURES.find((p) => p.id === d.procedure)!;
  const rows = pieceRows(proc.id, d.pieces[proc.id] ?? {}, {
    plan: ctx.plan.kind === "value", claims: ctx.claims?.kind === "value",
    planReason: ctx.plan.kind === "nd" ? ctx.plan.reason : null, claimsReason: ctx.claims?.kind === "nd" ? ctx.claims.reason : ctx.claims ? null : "passif par créance non lu",
  });
  return {
    name: "Pièces à joindre",
    columns: [text("ref", `${proc.article}`, 10), text("piece", "Pièce", 80), text("status", "État", 20), text("detail", "Détail", 80)],
    rows: rows.map((r): ExportCell[] => [r.ref, r.label, r.status === "produite" ? "Produite par Clair" : r.status === "nd" ? { nd: r.detail } : PIECE_STATUS_LABEL[r.status], r.status === "nd" ? "" : r.detail]),
    note: `${proc.label} (article ${proc.article} du Code de commerce). Liste validée pour Cap 13 ; formulation à vérifier sur Légifrance avant dépôt.`,
  };
}

const DEFINITIONS = [
  { term: "Disponibilités", definition: "Soldes débiteurs des comptes de banque, d’établissements financiers et de caisse (51 hors 519, 53, 54) à la date d’arrêté, à-nouveaux compris. Un compte créditeur est un découvert, classé en dette bancaire." },
  { term: "Dettes comptabilisées", definition: `Soldes créditeurs par nature : ${DEBT_NATURES.map((n) => `${n.label.toLowerCase()} (${n.accounts})`).join(" ; ")}. Échues et non échues confondues : ce n’est pas le passif exigible.` },
  { term: "Rang", definition: "Classement choisi par l’espace pour chaque nature de dette. Aucun rang n’est supposé ; sans choix, la répartition par rang est n.d." },
  { term: "Lecture Pennylane des comptes de bilan", definition: "Sans FEC appliqué, Cap 13 lit dans Pennylane (API, lecture seule) les écritures des comptes 16, 17, 4 et 5 de l’exercice en cours. Elle n’est utilisée que si les écritures redonnent la balance générale Pennylane au centime (P01) et si les à-nouveaux égalent les soldes de clôture de l’exercice précédent (P02) ; sinon trésorerie et dettes sont n.d. Le FEC reste la pièce de référence d’un dossier de procédure." },
  { term: "Solde de départ", definition: "Soldes nets des comptes de trésorerie du FEC à la date d’arrêté (découverts compris, hors 519), ou solde bancaire saisi et daté, qui le remplace." },
  { term: "Semaine", definition: `${WEEK_COUNT} semaines calendaires du lundi au dimanche ; la première est celle de la date de départ.` },
  { term: "Rupture", definition: "Première semaine dont le solde de fin passe sous le seuil : le découvert autorisé saisi, ou zéro s’il n’est pas saisi." },
  { term: "Report", definition: "Mesure de scénario : chaque occurrence d’un décaissement dans le plan est décalée d’un nombre de semaines." },
  { term: "Étalement", definition: "Mesure de scénario : les occurrences d’un décaissement dans le plan sont remplacées par des échéances égales ; le reliquat d’arrondi est porté par la dernière." },
  { term: "Actif disponible", definition: "Soldes débiteurs des comptes de banque et de caisse du FEC à la date d’arrêté, plus l’autorisation de découvert saisie et non tirée (découvert autorisé − découverts tirés). Sans découvert autorisé saisi, aucune autorisation n’est comptée." },
  { term: "Actif disponible / passif exigible échu", definition: "Indicateur arrondi au centième. L’état de cessation des paiements est une appréciation juridique réservée au professionnel." },
  { term: "Lignes calculées", definition: "Créances du passif à échoir dans les 13 semaines (à leur échéance, l’arriéré échu restant gelé) ; flux d’un même tiers et d’une même catégorie bancaire sur au moins 3 des 6 mois précédents (médiane des totaux mensuels, jour médian) ; encaissements clients des 13 dernières semaines divisés par 13, chaque dimanche." },
  { term: "Moratoire", definition: "Mesure de scénario : une part (en %) des créances du passif visées (toutes les chirographaires, ou une liste : fournisseurs, emprunts…), est gelée puis reprise en échéances égales ; le reste est payé à l’échéance." },
  { term: "Délais URSSAF ou fiscaux", definition: "Mesure de scénario : l’arriéré échu et/ou les créances à échoir de l’organisme sont remplacés par des mensualités égales. Le délai accordé est une hypothèse." },
  { term: "Reporté après la semaine 13", definition: "Décaissements que les mesures font sortir de l’horizon. Ils restent dus." },
];

/** Classeur du dossier de crise. `null` quand il n'y a rien à exporter (ni position, ni plan). */
export function crisisWorkbook(ctx: CrisisExportContext): WorkbookSpec | null {
  if (ctx.position.kind === "nd" && ctx.plan.kind === "nd") return null;
  const sp = ctx.scenarioPlan?.kind === "value" ? ctx.scenarioPlan : null;
  const plan = ctx.plan.kind === "value" ? ctx.plan : null;
  return {
    title: "Cap 13 — dossier de crise", workspaceName: ctx.workspaceName, generatedAt: ctx.generatedAt,
    filters: [
      { label: "Source comptable", value: ctx.ledger?.kind === "pennylane" ? `${ctx.ledger.label} (pas un FEC)` : "FEC appliqué dans Données" },
      { label: "Exercice lu", value: ctx.exercise ? `${formatDate(ctx.exercise.firstDate)} → ${formatDate(ctx.exercise.lastDate)}` : "Aucune écriture comptable lue" },
      { label: "Date d’arrêté des comptes", value: ctx.asOf ? formatDate(ctx.asOf) : "n.d." },
      { label: "Départ du plan", value: plan ? `${formatDate(plan.start.date)} (${plan.start.source === "saisi" ? "solde saisi" : plan.start.source === "releve" ? "soldes des relevés bancaires" : "solde du FEC"})` : "n.d." },
      { label: "Scénario", value: sp ? sp.scenario.name : "Plan de base seul" },
      ...(ctx.dossier ? [{ label: "Procédure visée", value: ctx.dossier.procedure ? PROCEDURES.find((p) => p.id === ctx.dossier!.procedure)!.label : "Non choisie" }] : []),
      { label: "Devise", value: "EUR, centimes conservés" },
    ],
    sheets: [
      summary(ctx),
      ...(ctx.position.kind === "value" ? positionSheets(ctx.position) : []),
      ...(plan ? planSheets(ctx, plan) : []),
      ...(ctx.claims ? [scheduleSheet(ctx.claims), claimsSheet(ctx.claims)] : []),
      ...(ctx.creditors ? [creditorsSheet(ctx.creditors)] : []),
      ...(sp ? scenarioSheets(sp) : []),
      ...(ctx.bankFlows ? [bankFlowsSheet(ctx.bankFlows, ctx.bankFlowsUnreadable ?? false)] : []),
      ...(ctx.alerts || ctx.fecChecks !== undefined ? [controlsSheet(ctx)] : []),
      hypothesesSheet(ctx),
      ...[notesSheet(ctx), piecesSheet(ctx)].filter((x): x is SheetSpec => x !== null),
    ],
    sources: [
      ctx.ledger?.kind === "pennylane"
        ? { label: "Pennylane (API), comptes de bilan", detail: ctx.exercise ? `${ctx.ledger.label} ; exercice du ${formatDate(ctx.exercise.firstDate)}, écritures jusqu’au ${formatDate(ctx.exercise.lastDate)} ; contrôles P01 et P02 dans l’onglet Contrôles. Source de pilotage : le dossier de procédure s’appuie sur le FEC.` : "Lecture Pennylane non exploitable : trésorerie et dettes n.d.", syncedAt: null, status: ctx.exercise ? "Lecture appliquée" : "n.d." }
        : { label: "FEC appliqué dans Données", detail: ctx.exercise ? `${ctx.exercise.filename} ; exercice du ${formatDate(ctx.exercise.firstDate)} au ${formatDate(ctx.exercise.lastDate)} ; un seul exercice lu.` : "Aucun FEC appliqué : trésorerie et dettes n.d.", syncedAt: null, status: ctx.exercise ? "Lecture appliquée" : "Absent" },
      { label: "Plan de trésorerie saisi dans Clair", detail: `${ctx.settings.flows.length} ligne(s) de flux, ${GENERATED_SOURCES.filter((g) => ctx.settings.generated.sources[g.id]).length} source(s) de lignes calculées, ${ctx.settings.scenarios.length} scénario(s), révision ${ctx.settings.revision}. ${ctx.settings.start ? "Solde de départ saisi." : plan?.start.source === "releve" ? "Solde de départ lu dans les relevés bancaires." : "Solde de départ lu dans le FEC."}`, syncedAt: null, status: plan ? "Calculé à la demande" : "Non calculable" },
    ],
    definitions: DEFINITIONS,
  };
}

export const CONFIDENTIAL = "Document préparatoire, confidentiel";
/** Empreinte SHA-256 des données du dossier (feuilles, filtres, sources) : l'heure d'export n'y entre pas. Mêmes données, même empreinte. */
export function dossierFingerprint(spec: WorkbookSpec): string {
  const { generatedAt: _at, ...content } = spec;
  return sha256(canonicalJson(content));
}
export type DossierVersion = { number: number; fingerprint: string; sameAs: number | null };
/** Numéro de version, empreinte et mention de confidentialité, portés par le titre et la feuille Filtres. */
export function stampVersion(spec: WorkbookSpec, v: DossierVersion): WorkbookSpec {
  return {
    ...spec, title: `${spec.title} v${v.number} · ${CONFIDENTIAL.toLowerCase()}`,
    filters: [
      { label: "Version", value: `v${v.number}${v.sameAs ? ` (mêmes données que la v${v.sameAs})` : ""}` },
      { label: "Empreinte des données (SHA-256)", value: v.fingerprint },
      { label: "Mention", value: CONFIDENTIAL },
      ...spec.filters,
    ],
  };
}
