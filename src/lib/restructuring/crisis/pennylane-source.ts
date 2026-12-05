import { and, desc, eq, inArray } from "drizzle-orm";
import { sourceRecord, sourceSync } from "@/db/schema";
import { withWorkspace } from "@/db/workspace-scope";
import { formatDate } from "@/lib/dates";
import { FEC_CHECK_LABELS, type FecCheck } from "@/lib/fec/controls";
import { PENNYLANE_LEDGER_NAME, type LedgerScope } from "@/lib/connectors/pennylane/ledger";

// Cap 13, lot L9 : la lecture Pennylane des comptes de bilan sert de source quand aucun FEC n'est appliqué.
// Analyse exacte : les écritures lues doivent redonner, compte par compte et au centime, la balance générale Pennylane
// de l'exercice, et les à-nouveaux doivent égaler les soldes de clôture de l'exercice précédent. Sinon, n.d.

export type BalanceRow = { scope: "current" | "previous"; number: string; debitCents: number; creditCents: number };
export type ControlLine = { accountId: string; journalId: number | null; debitCents: number; creditCents: number };
export type LedgerControl = { checks: FecCheck[]; blocking: string | null };

const euros = (cents: number) => `${(cents / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const check = (code: "P01" | "P02", severity: FecCheck["severity"], status: FecCheck["status"], detail: string, gapCents?: number): FecCheck =>
  ({ code, label: FEC_CHECK_LABELS[code], severity, status, detail, ...(gapCents === undefined ? {} : { gapCents }) });

/** Compte de balance auquel une ligne se rattache : le plus long numéro de balance qui préfixe son compte. */
function mapper(numbers: string[]) {
  const sorted = [...numbers].sort((a, b) => b.length - a.length);
  return (account: string) => sorted.find((n) => account.startsWith(n)) ?? null;
}

/** Compare des totaux par compte ; renvoie le nombre de comptes en écart et l'écart absolu total. */
function compare(expected: Map<string, number>, actual: Map<string, number>) {
  let accounts = 0, gap = 0;
  for (const key of new Set([...expected.keys(), ...actual.keys()])) {
    const d = (actual.get(key) ?? 0) - (expected.get(key) ?? 0);
    if (d !== 0) { accounts++; gap += Math.abs(d); }
  }
  return { accounts, gap };
}

export function controlPennylaneLedger(lines: ControlLine[], balance: BalanceRow[], scope: LedgerScope): LedgerControl {
  const checks: FecCheck[] = [];
  let blocking: string | null = null;

  // P01 : débits et crédits par compte de balance.
  const current = balance.filter((b) => b.scope === "current");
  const mapCurrent = mapper(current.map((b) => b.number));
  const expected = new Map<string, number>(), actual = new Map<string, number>();
  for (const b of current) { expected.set(`${b.number}|D`, b.debitCents); expected.set(`${b.number}|C`, b.creditCents); }
  for (const l of lines) {
    const n = mapCurrent(l.accountId) ?? `?${l.accountId}`;
    actual.set(`${n}|D`, (actual.get(`${n}|D`) ?? 0) + l.debitCents);
    actual.set(`${n}|C`, (actual.get(`${n}|C`) ?? 0) + l.creditCents);
  }
  const p01 = compare(expected, actual);
  const period = `du ${formatDate(scope.fiscalYear.start)} au ${formatDate(scope.readEnd)}`;
  if (p01.accounts === 0) checks.push(check("P01", "blocking", "ok", `${lines.length} écritures de bilan lues ${period} : elles redonnent la balance Pennylane au centime.`, 0));
  else {
    blocking = `Les écritures lues dans Pennylane ne redonnent pas sa balance générale ${period} (${p01.accounts} total${p01.accounts > 1 ? "aux" : ""} en écart, ${euros(p01.gap)}). Relance la synchronisation Pennylane dans Données.`;
    checks.push(check("P01", "blocking", "fail", blocking, p01.gap));
  }

  // P02 : à-nouveaux de l'exercice = soldes de clôture de l'exercice précédent.
  const opening = lines.filter((l) => l.journalId !== null && scope.openingJournalIds.includes(l.journalId));
  if (!scope.previous) {
    checks.push(check("P02", "strong", "nd", "Aucun exercice précédent dans Pennylane : les soldes d’ouverture ne peuvent pas être contrôlés. Vérifie-les avec ton expert-comptable."));
  } else if (!scope.previousBalanceRead) {
    checks.push(check("P02", "strong", "nd", "Balance de l’exercice précédent non lue : les soldes d’ouverture ne sont pas contrôlés."));
  } else if (!scope.openingJournalIds.length) {
    checks.push(check("P02", "strong", "nd", "Aucun journal d’à-nouveaux (code AN) dans Pennylane : les soldes d’ouverture ne sont pas contrôlés."));
  } else {
    const previous = balance.filter((b) => b.scope === "previous");
    const mapPrevious = mapper(previous.map((b) => b.number));
    const closing = new Map<string, number>(), reopened = new Map<string, number>();
    for (const b of previous) if (b.debitCents !== b.creditCents) closing.set(b.number, b.debitCents - b.creditCents);
    for (const l of opening) {
      const n = mapPrevious(l.accountId) ?? `?${l.accountId}`;
      reopened.set(n, (reopened.get(n) ?? 0) + l.debitCents - l.creditCents);
    }
    for (const [k, v] of reopened) if (v === 0) reopened.delete(k);
    const p02 = compare(closing, reopened);
    const prior = `clôture du ${formatDate(scope.previous.finish)}`;
    if (p02.accounts === 0) checks.push(check("P02", "blocking", "ok", `À-nouveaux au ${formatDate(scope.fiscalYear.start)} égaux aux soldes de ${prior}.`, 0));
    else {
      const reason = `Les à-nouveaux Pennylane au ${formatDate(scope.fiscalYear.start)} ne reprennent pas les soldes de ${prior} (${p02.accounts} compte${p02.accounts > 1 ? "s" : ""} en écart, ${euros(p02.gap)}). L’exercice précédent n’est peut-être pas clôturé dans Pennylane.`;
      blocking ??= reason;
      checks.push(check("P02", "blocking", "fail", reason, p02.gap));
    }
  }
  return { checks, blocking };
}

export type PennylaneLedger = {
  syncId: string;
  appliedAt: string | null;
  scope: LedgerScope;
  exercise: { filename: string; firstDate: string; lastDate: string };
  control: LedgerControl;
};

/** Dernière lecture Pennylane appliquée qui contient les comptes de bilan ; null sinon. */
export async function readPennylaneLedger(workspaceId: string): Promise<PennylaneLedger | null> {
  return withWorkspace(workspaceId, async (tx) => {
    const [sync] = await tx.select({ id: sourceSync.id, decidedAt: sourceSync.decidedAt }).from(sourceSync)
      .where(and(eq(sourceSync.provider, "pennylane"), eq(sourceSync.status, "applied"))).orderBy(desc(sourceSync.decidedAt)).limit(1);
    if (!sync) return null;
    const records = await tx.select({ collection: sourceRecord.collection, data: sourceRecord.data }).from(sourceRecord)
      .where(and(eq(sourceRecord.syncId, sync.id), inArray(sourceRecord.collection, ["ledger_scope", "trial_balance", "bs_lines"])));
    const scopeRow = records.find((r) => r.collection === "ledger_scope");
    if (!scopeRow) return null;
    const scope = scopeRow.data as LedgerScope;
    const num = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) ? v : 0);
    const balance: BalanceRow[] = records.filter((r) => r.collection === "trial_balance").map((r) => {
      const d = r.data as Record<string, unknown>;
      return { scope: d.scope === "previous" ? "previous" : "current", number: String(d.number), debitCents: num(d.debitCents), creditCents: num(d.creditCents) };
    });
    let lastDate: string | null = null;
    const lines: ControlLine[] = records.filter((r) => r.collection === "bs_lines").map((r) => {
      const d = r.data as Record<string, unknown>;
      const date = String(d.operationDate);
      if (!lastDate || date > lastDate) lastDate = date;
      return { accountId: String(d.accountId), journalId: typeof d.journalId === "number" ? d.journalId : null, debitCents: num(d.debitCents), creditCents: num(d.creditCents) };
    });
    return {
      syncId: sync.id, appliedAt: sync.decidedAt ? sync.decidedAt.toISOString() : null, scope,
      exercise: { filename: PENNYLANE_LEDGER_NAME, firstDate: scope.fiscalYear.start, lastDate: lastDate ?? scope.readEnd },
      control: controlPennylaneLedger(lines, balance, scope),
    };
  });
}
