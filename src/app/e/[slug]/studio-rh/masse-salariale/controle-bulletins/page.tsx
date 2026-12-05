import { requireWorkspace } from "@/lib/workspace";
import { activeSync, configuredPayfitClient, getConnection } from "@/lib/connectors/sync";
import { fetchPayFitPayslip } from "@/lib/connectors/payfit/payslips";
import { getRcPayslipScan } from "@/lib/payroll/rc-payslips-store";
import { inspectRcPayslipFormat, RC_PARSER_VERSION, type RcPayslipFormat } from "@/lib/payroll/rc-payslip-parser";
import { sha256 } from "@/lib/crypto";
import { loadRhPayslipScan } from "@/lib/payroll/rh-payslips-store";
import { inspectRhPayslipFormat, type RhPayslipFormat } from "@/lib/payroll/rh-payslip-format";
import { currentCompanyId, withCompanyScope } from "@/db/workspace-scope";

export const dynamic = "force-dynamic";

export default async function ControleBulletinsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams?: Promise<{ source?: string | string[] }> }) {
  const { slug } = await params;
  const { workspace } = await requireWorkspace(slug, "editor");
  if ((await searchParams)?.source === "rh") {
    const company = await currentCompanyId(workspace.id);
    return withCompanyScope(workspace.id, company, () => rhControl(workspace.id));
  }
  const scan = await getRcPayslipScan(workspace.id);
  const source = await activeSync(workspace.id, "payfit");
  const unavailable = <section className="panel"><h1>Contrôle du format des bulletins</h1><p>Lecture indisponible ou remplacée. Relance la lecture des bulletins PayFit.</p></section>;
  if (!scan || source?.id !== scan.payrollSyncId) return unavailable;
  const selected = scan.records.filter((record) => (record.status === "identified" || record.status === "review") && record.pdfHash).slice(0, 5);
  const inspected: { month: string; storedParserVersion: string; format: RcPayslipFormat | null; state: string }[] = [];
  try {
    const { client, companyId } = await configuredPayfitClient(workspace.id);
    if (companyId !== scan.companyId) return unavailable;
    for (const record of selected) {
      try {
        const bytes = await fetchPayFitPayslip(client, companyId, record.collaboratorId, record.contractId, record.payslipId);
        if (sha256(Buffer.from(bytes)) !== record.pdfHash) {
          inspected.push({ month: record.month, storedParserVersion: record.parserVersion, format: null, state: "Bulletin modifié : nouvelle lecture nécessaire." });
          continue;
        }
        inspected.push({ month: record.month, storedParserVersion: record.parserVersion, format: await inspectRcPayslipFormat(bytes), state: "Empreinte vérifiée" });
      } catch {
        inspected.push({ month: record.month, storedParserVersion: record.parserVersion, format: null, state: "Bulletin indisponible pour ce contrôle." });
      }
    }
  } catch { return unavailable; }
  return <div className="page-stack" data-testid="rc-payslip-format-control">
    <section className="panel"><h1>Contrôle du format des bulletins</h1><p>Lecteur actuel : <code>{RC_PARSER_VERSION}</code></p><p>Vocabulaire fermé des entêtes, indemnités et contributions ; géométrie des colonnes uniquement. Aucun montant, taux ou texte individuel n’est affiché.</p></section>
    {!selected.length && <p>Aucun bulletin à vérifier dans la lecture courante.</p>}
    {inspected.map((item, index) => <section className="panel" key={index} data-testid="rc-payslip-format-result">
      <h2>Bulletin {index + 1} · {item.month}</h2>
      <p>Version enregistrée : <code>{item.storedParserVersion}</code> · {item.state}</p>
      {item.format && <pre style={{ overflowX: "auto", maxWidth: "100%" }} data-testid="rc-payslip-safe-format">{JSON.stringify(item.format, null, 2)}</pre>}
    </section>)}
  </div>;
}

async function rhControl(workspaceId: string) {
  const unavailable = <section className="panel"><h1>Contrôle du format des compléments</h1><p>Lecture indisponible ou remplacée. Relance la lecture des compléments des bulletins PayFit.</p></section>;
  const [scan, source, connection] = await Promise.all([loadRhPayslipScan(workspaceId), activeSync(workspaceId, "payfit"), getConnection(workspaceId, "payfit")]);
  const externalCompany = (source?.summary as { company?: { id?: unknown } } | undefined)?.company?.id;
  if (!scan || !["complete", "partial"].includes(scan.status) || source?.id !== scan.payrollSyncId || externalCompany !== scan.companyId || connection?.externalCompanyId !== scan.companyId) return unavailable;
  const credentialVersion = connection.updatedAt.toISOString();
  const seen = new Set<string>();
  const selected = [...scan.records].sort((a, b) => b.month.localeCompare(a.month)).filter(record => {
    if (!record.pdfHash || !scan.closedMonths.includes(record.month) || seen.has(record.collaboratorId)) return false;
    seen.add(record.collaboratorId); return true;
  }).slice(0, 3);
  const inspected: { month: string; format: RhPayslipFormat | null; state: string }[] = [];
  try {
    const { client, companyId } = await configuredPayfitClient(workspaceId);
    if (companyId !== scan.companyId) return unavailable;
    for (const record of selected) {
      try {
        const bytes = await fetchPayFitPayslip(client, companyId, record.collaboratorId, record.contractId, record.payslipId);
        if (sha256(Buffer.from(bytes)) !== record.pdfHash) { inspected.push({ month: record.month, format: null, state: "Bulletin modifié : nouvelle lecture nécessaire." }); continue; }
        inspected.push({ month: record.month, format: await inspectRhPayslipFormat(bytes), state: "Empreinte vérifiée" });
      } catch { inspected.push({ month: record.month, format: null, state: "Bulletin indisponible pour ce contrôle." }); }
    }
    const [latest, latestConnection] = await Promise.all([activeSync(workspaceId, "payfit"), getConnection(workspaceId, "payfit")]);
    if (latest?.id !== source.id || latestConnection?.externalCompanyId !== scan.companyId || latestConnection.updatedAt.toISOString() !== credentialVersion) return unavailable;
  } catch { return unavailable; }
  return <div className="page-stack" data-testid="rh-payslip-format-control">
    <section className="panel"><h1>Contrôle du format des compléments</h1><p>Vocabulaire fermé des compteurs et de l’ancienneté, géométrie des cellules uniquement. Aucun nom, montant, solde, date ou durée individuelle n’est affiché.</p></section>
    {!selected.length && <p>Aucun bulletin à vérifier dans la lecture courante.</p>}
    {inspected.map((item, index) => <section className="panel" key={index} data-testid="rh-payslip-format-result"><h2>Bulletin {index + 1} · {item.month}</h2><p>{item.state}</p>{item.format && <pre style={{ overflowX: "auto", maxWidth: "100%" }} data-testid="rh-payslip-safe-format">{JSON.stringify(item.format, null, 2)}</pre>}</section>)}
  </div>;
}
