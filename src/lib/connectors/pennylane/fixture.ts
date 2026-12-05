import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FetchLike } from "../http";
import { monthBounds } from "../months";
import { PENNYLANE_API } from "./client";

// Transport Pennylane fictif, alimenté par ref/fixtures/clair-test-generic-v1.json ; activé comme celui de PayFit
// (CLAIR_ENABLE_FIXTURE_PROVIDERS=true et clé « fixture-pl-… »). Clé : fixture-pl-<A|B|C>-<photographie 1|2>.
const KEY = /^fixture-pl-([ABC])-([12])$/;
export const isPennylaneFixtureKey = (key: string) => KEY.test(key);

type Period = { contractId: string; entityId: string; month: string; grossMinor: number | null; employerChargesMinor: number | null };
type Fixture = { profiles: { id: string; label: string; photographs: { periods: Period[] }[] }[] };
let cache: Fixture | null = null;
const fixture = () => (cache ??= JSON.parse(readFileSync(join(process.cwd(), "ref/fixtures/clair-test-generic-v1.json"), "utf8")) as Fixture);

const ACCOUNTS = [
  { id: 101, number: "411000", label: "Clients" },
  { id: 102, number: "421000", label: "Personnel - rémunérations dues" },
  { id: 103, number: "431000", label: "Sécurité sociale" },
  { id: 104, number: "437000", label: "Autres organismes sociaux" },
  { id: 105, number: "512000", label: "Banque" },
  { id: 106, number: "606100", label: "Fournitures non stockables" },
  { id: 107, number: "641100", label: "Salaires et appointements" },
  { id: 108, number: "645100", label: "Cotisations URSSAF" },
  { id: 109, number: "706000", label: "Prestations de services" },
];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const euros = (minor: number) => (minor / 100).toFixed(2);
const page = <T,>(items: T[], cursor: string | null, limit: number) => {
  const start = cursor ? Number(Buffer.from(cursor, "base64url").toString()) : 0;
  const slice = items.slice(start, start + limit);
  const more = start + limit < items.length;
  return json({ items: slice, has_more: more, next_cursor: more ? Buffer.from(String(start + limit)).toString("base64url") : null });
};

export function createPennylaneFixtureFetch(apiKey: string): FetchLike {
  const m = KEY.exec(apiKey);
  if (!m) throw new Error("Clé fictive invalide");
  const [, letter, photo] = m;
  const profile = fixture().profiles.find((p) => p.id === `TEST-PROFILE-${letter}`)!;
  const periods = profile.photographs[Number(photo) - 1].periods;
  const companyId = String({ A: 9001, B: 9002, C: 9003 }[letter]);
  // Écritures de paie par contrat et par mois, au dernier jour du mois.
  let next = 1;
  const lines = periods.flatMap((p) => {
    const date = monthBounds(p.month).end;
    const out: Record<string, unknown>[] = [];
    const add = (acc: number, debit: string, credit: string, label: string) =>
      out.push({ id: next++, date, debit, credit, label, currency: "EUR", ledger_account: { id: acc, number: ACCOUNTS.find((a) => a.id === acc)!.number }, journal: { id: 2 }, ledger_entry: { id: next }, lettered_ledger_entry_lines: { ids: [] } });
    if (p.grossMinor !== null) {
      add(107, euros(p.grossMinor), "0.00", `Paie ${p.month}`);
      add(102, "0.00", euros(p.grossMinor), `Paie ${p.month} ${p.contractId}`);
    }
    if (p.employerChargesMinor !== null) {
      add(108, euros(p.employerChargesMinor), "0.00", `Charges ${p.month}`);
      add(103, "0.00", euros(p.employerChargesMinor), `Charges ${p.month}`);
    }
    return out;
  });
  // Lot L9 : exercices d'octobre à septembre ; à-nouveaux au 01/10/2025 = soldes de clôture des comptes de bilan au 30/09/2025.
  const FISCAL_YEARS = [{ id: 2, start: "2025-10-01", finish: "2026-09-30", status: "open" }, { id: 1, start: "2024-10-01", finish: "2025-09-30", status: "closed" }];
  const closing = new Map<number, number>();
  for (const l of lines) {
    const acc = (l.ledger_account as { id: number; number: string });
    if ((l.date as string) > "2025-09-30" || !/^(?:1[67]|4|5)/.test(acc.number)) continue;
    closing.set(acc.id, (closing.get(acc.id) ?? 0) + Math.round(Number(l.debit) * 100) - Math.round(Number(l.credit) * 100));
  }
  for (const [acc, net] of closing) {
    if (net === 0) continue;
    lines.push({ id: next++, date: "2025-10-01", debit: euros(Math.max(net, 0)), credit: euros(Math.max(-net, 0)), label: "À nouveau", currency: "EUR", ledger_account: { id: acc, number: ACCOUNTS.find((a) => a.id === acc)!.number }, journal: { id: 1 }, ledger_entry: { id: 100000 }, lettered_ledger_entry_lines: { ids: [] } });
  }
  const trialBalance = (from: string, to: string) => {
    const by = new Map<string, { debit: number; credit: number }>();
    for (const l of lines) {
      if ((l.date as string) < from || (l.date as string) > to) continue;
      const n = (l.ledger_account as { number: string }).number;
      const t = by.get(n) ?? { debit: 0, credit: 0 };
      t.debit += Math.round(Number(l.debit) * 100); t.credit += Math.round(Number(l.credit) * 100);
      by.set(n, t);
    }
    return [...by.entries()].sort().map(([number, t]) => ({ number, formatted_number: number.padEnd(8, "0"), label: ACCOUNTS.find((a) => a.number === number)!.label, debits: euros(t.debit), credits: euros(t.credit) }));
  };

  return async (url, init) => {
    const headers = init.headers as Record<string, string> | undefined;
    if (headers?.authorization !== `Bearer ${apiKey}`) return json({}, 401);
    if (headers?.["x-company-id"] && headers["x-company-id"] !== companyId) return json({}, 403);
    if (!url.startsWith(PENNYLANE_API)) return json({}, 404);
    const u = new URL(url);
    const path = u.pathname.replace("/api/external/v2", "");
    const limit = Number(u.searchParams.get("limit") ?? 100);
    const cursor = u.searchParams.get("cursor");
    if (path === "/me") return json({ company: { id: Number(companyId), name: `${profile.label} (comptabilité)` } });
    if (path === "/ledger_accounts") return page(ACCOUNTS, cursor, limit);
    if (path === "/fiscal_years") return page(FISCAL_YEARS, cursor, limit);
    if (path === "/journals") return page([{ id: 1, code: "AN", label: "À nouveaux", type: "misc" }, { id: 2, code: "PA", label: "Paie", type: "payroll" }], cursor, limit);
    if (path === "/trial_balance") return page(trialBalance(u.searchParams.get("period_start") ?? "", u.searchParams.get("period_end") ?? ""), cursor, limit);
    if (path === "/ledger_entry_lines") {
      const filter = JSON.parse(u.searchParams.get("filter") ?? "[]") as { field: string; operator: string; value: unknown }[];
      const gteq = filter.find((f) => f.field === "date" && f.operator === "gteq")?.value as string | undefined;
      const lteq = filter.find((f) => f.field === "date" && f.operator === "lteq")?.value as string | undefined;
      const ids = filter.find((f) => f.field === "ledger_account_id" && f.operator === "in")?.value as string[] | undefined;
      const selected = lines.filter(
        (l) =>
          (!gteq || (l.date as string) >= gteq) &&
          (!lteq || (l.date as string) <= lteq) &&
          (!ids || ids.includes(String((l.ledger_account as { id: number }).id))),
      );
      return page(selected, cursor, limit);
    }
    return json({}, 404);
  };
}
