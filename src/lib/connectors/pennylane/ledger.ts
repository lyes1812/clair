import { ProviderError } from "../http";
import { isIsoDate } from "../months";
import type { CollectionOutcome, SourceRecordInput } from "../types";
import { decimal, fail, isObj, positiveId, text, type PennylaneClient } from "./client";

// Cap 13, lot L9 : lecture Pennylane des comptes de bilan de l'exercice en cours (GET seulement).
// pennylane.readme.io : company-fiscal-years, getjournals, getledgerentrylines, gettrialbalance.
// Les enregistrements reprennent les noms de champs des lignes FEC (accountId, operationDate, pieceRef…), pour que
// Cap 13 lise les deux sources avec les mêmes calculs.

/** Comptes de bilan lus par Cap 13 : emprunts (16, 17), tiers (4) et financiers (5). */
export const BALANCE_SCOPE = /^(?:1[67]|4|5)/;
/** Comptes de personnel : ni libellé de ligne ni libellé de compte (noms possibles). */
const PERSONAL = /^42/;
/** Journal d'à-nouveaux : code AN ou RAN, ou libellé « à nouveau ». */
const OPENING_JOURNAL = (j: { code: string; label: string; type: string }) =>
  /^R?AN\d*$/i.test(j.code) || /nouveau/i.test(j.label) || /opening|carry/i.test(j.type);
/** Nom d'exercice affiché pour la source Pennylane (les FEC sont nommés par leur fichier). */
export const PENNYLANE_LEDGER_NAME = "Pennylane (API)";

const LINE_PAGE = 100;
const BALANCE_PAGE = 1000;
const IDS_PER_FILTER = 50;

export type LedgerScope = {
  fiscalYear: { id: number; start: string; finish: string; status: string };
  previous: { id: number; start: string; finish: string } | null;
  /** Fin de lecture : la date du jour, ou la fin de l'exercice si elle est passée. */
  readEnd: string;
  openingJournalIds: number[];
  /** Balance de l'exercice précédent lue (sinon les à-nouveaux ne sont pas contrôlables). */
  previousBalanceRead: boolean;
};

type Account = { id: number; number: string; label: string | null };

export async function readPennylaneLedger(client: PennylaneClient, accounts: Account[], today: string): Promise<{ records: SourceRecordInput[]; collections: CollectionOutcome[]; warnings: string[] }> {
  try {
    return await readLedger(client, accounts, today);
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    // Droit manquant, limite d'appels ou réponse non conforme : la lecture des comptes de bilan est déclarée indisponible,
    // la lecture des charges et des produits reste valable.
    const reason = `Comptes de bilan non lus : ${e.message}`;
    return { records: [], collections: [{ collection: "ledger_scope", status: "unavailable", reason }], warnings: [`${reason} Cap 13 ne peut pas lire Pennylane.`] };
  }
}

async function readLedger(client: PennylaneClient, accounts: Account[], today: string) {
  if (!isIsoDate(today)) fail("date du jour");
  const records: SourceRecordInput[] = [];
  const collections: CollectionOutcome[] = [];
  const warnings: string[] = [];

  const years = (await client.paginate("/fiscal_years", 100, { sort: "-start" })).map((row) => {
    const id = positiveId(row.id, "fiscal_years.id");
    if (!isIsoDate(row.start) || !isIsoDate(row.finish) || row.finish < row.start) fail("fiscal_years.dates");
    const status = text(row.status, "fiscal_years.status", 32) ?? "";
    return { id, start: row.start, finish: row.finish, status };
  }).sort((a, b) => b.start.localeCompare(a.start));
  const current = years.find((y) => y.start <= today);
  if (!current) {
    const reason = "Aucun exercice Pennylane commencé à la date du jour.";
    return { records, collections: [{ collection: "ledger_scope", status: "unavailable" as const, reason }], warnings: [reason] };
  }
  const prev = years.find((y) => y.finish < current.start) ?? null;
  const readEnd = current.finish < today ? current.finish : today;

  const journals = (await client.paginate("/journals", 100, { sort: "id" })).map((row) => ({
    id: positiveId(row.id, "journals.id"),
    code: text(row.code, "journals.code", 32) ?? "",
    label: text(row.label, "journals.label", 300) ?? "",
    type: text(row.type, "journals.type", 64) ?? "",
  }));
  for (const j of journals) records.push({ collection: "journals", key: String(j.id), period: null, data: { ...j } });
  collections.push({ collection: "journals", status: "read", count: journals.length });
  const openingJournalIds = journals.filter(OPENING_JOURNAL).map((j) => j.id);

  // Lignes des comptes de bilan, de l'ouverture de l'exercice à la fin de lecture.
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const scoped = accounts.filter((a) => BALANCE_SCOPE.test(a.number)).map((a) => String(a.id));
  let lineCount = 0;
  for (let i = 0; i < scoped.length; i += IDS_PER_FILTER) {
    const block = scoped.slice(i, i + IDS_PER_FILTER);
    const filter = JSON.stringify([
      { field: "date", operator: "gteq", value: current.start },
      { field: "date", operator: "lteq", value: readEnd },
      { field: "ledger_account_id", operator: "in", value: block },
    ]);
    for (const row of await client.paginate("/ledger_entry_lines", LINE_PAGE, { sort: "id", filter })) {
      const id = positiveId(row.id, "bs_lines.id");
      const date = row.date;
      if (!isIsoDate(date) || date < current.start || date > readEnd) fail("bs_lines.date");
      const nested = isObj(row.ledger_account) ? row.ledger_account : fail("bs_lines.ledger_account");
      const accountRef = positiveId(nested.id, "bs_lines.ledger_account.id");
      if (!block.includes(String(accountRef))) fail("bs_lines: compte hors périmètre");
      const account = byId.get(accountRef)!;
      if (nested.number !== undefined && nested.number !== account.number) fail("bs_lines.ledger_account.number");
      if (row.currency !== undefined && row.currency !== null && row.currency !== "EUR") fail("bs_lines.currency");
      const journalId = isObj(row.journal) ? positiveId(row.journal.id, "bs_lines.journal.id") : null;
      const entryId = isObj(row.ledger_entry) ? positiveId(row.ledger_entry.id, "bs_lines.ledger_entry.id") : null;
      const lettered = isObj(row.lettered_ledger_entry_lines) && Array.isArray(row.lettered_ledger_entry_lines.ids)
        ? row.lettered_ledger_entry_lines.ids.map((x) => positiveId(x, "bs_lines.lettered_ledger_entry_lines.ids"))
        : null;
      const personal = PERSONAL.test(account.number);
      records.push({
        collection: "bs_lines",
        key: String(id),
        period: date.slice(0, 7),
        data: {
          id, filename: PENNYLANE_LEDGER_NAME, operationDate: date, accountId: account.number, accountName: personal ? null : account.label,
          auxiliaryAccount: null, auxiliaryLabel: null, debitCents: decimal(row.debit, "bs_lines.debit"), creditCents: decimal(row.credit, "bs_lines.credit"),
          label: personal ? null : text(row.label, "bs_lines.label", 1000), journalId, pieceRef: entryId === null ? null : String(entryId), pieceDate: date,
          // Lettrage : clé du groupe (plus petit identifiant). La date du lettrage n'est pas fournie par l'API.
          ...(lettered === null ? {} : { lettering: lettered.length ? `L${Math.min(...lettered)}` : null, letteringDate: null }),
        },
      });
      lineCount += 1;
    }
  }
  collections.push({ collection: "bs_lines", status: "read", count: lineCount });

  // Balance générale de l'exercice (contrôle des lignes) et de l'exercice précédent (contrôle des à-nouveaux).
  const balance = async (scope: "current" | "previous", start: string, end: string) => {
    const rows = await client.paginate("/trial_balance", BALANCE_PAGE, { period_start: start, period_end: end }, { unkeyed: true });
    const seen = new Set<string>();
    for (const row of rows) {
      const number = text(row.number, "trial_balance.number", 128);
      if (!number || !/^\d/.test(number) || seen.has(number)) fail("trial_balance.number");
      seen.add(number);
      if (!BALANCE_SCOPE.test(number)) continue;
      records.push({
        collection: "trial_balance", key: `${scope}:${number}`, period: null,
        data: { scope, number, label: PERSONAL.test(number) ? null : text(row.label, "trial_balance.label", 300), debitCents: decimal(row.debits, "trial_balance.debits"), creditCents: decimal(row.credits, "trial_balance.credits"), start, end },
      });
    }
    return rows.length;
  };
  const currentCount = await balance("current", current.start, readEnd);
  let previousBalanceRead = false;
  if (prev) {
    try {
      collections.push({ collection: "trial_balance_previous", status: "read", count: await balance("previous", prev.start, prev.finish) });
      previousBalanceRead = true;
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      warnings.push(`Balance de l'exercice précédent non lue (${e.message}) : à-nouveaux non contrôlés.`);
    }
  }
  collections.push({ collection: "trial_balance", status: "read", count: currentCount });

  const scope: LedgerScope = {
    fiscalYear: current, previous: prev && { id: prev.id, start: prev.start, finish: prev.finish }, readEnd, openingJournalIds, previousBalanceRead,
  };
  records.push({ collection: "ledger_scope", key: "current", period: null, data: { ...scope } });
  collections.push({ collection: "ledger_scope", status: "read", count: 1 });
  return { records, collections, warnings };
}
