import { describe, expect, it } from "vitest";
import type { FetchLike } from "@/lib/connectors/http";
import { createPennylaneClient, readPennylane } from "@/lib/connectors/pennylane/client";
import { PENNYLANE_LEDGER_NAME, type LedgerScope } from "@/lib/connectors/pennylane/ledger";
import { controlPennylaneLedger, type BalanceRow, type ControlLine } from "@/lib/restructuring/crisis/pennylane-source";
import { buildCrisisPosition, type CrisisLine } from "@/lib/restructuring/crisis/model";

// Cap 13, lot L9 : lecture Pennylane des comptes de bilan. Données entièrement fictives.

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const list = (items: unknown[]) => json({ items, has_more: false, next_cursor: null });

const ACCOUNTS = [
  { id: 1, number: "401ALPHA", label: "Fournisseur Alpha (fictif)" },
  { id: 2, number: "421000", label: "Personnel - rémunérations dues" },
  { id: 3, number: "431000", label: "URSSAF" },
  { id: 4, number: "512000", label: "Banque fictive" },
  { id: 5, number: "606100", label: "Fournitures" },
];
// Exercice 2026 (ouvert), exercice 2025 clos. Journal AN = à-nouveaux.
// Référence écrite à la main :
// à-nouveaux au 01/01/2026 : banque 10 000,00 € débit, Alpha 2 500,00 € crédit, salaires dus 7 500,00 € crédit ;
// 15/01 : salaires virés 7 500,00 € (421 D / 512 C) ; 31/01 : facture Alpha 1 200,00 € (606 D / 401 C), lettrée plus tard.
// Au 31/01/2026 : banque 2 500,00 €, fournisseur 3 700,00 €, salaires 0.
const LINES = [
  { id: 11, date: "2026-01-01", debit: "10000.00", credit: "0.00", label: "À nouveau", ledger_account: { id: 4, number: "512000" }, journal: { id: 90 }, ledger_entry: { id: 501 }, lettered_ledger_entry_lines: { ids: [] } },
  { id: 12, date: "2026-01-01", debit: "0.00", credit: "2500.00", label: "À nouveau", ledger_account: { id: 1, number: "401ALPHA" }, journal: { id: 90 }, ledger_entry: { id: 501 }, lettered_ledger_entry_lines: { ids: [] } },
  { id: 13, date: "2026-01-01", debit: "0.00", credit: "7500.00", label: "Salaire Jean Fictif", ledger_account: { id: 2, number: "421000" }, journal: { id: 90 }, ledger_entry: { id: 501 }, lettered_ledger_entry_lines: { ids: [13, 14] } },
  { id: 14, date: "2026-01-15", debit: "7500.00", credit: "0.00", label: "Virement Jean Fictif", ledger_account: { id: 2, number: "421000" }, journal: { id: 91 }, ledger_entry: { id: 502 }, lettered_ledger_entry_lines: { ids: [13, 14] } },
  { id: 15, date: "2026-01-15", debit: "0.00", credit: "7500.00", label: "Virement salaires", ledger_account: { id: 4, number: "512000" }, journal: { id: 91 }, ledger_entry: { id: 502 }, lettered_ledger_entry_lines: { ids: [] } },
  { id: 16, date: "2026-01-31", debit: "0.00", credit: "1200.00", label: "Facture F-1", ledger_account: { id: 1, number: "401ALPHA" }, journal: { id: 92 }, ledger_entry: { id: 503 }, lettered_ledger_entry_lines: { ids: [16, 99] } },
];
const BALANCE_CURRENT = [
  { number: "401", formatted_number: "40100000", label: "Fournisseurs", debits: "0.00", credits: "3700.00" },
  { number: "421", formatted_number: "42100000", label: "Personnel", debits: "7500.00", credits: "7500.00" },
  { number: "512", formatted_number: "51200000", label: "Banque", debits: "10000.00", credits: "7500.00" },
  { number: "606", formatted_number: "60600000", label: "Fournitures", debits: "1200.00", credits: "0.00" },
];
const BALANCE_PREVIOUS = [
  { number: "401", formatted_number: "40100000", label: "Fournisseurs", debits: "1000.00", credits: "3500.00" },
  { number: "421", formatted_number: "42100000", label: "Personnel", debits: "82500.00", credits: "90000.00" },
  { number: "512", formatted_number: "51200000", label: "Banque", debits: "120000.00", credits: "110000.00" },
];

function fake(overrides: Partial<Record<string, (url: URL) => Response>> = {}): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const f = (async (url: string) => {
    const u = new URL(url);
    const path = u.pathname.replace("/api/external/v2", "");
    calls.push(path);
    if (overrides[path]) return overrides[path]!(u);
    if (path === "/me") return json({ company: { id: 42, name: "Société fictive" } });
    if (path === "/ledger_accounts") return list(ACCOUNTS);
    if (path === "/fiscal_years") return list([{ id: 7, start: "2026-01-01", finish: "2026-12-31", status: "open" }, { id: 6, start: "2025-01-01", finish: "2025-12-31", status: "closed" }]);
    if (path === "/journals") return list([{ id: 90, code: "AN", label: "À nouveaux", type: "misc" }, { id: 91, code: "BQ", label: "Banque", type: "bank" }, { id: 92, code: "HA", label: "Achats", type: "purchase" }]);
    if (path === "/trial_balance") return list(u.searchParams.get("period_start") === "2025-01-01" ? BALANCE_PREVIOUS : BALANCE_CURRENT);
    if (path === "/ledger_entry_lines") {
      const filter = JSON.parse(u.searchParams.get("filter") ?? "[]") as { field: string; operator: string; value: unknown }[];
      const ids = filter.find((x) => x.field === "ledger_account_id")?.value as string[];
      const from = filter.find((x) => x.operator === "gteq")?.value as string;
      const to = filter.find((x) => x.operator === "lteq")?.value as string;
      // Période charges/produits (lecture mensuelle existante) : aucune ligne dans ce cas fictif.
      return list(LINES.filter((l) => ids.includes(String(l.ledger_account.id)) && l.date >= from && l.date <= to && !/^6/.test(l.ledger_account.number)));
    }
    return json({}, 404);
  }) as unknown as FetchLike & { calls: string[] };
  f.calls = calls;
  return f;
}
const client = (f: FetchLike) => createPennylaneClient("jeton-fictif-123456", null, { fetchImpl: f, minIntervalMs: 0 });

describe("lecture Pennylane des comptes de bilan", async () => {
  const r = await readPennylane(client(fake()), ["2026-01"], { ledgerToday: "2026-01-31" });
  const bs = r.records.filter((x) => x.collection === "bs_lines");
  const scope = r.records.find((x) => x.collection === "ledger_scope")!.data as LedgerScope;

  it("lit l'exercice en cours jusqu'à la date du jour, l'exercice précédent et le journal d'à-nouveaux", () => {
    expect(scope).toEqual({ fiscalYear: { id: 7, start: "2026-01-01", finish: "2026-12-31", status: "open" }, previous: { id: 6, start: "2025-01-01", finish: "2025-12-31" }, readEnd: "2026-01-31", openingJournalIds: [90], previousBalanceRead: true });
  });
  it("lignes de bilan au format des lignes FEC ; aucune ligne de charge", () => {
    expect(bs).toHaveLength(6);
    expect(bs.find((l) => l.key === "16")!.data).toMatchObject({ filename: PENNYLANE_LEDGER_NAME, accountId: "401ALPHA", accountName: "Fournisseur Alpha (fictif)", operationDate: "2026-01-31", creditCents: 120000, debitCents: 0, pieceRef: "503", journalId: 92, lettering: "L16", letteringDate: null });
    expect(bs.find((l) => l.key === "11")!.data).toMatchObject({ lettering: null });
  });
  it("comptes de personnel : ni libellé de ligne ni libellé de compte", () => {
    for (const l of bs.filter((x) => String(x.data.accountId).startsWith("42"))) { expect(l.data.label).toBeNull(); expect(l.data.accountName).toBeNull(); }
    expect(JSON.stringify(r.records)).not.toContain("Jean Fictif");
  });
  it("balances de bilan seulement (606 exclu), exercice en cours et précédent", () => {
    const tb = r.records.filter((x) => x.collection === "trial_balance").map((x) => x.key).sort();
    expect(tb).toEqual(["current:401", "current:421", "current:512", "previous:401", "previous:421", "previous:512"]);
  });
  it("un droit manquant rend la lecture de bilan indisponible sans faire échouer la lecture des charges", async () => {
    const r2 = await readPennylane(client(fake({ "/fiscal_years": () => json({}, 403) })), ["2026-01"], { ledgerToday: "2026-01-31" });
    expect(r2.records.some((x) => x.collection === "bs_lines")).toBe(false);
    expect(r2.collections).toContainEqual({ collection: "ledger_scope", status: "unavailable", reason: expect.stringContaining("Droit non accordé") });
    expect(r2.records.some((x) => x.collection === "accounts")).toBe(true);
  });
  it("sans option, la lecture reste celle des charges et produits (aucun appel de bilan)", async () => {
    const f = fake();
    await readPennylane(client(f), ["2026-01"]);
    expect(f.calls.some((c) => c === "/fiscal_years" || c === "/trial_balance")).toBe(false);
  });
});

describe("contrôles P01 et P02", () => {
  const scope: LedgerScope = { fiscalYear: { id: 7, start: "2026-01-01", finish: "2026-12-31", status: "open" }, previous: { id: 6, start: "2025-01-01", finish: "2025-12-31" }, readEnd: "2026-01-31", openingJournalIds: [90], previousBalanceRead: true };
  const lines: ControlLine[] = LINES.map((l) => ({ accountId: l.ledger_account.number, journalId: l.journal.id, debitCents: Math.round(Number(l.debit) * 100), creditCents: Math.round(Number(l.credit) * 100) }));
  const balance: BalanceRow[] = [
    ...BALANCE_CURRENT.filter((b) => !b.number.startsWith("6")).map((b) => ({ scope: "current" as const, number: b.number, debitCents: Math.round(Number(b.debits) * 100), creditCents: Math.round(Number(b.credits) * 100) })),
    ...BALANCE_PREVIOUS.map((b) => ({ scope: "previous" as const, number: b.number, debitCents: Math.round(Number(b.debits) * 100), creditCents: Math.round(Number(b.credits) * 100) })),
  ];
  it("cas de référence : lignes = balance, à-nouveaux = clôture 2025 → deux contrôles passés, rien de bloquant", () => {
    const c = controlPennylaneLedger(lines, balance, scope);
    expect(c.blocking).toBeNull();
    expect(c.checks.map((x) => [x.code, x.status])).toEqual([["P01", "ok"], ["P02", "ok"]]);
  });
  it("une ligne manquante : P01 en écart, position bloquée", () => {
    const c = controlPennylaneLedger(lines.filter((l) => l.debitCents !== 750000 || l.accountId !== "421000"), balance, scope);
    expect(c.checks[0]).toMatchObject({ code: "P01", status: "fail", gapCents: 750000 });
    expect(c.blocking).toContain("ne redonnent pas sa balance");
  });
  it("à-nouveaux absents (exercice précédent non clôturé) : P02 en écart, position bloquée", () => {
    const c = controlPennylaneLedger(lines.map((l) => ({ ...l, journalId: l.journalId === 90 ? 91 : l.journalId })), balance, scope);
    expect(c.checks[1]).toMatchObject({ code: "P02", status: "fail", gapCents: 2_000_000 });
    expect(c.blocking).toContain("à-nouveaux");
  });
  it("premier exercice dans Pennylane : P02 n.d. (avertissement fort), position lisible", () => {
    const c = controlPennylaneLedger(lines, balance.filter((b) => b.scope === "current"), { ...scope, previous: null, previousBalanceRead: false });
    expect(c.checks[1]).toMatchObject({ code: "P02", status: "nd", severity: "strong" });
    expect(c.blocking).toBeNull();
  });
});

describe("position Cap 13 calculée sur les lignes Pennylane", () => {
  it("cas de référence au 31/01/2026 : banque 2 500,00 €, fournisseurs 3 700,00 €, salaires soldés", () => {
    const crisisLines: CrisisLine[] = LINES.map((l) => ({ accountId: l.ledger_account.number, accountName: null, auxiliary: null, auxiliaryLabel: null, date: l.date, debitCents: Math.round(Number(l.debit) * 100), creditCents: Math.round(Number(l.credit) * 100) }));
    const p = buildCrisisPosition(crisisLines, "2026-01-31", null);
    if (p.kind !== "value") throw new Error(p.reason);
    const debt = (id: string) => p.natures.find((n) => n.id === id)!.debt.cents;
    expect(p.cash.available.cents).toBe(250_000);
    expect(debt("suppliers")).toBe(370_000);
    expect(debt("staff")).toBe(0);
  });
});
