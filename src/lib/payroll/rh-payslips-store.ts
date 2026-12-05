import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { sourceRecord, sourceSync, workspaceEvent, workspaceSetting } from '@/db/schema';
import { currentCompanyId, withCompanyScope, withWorkspace, type WorkspaceTransaction } from '@/db/workspace-scope';
import { activeSync, configuredPayfitClient, getConnection } from '@/lib/connectors/sync';
import { ProviderError } from '@/lib/connectors/http';
import { isMonth, monthRange } from '@/lib/connectors/months';
import { parseRhPayslipScan, parseRhPayslipEvidence, type RhPayslipScan, type RhPayslipEvidence } from './rh-payslips';
import { readRhCollaborator, reconcileRhPayslipEvidence } from './rh-payslips-reader';
import { RH_PAYSLIP_FIELDS } from './rh-payslip-parser';

const RUN = 'rh.payroll.rhPayslips.run';
const SNAPSHOT = 'rh.payroll.rhPayslips.snapshot';
const JOB = 'rh.payroll.rhPayslips.job';
const EVIDENCE = 'rh.payroll.rhPayslips.evidence';
const LEASE_MS = 120_000;
const MAX_RECORDS = 24_000;
const safeId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const jobSchema = z.object({
  scanId: z.string().uuid(), actorUserId: z.string().min(1).max(128), credentialVersion: z.string(),
  collaborators: z.array(safeId).max(1000), cursor: z.number().int().nonnegative().max(1000),
  worker: z.string().uuid().nullable(), leaseUntil: z.number().int().nonnegative(),
}).strict();
type Job = z.infer<typeof jobSchema>;
export class RhPayslipError extends Error {}

async function setting(tx: WorkspaceTransaction, key: string) {
  return (await tx.select({ value: workspaceSetting.value }).from(workspaceSetting).where(eq(workspaceSetting.key, key)).limit(1))[0]?.value;
}
async function put(tx: WorkspaceTransaction, workspaceId: string, actorUserId: string, key: string, value: unknown) {
  await tx.insert(workspaceSetting).values({ workspaceId, key, value, updatedBy: actorUserId, updatedAt: new Date() })
    .onConflictDoUpdate({ target: [workspaceSetting.workspaceId, workspaceSetting.companyId, workspaceSetting.key], set: { value, updatedBy: actorUserId, updatedAt: new Date() } });
}
async function lock(tx: WorkspaceTransaction, workspaceId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`rh-payslips:${workspaceId}:`}::text || current_setting('app.company_id', true), 0))`);
}

export async function loadRhPayslipScan(workspaceId: string): Promise<RhPayslipScan | null> {
  return withWorkspace(workspaceId, async tx => {
    const current = await setting(tx, RUN);
    // Un état récent illisible ne doit pas être masqué par un ancien résultat complet.
    return current === undefined ? parseRhPayslipScan(await setting(tx, SNAPSHOT)) : parseRhPayslipScan(current);
  });
}

const versionOf = (connection: Awaited<ReturnType<typeof getConnection>>) => connection?.updatedAt?.toISOString() ?? '';
const monthNow = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit' }).format(new Date());

/** Lecture RH auxiliaire : source de paie, scan RC, déclarations et scénarios restent indépendants. */
export async function startRhPayslipScan(workspaceId: string, actorUserId: string, from: string, to: string) {
  const companyId = await currentCompanyId(workspaceId);
  return withCompanyScope(workspaceId, companyId, () => startRhPayslipScanForCompany(workspaceId, companyId, actorUserId, from, to));
}

async function startRhPayslipScanForCompany(workspaceId: string, companyId: string, actorUserId: string, from: string, to: string) {
  if (!isMonth(from) || !isMonth(to) || from > to || to > monthNow() || monthRange(from, to).length > 24) throw new RhPayslipError('Choisis une période valide de 24 mois au plus, sans mois futur.');
  const [source, connection] = await Promise.all([activeSync(workspaceId, 'payfit'), getConnection(workspaceId, 'payfit')]);
  if (!source || !connection?.externalCompanyId) throw new RhPayslipError('Applique une lecture PayFit avant de lire les bulletins.');
  const configured = await configuredPayfitClient(workspaceId);
  const identity = await configured.client.introspect();
  if (identity.companyId !== configured.companyId || identity.companyId !== connection.externalCompanyId) throw new RhPayslipError('La société de la connexion PayFit a changé ; reconnecte la source.');
  const sourceCompany = (source.summary as { company?: { id?: string } }).company?.id;
  if (sourceCompany !== identity.companyId) throw new RhPayslipError('La société de la lecture de paie diffère de la connexion PayFit.');
  if (!identity.scopes.includes('contracts:payslips:read')) throw new RhPayslipError('Le droit PayFit contracts:payslips:read est nécessaire pour lire les bulletins.');
  const scan: RhPayslipScan = { version: 1, id: randomUUID(), payrollSyncId: source.id, companyId: identity.companyId, from, to, status: 'running', startedAt: new Date().toISOString(), finishedAt: null, closedMonths: [], unavailableMonths: [], totalCollaborators: 0, completedCollaborators: 0, checkedPayslips: 0, records: [], issues: [] };
  const job: Job = { scanId: scan.id, actorUserId, credentialVersion: versionOf(connection), collaborators: [], cursor: 0, worker: null, leaseUntil: 0 };
  await withWorkspace(workspaceId, async tx => {
    await lock(tx, workspaceId);
    const [latestSource, latestConnection] = await Promise.all([activeSync(workspaceId, 'payfit'), getConnection(workspaceId, 'payfit')]);
    if (latestSource?.id !== source.id || versionOf(latestConnection) !== job.credentialVersion || latestConnection?.externalCompanyId !== scan.companyId) throw new RhPayslipError('La source PayFit a changé pendant le lancement. Recharge la page.');
    const previous = parseRhPayslipScan(await setting(tx, RUN));
    if (previous?.status === 'running' && previous.payrollSyncId === scan.payrollSyncId) throw new RhPayslipError('Une lecture des bulletins est déjà en cours ; utilise Reprendre si elle a été interrompue.');
    await put(tx, workspaceId, actorUserId, RUN, scan);
    await put(tx, workspaceId, actorUserId, JOB, job);
    await tx.insert(workspaceEvent).values({ workspaceId, companyId: sql`current_setting('app.company_id', true)::uuid`, actorUserId, kind: 'setting.changed', detail: { key: 'rh.payroll.rhPayslips', operation: 'started' } });
  });
  // Le bail reste reprenable si la base est momentanément indisponible avant son acquisition.
  void runRhPayslipScan(workspaceId, scan.id, companyId).catch(() => {});
  return scan.id;
}

export async function resumeRhPayslipScan(workspaceId: string) {
  const companyId = await currentCompanyId(workspaceId);
  await withCompanyScope(workspaceId, companyId, async () => {
    const scan = await loadRhPayslipScan(workspaceId);
    if (!scan || scan.status !== 'running') throw new RhPayslipError('Aucune lecture interrompue à reprendre.');
    void runRhPayslipScan(workspaceId, scan.id, companyId).catch(() => {});
  });
}

const addIssue = (scan: RhPayslipScan, code: string) => {
  const found = scan.issues.find(issue => issue.code === code);
  if (found) found.count++; else scan.issues.push({ code, count: 1 });
};

async function acquire(workspaceId: string, scanId: string, worker: string) {
  return withWorkspace(workspaceId, async tx => {
    await lock(tx, workspaceId);
    const scan = parseRhPayslipScan(await setting(tx, RUN));
    const job = jobSchema.safeParse(await setting(tx, JOB));
    if (!scan || scan.id !== scanId || scan.status !== 'running' || !job.success || job.data.scanId !== scanId || job.data.leaseUntil > Date.now()) return null;
    job.data.worker = worker; job.data.leaseUntil = Date.now() + LEASE_MS;
    await put(tx, workspaceId, job.data.actorUserId, JOB, job.data);
    return { scan, job: job.data };
  });
}

async function checkpoint(workspaceId: string, scan: RhPayslipScan, job: Job, evidence?: RhPayslipEvidence[]) {
  if (!parseRhPayslipScan(scan)) throw new RhPayslipError('Résultat de lecture invalide ; aucune donnée RH appliquée.');
  await withWorkspace(workspaceId, async tx => {
    await lock(tx, workspaceId);
    const currentJob = jobSchema.safeParse(await setting(tx, JOB));
    if (!currentJob.success || currentJob.data.scanId !== scan.id || currentJob.data.worker !== job.worker) throw new RhPayslipError('Lecture reprise par un autre traitement.');
    job.leaseUntil = Date.now() + LEASE_MS;
    await put(tx, workspaceId, job.actorUserId, RUN, scan);
    await put(tx, workspaceId, job.actorUserId, JOB, job);
    if (evidence) {
      const registry = parseRhPayslipEvidence({ version: 1, companyId: scan.companyId, entries: evidence });
      if (!registry) throw new RhPayslipError('document-limit');
      await put(tx, workspaceId, job.actorUserId, EVIDENCE, registry);
    }
    if (scan.status === 'complete' || scan.status === 'partial') await put(tx, workspaceId, job.actorUserId, SNAPSHOT, scan);
  });
}

async function heartbeat(workspaceId: string, job: Job) {
  await withWorkspace(workspaceId, async tx => {
    await lock(tx, workspaceId);
    const current = jobSchema.safeParse(await setting(tx, JOB));
    if (!current.success || current.data.scanId !== job.scanId || current.data.worker !== job.worker) throw new RhPayslipError('Lecture reprise par un autre traitement.');
    job.leaseUntil = Date.now() + LEASE_MS;
    await put(tx, workspaceId, job.actorUserId, JOB, job);
  });
}

/** Curseur et bail persistés par collaborateur : une relance reprend le même scan sans ajouter de doublons. */
export async function runRhPayslipScan(workspaceId: string, scanId: string, companyId: string) {
  return withCompanyScope(workspaceId, companyId, () => runRhPayslipScanForCompany(workspaceId, scanId));
}

async function runRhPayslipScanForCompany(workspaceId: string, scanId: string) {
  const lease = await acquire(workspaceId, scanId, randomUUID());
  if (!lease) return;
  const { scan, job } = lease;
  try {
    const [source, connection] = await Promise.all([activeSync(workspaceId, 'payfit'), getConnection(workspaceId, 'payfit')]);
    if (source?.id !== scan.payrollSyncId || versionOf(connection) !== job.credentialVersion || connection?.externalCompanyId !== scan.companyId) throw new RhPayslipError('source-changed');
    const { client, companyId } = await configuredPayfitClient(workspaceId);
    if (companyId !== scan.companyId) throw new RhPayslipError('source-changed');
    const identity = await client.introspect();
    if (identity.companyId !== scan.companyId) throw new RhPayslipError('source-changed');
    if (!job.collaborators.length && job.cursor === 0) {
      scan.closedMonths = []; scan.unavailableMonths = [];
      for (const month of monthRange(scan.from, scan.to)) {
        try {
          const value = await client.get(`/companies/${scan.companyId}/payroll-status?date=${month.replace('-', '')}`) as { status?: unknown };
          if (value?.status === 'completed') scan.closedMonths.push(month);
          else if (value?.status !== 'not_completed') scan.unavailableMonths.push(month);
        } catch (error) {
          if (error instanceof ProviderError && ['key_rejected', 'scope_denied', 'rate_limited'].includes(error.code)) throw error;
          scan.unavailableMonths.push(month);
        }
        await checkpoint(workspaceId, scan, job);
      }
      const known = await withWorkspace(workspaceId, tx => tx.select({ collaboratorId: sql<string>`case when ${sourceRecord.collection} = 'collaborators' then ${sourceRecord.data}->>'id' else ${sourceRecord.data}->>'collaboratorId' end` })
        .from(sourceRecord).innerJoin(sourceSync, eq(sourceRecord.syncId, sourceSync.id))
        .where(and(eq(sourceSync.provider, 'payfit'), inArray(sourceSync.status, ['applied', 'superseded']), sql`${sourceSync.summary}->'company'->>'id' = ${scan.companyId}`, inArray(sourceRecord.collection, ['collaborators', 'contracts']))));
      const ids = new Set(known.map(row => row.collaboratorId).filter(id => safeId.safeParse(id).success));
      try {
        const current = await client.paginate(scan.companyId, 'collaborators', 'collaborators', item => {
          const id = safeId.safeParse(item.id); if (!id.success) throw new ProviderError('invalid_response', 'identifiant collaborateur'); return id.data;
        });
        for (const item of current) if (safeId.safeParse(item.id).success) ids.add(item.id as string);
      } catch (error) {
        if (error instanceof ProviderError && ['key_rejected', 'scope_denied', 'rate_limited'].includes(error.code)) throw error;
        addIssue(scan, 'collaborators-unavailable');
      }
      if (!ids.size || ids.size > 1000 || !scan.closedMonths.length) throw new RhPayslipError('scope-unavailable');
      job.collaborators = [...ids].sort(); scan.totalCollaborators = ids.size;
      await checkpoint(workspaceId, scan, job);
    }
    for (; job.cursor < job.collaborators.length;) {
      try {
        const result = await readRhCollaborator(client, scan.companyId, job.collaborators[job.cursor], scan.closedMonths, undefined, () => heartbeat(workspaceId, job));
        if (scan.records.length + result.records.length > MAX_RECORDS) throw new RhPayslipError('document-limit');
        const candidate = parseRhPayslipScan({ ...scan, records: [...scan.records, ...result.records], checkedPayslips: scan.checkedPayslips + result.checkedPayslips });
        if (!candidate) { addIssue(scan, 'invalid-extraction'); }
        else { scan.records = candidate.records; scan.checkedPayslips = candidate.checkedPayslips; }
      } catch (error) {
        if (error instanceof RhPayslipError || error instanceof ProviderError && ['key_rejected', 'scope_denied', 'rate_limited'].includes(error.code)) throw error;
        addIssue(scan, error instanceof ProviderError ? `payslip-list-${error.code.replace(/_/g, '-')}` : 'payslip-list-unavailable');
      }
      job.cursor++; scan.completedCollaborators = job.cursor;
      await checkpoint(workspaceId, scan, job);
    }
    const [latest, credential] = await Promise.all([activeSync(workspaceId, 'payfit'), getConnection(workspaceId, 'payfit')]);
    if (latest?.id !== scan.payrollSyncId || versionOf(credential) !== job.credentialVersion || credential?.externalCompanyId !== scan.companyId) throw new RhPayslipError('source-changed');
    const rawEvidence = await withWorkspace(workspaceId, tx => setting(tx, EVIDENCE));
    const previous = rawEvidence === undefined ? { version: 1 as const, companyId: scan.companyId, entries: [] } : parseRhPayslipEvidence(rawEvidence);
    if (!previous || previous.companyId !== scan.companyId) throw new RhPayslipError('evidence-unavailable');
    const reconciled = reconcileRhPayslipEvidence(scan.records, previous.entries);
    if (reconciled.evidence.length > MAX_RECORDS) throw new RhPayslipError('document-limit');
    scan.records = reconciled.records;
    if (!scan.checkedPayslips) addIssue(scan, 'no-payslips');
    scan.status = scan.unavailableMonths.length || scan.issues.length || scan.records.some(row => RH_PAYSLIP_FIELDS.some(field => row.fields[field].status === 'review') || Object.values(row.counters ?? {}).some(value => value.status === 'review') || row.seniorityDuration?.status === 'review') ? 'partial' : 'complete';
    scan.finishedAt = new Date().toISOString();
    await checkpoint(workspaceId, scan, job, reconciled.evidence);
    await withWorkspace(workspaceId, tx => tx.insert(workspaceEvent).values({ workspaceId, companyId: sql`current_setting('app.company_id', true)::uuid`, actorUserId: job.actorUserId, kind: 'setting.changed', detail: { key: 'rh.payroll.rhPayslips', operation: 'finished', status: scan.status, count: scan.checkedPayslips } }));
  } catch (error) {
    scan.status = 'failed'; scan.finishedAt = new Date().toISOString();
    addIssue(scan, error instanceof ProviderError ? error.code.replace(/_/g, '-') : error instanceof RhPayslipError && ['source-changed', 'scope-unavailable', 'document-limit'].includes(error.message) ? error.message : 'read-failed');
    // Ne jamais journaliser le texte PDF, la réponse fournisseur ou le message d’une bibliothèque PDF.
    await checkpoint(workspaceId, scan, job).catch(() => {});
  }
}
