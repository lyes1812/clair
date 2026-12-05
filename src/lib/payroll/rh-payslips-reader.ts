import { ProviderError } from "@/lib/connectors/http";
import { isMonth } from "@/lib/connectors/months";
import type { PayFitClient } from "@/lib/connectors/payfit/client";
import { listPayFitPayslips, fetchPayFitPayslip } from "@/lib/connectors/payfit/payslips";
import { sha256 } from "@/lib/crypto";
import { extractRhPayslip, RH_PAYSLIP_FIELDS, RH_PAYSLIP_PARSER_VERSION, type RhPayslipExtraction, type RhPayslipCode } from "./rh-payslip-parser";
import type { RhPayslipRecord, RhPayslipEvidence } from "./rh-payslips";

export type RhReadDependencies = { list: typeof listPayFitPayslips; fetch: typeof fetchPayFitPayslip; extract: typeof extractRhPayslip };
const defaults: RhReadDependencies = { list: listPayFitPayslips, fetch: fetchPayFitPayslip, extract: extractRhPayslip };
export const unreadRhPayslip = (code: RhPayslipCode): RhPayslipExtraction => {
  const common = { status: "review" as const, code, page: null, line: null };
  const counter = () => ({ ...common, value4: null, unit: "unknown" as const });
  return { parserVersion: RH_PAYSLIP_PARSER_VERSION, fields: Object.fromEntries(RH_PAYSLIP_FIELDS.map(field => [field, { ...common, value: null }])) as RhPayslipExtraction["fields"], counters: { cpN: counter(), cpN1: counter(), rtt: counter() }, seniorityDuration: { ...common, years: null, months: null, days: null } };
};

/** Une nouvelle empreinte ne devient jamais sa propre validation à la relance suivante. */
export function reconcileRhPayslipEvidence(records: RhPayslipRecord[], previous: RhPayslipEvidence[]): { records: RhPayslipRecord[]; evidence: RhPayslipEvidence[] } {
  const identity = (row: RhPayslipRecord) => JSON.stringify([row.collaboratorId, row.contractId, row.month, row.payslipId]);
  const before = new Map(previous.map(row => [JSON.stringify([row.collaboratorId, row.contractId, row.month, row.payslipId]), row]));
  const next = records.map(row => {
    const old = before.get(identity(row));
    const quarantined = !!(old?.quarantined || old?.pdfHash && row.pdfHash && old.pdfHash !== row.pdfHash);
    before.set(identity(row), { month: row.month, collaboratorId: row.collaboratorId, contractId: row.contractId, payslipId: row.payslipId, pdfHash: old?.pdfHash ?? row.pdfHash, quarantined });
    return quarantined ? { ...row, ...unreadRhPayslip("pdf-content-changed") } : row;
  });
  return { records: next, evidence: [...before.values()] };
}

/** Aucun PDF, texte libre, NIR ou identité civile n’est conservé. */
export async function readRhCollaborator(client: PayFitClient, companyId: string, collaboratorId: string, closedMonths: string[], deps: RhReadDependencies = defaults, heartbeat: () => Promise<void> = async () => {}) {
  if (closedMonths.some(m => !isMonth(m)) || new Set(closedMonths).size !== closedMonths.length) throw new ProviderError("invalid_response");
  const wanted = new Set(closedMonths);
  const list = (await deps.list(client, companyId, collaboratorId)).filter(p => wanted.has(p.month));
  const groups = new Map<string, typeof list>();
  for (const p of list) groups.set(`${p.contractId}:${p.month}`, [...groups.get(`${p.contractId}:${p.month}`) ?? [], p]);
  const records: RhPayslipRecord[] = []; let checkedPayslips = 0;
  for (const group of groups.values()) {
    await heartbeat();
    if (group.length > 1) { for (const p of group) records.push({ ...p, collaboratorId, pdfHash: null, ...unreadRhPayslip("multiple-payslips") }); continue; }
    const p = group[0];
    try {
      const bytes = await deps.fetch(client, companyId, collaboratorId, p.contractId, p.payslipId);
      const extraction = await deps.extract(bytes, p.month);
      records.push({ ...p, collaboratorId, pdfHash: sha256(Buffer.from(bytes)), ...extraction }); checkedPayslips++;
    } catch (error) {
      if (error instanceof ProviderError && ["key_rejected", "scope_denied", "rate_limited"].includes(error.code)) throw error;
      records.push({ ...p, collaboratorId, pdfHash: null, ...unreadRhPayslip("pdf-unavailable") });
    }
  }
  return { records, checkedPayslips };
}
