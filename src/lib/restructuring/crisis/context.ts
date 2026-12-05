import { isIsoDate, todayParis } from "@/lib/dates";
import { freshnessCheck } from "@/lib/fec/controls";
import { fecCoverage } from "@/lib/fec/import";
import { hasAtLeast } from "@/lib/roles";
import { getSetting } from "@/lib/settings";
import { requireWorkspace, workspaceDisplayName, type WorkspaceAccess } from "@/lib/workspace";
import { buildCrisisPosition, type CrisisPosition, type RankSettings } from "./model";
import { CRISIS_RANKS_KEY, parseRanks } from "./ranks";
import { readBankLedger } from "@/lib/bank/store";
import { readAgedBalance } from "@/lib/aged/store";
import { buildClaims, CLAIMS_KEY, parseClaimOverrides, type BankDebit, type ClaimFecLine, type ClaimsView } from "./claims";
import { readCrisisLines, readSupplierLines, type LedgerSource } from "./store";
import { readPennylaneLedger } from "./pennylane-source";
import type { FecCheck } from "@/lib/fec/controls";
import { formatDate } from "@/lib/dates";

export type CrisisQuery = Record<string, string | undefined>;
export type CrisisExercise = { filename: string; firstDate: string; lastDate: string };

// Cap 13 lit les exercices FEC appliqués dans Données. Sans FEC, il lit la lecture Pennylane des comptes de bilan
// (lot L9), seulement si ses écritures redonnent la balance Pennylane et ses à-nouveaux les soldes de clôture (P01, P02).
export async function loadCrisisContext(slug: string, query: CrisisQuery) {
  const { workspace } = await requireWorkspace(slug);
  const { source, ...context } = await readCrisis(workspace, slug, query);
  return { ...context, ...(await readClaims(workspace.id, source, context)) };
}

/**
 * Lot L3 : passif par créance. La balance âgée n'est utilisée que si elle est arrêtée à la date d'arrêté affichée ;
 * sinon les créances viennent du seul FEC et l'écran propose la date de la balance.
 */
export async function readClaims(workspaceId: string, source: LedgerSource | null, crisis: Pick<Awaited<ReturnType<typeof readCrisis>>, "asOf" | "position" | "ranks" | "exercise">) {
  const empty = { claims: { kind: "nd", reason: "Position non disponible." } as ClaimsView, aged: null as AgedInfo | null, claimNotices: [] as string[], claimsUnreadable: false };
  if (!source || !crisis.asOf || crisis.position.kind === "nd") return empty;
  const asOf = crisis.asOf;
  const [aged, stored, supplierLines, bank] = await Promise.all([
    readAgedBalance(workspaceId),
    getSetting(workspaceId, CLAIMS_KEY, (value) => ({ parsed: parseClaimOverrides(value) })),
    readSupplierLines(workspaceId, source, asOf),
    readBankLedger(workspaceId),
  ]);
  const claimNotices: string[] = [];
  const claimsUnreadable = stored !== null && stored.parsed === null;
  if (claimsUnreadable) claimNotices.push("Saisies par créance enregistrées illisibles : aucune n’est appliquée et aucune ne peut être enregistrée. Contacte l’administrateur de l’espace.");
  const usable = aged !== null && aged.asOf === asOf;
  const inExercise = aged !== null && crisis.exercise !== null && aged.asOf >= crisis.exercise.firstDate && aged.asOf <= crisis.exercise.lastDate;
  const info: AgedInfo | null = aged ? { asOf: aged.asOf, filename: aged.filename, count: aged.invoices.length, used: usable, dateInExercise: inExercise } : null;
  const bankDebits: BankDebit[] = bank.flatMap((account) => account.movements.filter((m) => m.amountCents < 0)
    .map((m) => ({ date: m.bookingDate, amountCents: m.amountCents, label: m.label, counterparty: m.counterparty, reference: m.reference })));
  const lines: ClaimFecLine[] = supplierLines.map((l) => ({ accountId: l.accountId, auxiliary: l.auxiliary, auxiliaryLabel: l.auxiliaryLabel, date: l.date, pieceRef: l.pieceRef, label: l.label ?? null, debitCents: l.debitCents, creditCents: l.creditCents }));
  const claims = buildClaims({ asOf, position: crisis.position, invoices: usable ? aged.invoices : null, supplierLines: lines, bankDebits, ranks: crisis.ranks, overrides: claimsUnreadable ? {} : stored?.parsed ?? {} });
  return { claims, aged: info, claimNotices, claimsUnreadable };
}
export type AgedInfo = { asOf: string; filename: string; count: number; used: boolean; dateInExercise: boolean };

type Workspace = Pick<WorkspaceAccess, "id" | "name" | "role" | "company">;
/** Lecture du lot 1 pour un espace déjà vérifié ; `source` désigne la lecture FEC utilisée (jamais renvoyée à l'écran). */
export async function readCrisis(workspace: Workspace, slug: string, query: CrisisQuery) {
  const applied = (await fecCoverage(workspace.id)).filter((exercise) => !exercise.pending);
  let exercises: (CrisisExercise & { syncId: string })[] = applied
    .map((e) => ({ filename: e.filename, firstDate: e.firstDate, lastDate: e.lastDate, syncId: e.syncId }))
    .sort((a, b) => b.lastDate.localeCompare(a.lastDate));
  // Lot L9 : sans FEC appliqué, la lecture Pennylane des comptes de bilan, si elle existe.
  const pennylane = exercises.length ? null : await readPennylaneLedger(workspace.id);
  if (pennylane) exercises = [{ ...pennylane.exercise, syncId: pennylane.syncId }];
  const ledger: { kind: LedgerSource["kind"]; label: string; checks: FecCheck[] | null } = pennylane
    ? { kind: "pennylane", label: `Pennylane (API), lecture appliquée${pennylane.appliedAt ? ` le ${formatDate(pennylane.appliedAt.slice(0, 10))}` : ""}`, checks: pennylane.control.checks }
    : { kind: "fec", label: "FEC appliqué dans Données", checks: null };
  const base = {
    slug, workspaceName: workspaceDisplayName({ ...workspace, slug }), canEdit: hasAtLeast(workspace.role, "editor"),
    exercises: exercises.map(({ filename, firstDate, lastDate }) => ({ filename, firstDate, lastDate })),
    reference: query.reference, projet: query.projet, ledger,
  };
  const notices: string[] = [];
  const empty = (position: CrisisPosition, exercise: CrisisExercise | null = null) => ({
    ...base, exercise, asOf: null as string | null, ranks: null as RankSettings | null, ranksUnreadable: false, position, notices, fecAlerts: [] as string[], source: null as LedgerSource | null,
  });
  if (!exercises.length) {
    return empty({ kind: "nd", reason: "Aucun FEC appliqué dans Données, et aucune lecture Pennylane des comptes de bilan. Dépose le FEC de l’exercice en cours, ou synchronise Pennylane puis applique la lecture." });
  }
  if (pennylane?.control.blocking) return empty({ kind: "nd", reason: pennylane.control.blocking }, pennylane.exercise);
  // L'exercice affiché par défaut est le plus récent ; il est toujours nommé à l'écran.
  let exercise = exercises[0];
  if (query.exercice) {
    const chosen = exercises.find((e) => e.filename === query.exercice);
    if (chosen) exercise = chosen;
    else notices.push("Exercice demandé indisponible dans cet espace : le plus récent est affiché.");
  }
  let asOf = exercise.lastDate;
  if (query.date) {
    if (isIsoDate(query.date) && query.date >= exercise.firstDate && query.date <= exercise.lastDate) asOf = query.date;
    else notices.push("Date d’arrêté hors de l’exercice lu : la dernière date d’écriture est affichée.");
  }
  const source: LedgerSource = { kind: ledger.kind, syncId: exercise.syncId, filename: exercise.filename };
  if (pennylane) {
    for (const c of pennylane.control.checks) if (c.status === "nd") notices.push(`${c.code} · ${c.detail}`);
    if (asOf < pennylane.scope.readEnd) notices.push("Lettrage Pennylane lu à la date de synchronisation : une facture lettrée après la date d’arrêté est comptée comme réglée.");
  }
  const [lines, storedRanks] = await Promise.all([
    readCrisisLines(workspace.id, source, asOf),
    getSetting(workspace.id, CRISIS_RANKS_KEY, (value) => ({ parsed: parseRanks(value) })),
  ]);
  const ranksUnreadable = storedRanks !== null && storedRanks.parsed === null;
  if (ranksUnreadable) notices.push("Rangs enregistrés illisibles : aucun rang n’est appliqué tant qu’ils ne sont pas ressaisis.");
  const ranks = storedRanks?.parsed ?? null;
  // F06 (avertissement fort) : fraîcheur des écritures lues, mesurée à la date du jour.
  const freshness = freshnessCheck(exercise.lastDate, todayParis());
  const fecAlerts = freshness.status === "fail" ? [`F06 · ${freshness.detail}`] : [];
  return {
    ...base, exercise: { filename: exercise.filename, firstDate: exercise.firstDate, lastDate: exercise.lastDate } as CrisisExercise | null, asOf: asOf as string | null,
    ranks, ranksUnreadable, position: buildCrisisPosition(lines, asOf, ranks), notices, fecAlerts,
    source: source as LedgerSource | null,
  };
}
export type CrisisContext = Awaited<ReturnType<typeof loadCrisisContext>>;
