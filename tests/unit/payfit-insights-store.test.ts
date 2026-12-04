import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildPayfitInsights, type PayfitInsightSnapshot } from "@/lib/rh/payfit-insights";
const A = "00000000-0000-4000-8000-000000000001", B = "00000000-0000-4000-8000-000000000002";
const S = "00000000-0000-4000-8000-000000000011", T = "00000000-0000-4000-8000-000000000012";
const m = vi.hoisted(() => ({ selected: "", scoped: "", documents: new Map<string, unknown>(), sources: new Map<string, unknown>(), connections: new Map<string, unknown>(), load: vi.fn(), save: vi.fn(), active: vi.fn(), connection: vi.fn(), configured: vi.fn(), introspect: vi.fn(), paginate: vi.fn(), apply: vi.fn(), start: vi.fn() }));
vi.mock("@/db/workspace-scope", () => ({ currentCompanyId: async () => m.selected, withCompanyScope: async (_w: string, company: string, fn: () => Promise<unknown>) => { const previous = m.scoped; m.scoped = company; try { return await fn(); } finally { m.scoped = previous; } } }));
vi.mock("@/lib/connectors/sync", () => ({ activeSync: (...args: unknown[]) => m.active(...args), getConnection: (...args: unknown[]) => m.connection(...args), configuredPayfitClient: (...args: unknown[]) => m.configured(...args), applySync: (...args: unknown[]) => m.apply(...args), startSync: (...args: unknown[]) => m.start(...args) }));
vi.mock("@/lib/reporting/company-document-store", () => ({ CompanyDocumentError: class extends Error {}, loadCompanyDocument: (...args: unknown[]) => m.load(...args), saveCompanyDocument: (...args: unknown[]) => m.save(...args) }));
import { CompanyDocumentError, emptyPayfitInsights, loadStoredPayfitInsights, parsePayfitInsightsDocument, payfitInsightsAvailability, PAYFIT_INSIGHTS_KEY, refreshStoredPayfitInsights, type PayfitInsightsDocument } from "@/lib/rh/payfit-insights-store";

const source = (company = "fictif-payfit-a", sync = S) => ({ id: sync, summary: { company: { id: company } } });
const connection = (company = "fictif-payfit-a", id = A) => ({ id, externalCompanyId: company, updatedAt: new Date("2026-12-01T10:00:00Z") });
const rawPeople = () => [{ id: "fictif-person", firstName: "PRENOM_FICTIF_NE_PAS_STOCKER", socialSecurityNumber: "NIR_FICTIF_NE_PAS_STOCKER", address: "ADRESSE_FICTIVE_NE_PAS_STOCKER", birthDate: "1984-05-12", gender: "female" }];
const rawContracts = () => [{ contractId: "fictif-contract", collaboratorId: "fictif-person", startDate: "2026-02-15", probationEndDate: "2026-05-15", motifRuptureDeContratDsn: "031", statutConventionnelDsn: "04", idcc: "9999", fullTimeEquivalent: 1 }];
const snapshot = (): PayfitInsightSnapshot => {
  const built = buildPayfitInsights({ syncId: S, readAt: "2026-12-04T10:00:00Z", companyId: "fictif-payfit-a", records: [
    { collection: "collaborators", key: "fictif-person", data: { id: "fictif-person", birthDate: "1984-05-12", gender: "female" } },
    { collection: "contracts", key: "fictif-contract", data: { contractId: "fictif-contract", collaboratorId: "fictif-person", probationEndDate: "2026-05-15", motifRuptureDeContratDsn: "031", statutConventionnelDsn: "04", idcc: "9999" } },
  ] });
  if (built.kind !== "value") throw new Error("Fixture invalide");
  return built;
};
const doc = (): PayfitInsightsDocument => ({ version: 1, revision: 0, snapshot: snapshot() });

beforeEach(() => {
  vi.clearAllMocks(); m.selected = A; m.scoped = ""; m.documents.clear(); m.sources.clear(); m.connections.clear();
  m.sources.set(A, source()); m.sources.set(B, source("fictif-payfit-b", T)); m.connections.set(A, connection()); m.connections.set(B, connection("fictif-payfit-b", B));
  m.active.mockImplementation(async () => m.sources.get(m.scoped || m.selected) ?? null);
  m.connection.mockImplementation(async () => m.connections.get(m.scoped || m.selected) ?? null);
  m.introspect.mockResolvedValue({ companyId: "fictif-payfit-a", scopes: ["collaborators:read", "contracts:read"] });
  m.paginate.mockImplementation(async (_company: string, path: string) => path === "collaborators" ? rawPeople() : rawContracts());
  m.configured.mockResolvedValue({ companyId: "fictif-payfit-a", client: { introspect: m.introspect, paginate: m.paginate } });
  m.load.mockImplementation(async (_w, _key, parse, empty) => { const value = m.documents.get(m.scoped || m.selected); if (value === undefined) return empty(); const parsed = parse(value); if (!parsed) throw new CompanyDocumentError("Dossier illisible."); return parsed; });
  m.save.mockImplementation(async (_w, _actor, _key, expected, next, parse) => {
    const company = m.scoped || m.selected;
    const current = m.documents.get(company) as PayfitInsightsDocument | undefined;
    if ((current?.revision ?? 0) !== expected) throw new CompanyDocumentError("Le dossier a changé.");
    if (!parse(next)) throw new CompanyDocumentError("Dossier invalide.");
    m.documents.set(company, { ...next, revision: expected + 1 }); return expected + 1;
  });
});

describe("Lecture RH auxiliaire : dossier minimal strict", () => {
  it("accepte le dossier vide ou une photographie minimale validée", () => { expect(parsePayfitInsightsDocument(emptyPayfitInsights())).toEqual(emptyPayfitInsights()); expect(parsePayfitInsightsDocument(doc())).toEqual(doc()); });
  it.each([-1, .5, Number.MAX_SAFE_INTEGER])("refuse une révision invalide %s", revision => { expect(parsePayfitInsightsDocument({ ...doc(), revision })).toBeNull(); });
  it("rejette champs inconnus, identifiants ambigus et métadonnées invalides sans les nettoyer silencieusement", () => {
    expect(parsePayfitInsightsDocument({ ...doc(), secret: "FICTIF" })).toBeNull();
    expect(parsePayfitInsightsDocument({ ...doc(), snapshot: { ...snapshot(), name: "NOM_FICTIF" } })).toBeNull();
    expect(parsePayfitInsightsDocument({ ...doc(), snapshot: { ...snapshot(), collaborators: [{ ...snapshot().collaborators[0], bankAccount: "BANQUE_FICTIVE" }] } })).toBeNull();
    expect(parsePayfitInsightsDocument({ ...doc(), snapshot: { ...snapshot(), collaborators: [snapshot().collaborators[0], snapshot().collaborators[0]] } })).toBeNull();
    for (const change of [{ syncId: "pas-uuid" }, { readAt: "demain" }, { companyId: null }]) expect(parsePayfitInsightsDocument({ ...doc(), snapshot: { ...snapshot(), ...change } })).toBeNull();
    expect(parsePayfitInsightsDocument({ version: 1, revision: 0 })).toBeNull();
  });
  it("borne chaque collection à dix mille objets", () => {
    const collaborators = Array.from({ length: 10_001 }, (_, n) => ({ ...snapshot().collaborators[0], id: `fictif-person-${n}` }));
    expect(parsePayfitInsightsDocument({ ...doc(), snapshot: { ...snapshot(), collaborators } })).toBeNull();
    const contracts = Array.from({ length: 10_001 }, (_, n) => ({ ...snapshot().contracts[0], contractId: `fictif-contract-${n}` }));
    expect(parsePayfitInsightsDocument({ ...doc(), snapshot: { ...snapshot(), contracts } })).toBeNull();
  });
  it("charge uniquement le dossier de la société sélectionnée et refuse un dossier illisible", async () => {
    m.documents.set(A, doc()); expect((await loadStoredPayfitInsights("w-fictif")).snapshot?.companyId).toBe("fictif-payfit-a");
    m.selected = B; expect(await loadStoredPayfitInsights("w-fictif")).toEqual(emptyPayfitInsights());
    m.documents.set(B, { version: 1, revision: 0, snapshot: { secret: "FICTIF" } }); await expect(loadStoredPayfitInsights("w-fictif")).rejects.toThrow("illisible");
  });
});

describe("Lecture RH auxiliaire : société, lecture active et concurrence", () => {
  it("ne lit que deux collections GET, stocke seulement les champs minimisés et conserve la référence de paie", async () => {
    const original = structuredClone(m.sources.get(A));
    const out = await refreshStoredPayfitInsights("w-fictif", "acteur-fictif", 0);
    expect(out.revision).toBe(1); expect(out.snapshot).toMatchObject({ syncId: S, companyId: "fictif-payfit-a" });
    expect(m.paginate.mock.calls.map(args => args[1])).toEqual(["collaborators", "contracts-fr"]);
    expect(m.paginate.mock.calls[1][4]).toEqual({ includeInProgressContracts: "true" });
    expect(JSON.stringify(out)).not.toMatch(/PRENOM_FICTIF|NIR_FICTIF|ADRESSE_FICTIVE|firstName|socialSecurityNumber|fullTimeEquivalent|ledger/);
    expect(m.sources.get(A)).toEqual(original); expect(m.apply).not.toHaveBeenCalled(); expect(m.start).not.toHaveBeenCalled();
    expect(m.save.mock.calls[0][2]).toBe(PAYFIT_INSIGHTS_KEY);
    expect(m.save.mock.calls[0][6]).toEqual({ operation: "payfit-insights-read", itemCount: 2 });
    expect(payfitInsightsAvailability(out.snapshot!).every(row => row.available <= row.total)).toBe(true);
  });
  it("capture la société avant le réseau même si un autre onglet change sa sélection", async () => {
    m.paginate.mockImplementation(async (_company, path) => { m.selected = B; return path === "collaborators" ? rawPeople() : rawContracts(); });
    await refreshStoredPayfitInsights("w-fictif", "acteur-fictif", 0);
    expect(m.documents.has(A)).toBe(true); expect(m.documents.has(B)).toBe(false);
    expect(m.paginate.mock.calls.every(args => args[0] === "fictif-payfit-a")).toBe(true);
  });
  it("refuse les droits manquants avant tout GET complémentaire", async () => {
    m.introspect.mockResolvedValue({ companyId: "fictif-payfit-a", scopes: ["accounting:read"] });
    await expect(refreshStoredPayfitInsights("w-fictif", "acteur-fictif", 0)).rejects.toThrow(/droits/);
    expect(m.paginate).not.toHaveBeenCalled(); expect(m.save).not.toHaveBeenCalled();
  });
  it.each(["source", "connection", "configured", "identity"])("refuse un désaccord de société dans %s", async part => {
    if (part === "source") m.sources.set(A, source("fictif-payfit-b"));
    if (part === "connection") m.connections.set(A, connection("fictif-payfit-b"));
    if (part === "configured") m.configured.mockResolvedValue({ companyId: "fictif-payfit-b", client: { introspect: m.introspect, paginate: m.paginate } });
    if (part === "identity") m.introspect.mockResolvedValue({ companyId: "fictif-payfit-b", scopes: ["collaborators:read", "contracts:read"] });
    await expect(refreshStoredPayfitInsights("w-fictif", "acteur-fictif", 0)).rejects.toThrow(/société/);
    expect(m.paginate).not.toHaveBeenCalled(); expect(m.save).not.toHaveBeenCalled();
  });
  it("refuse une paie ou une connexion changée pendant la lecture sans remplacer l’ancien dossier", async () => {
    m.documents.set(A, doc());
    m.paginate.mockImplementation(async (_company, path) => { if (path === "contracts-fr") m.sources.set(A, source("fictif-payfit-a", T)); return path === "collaborators" ? rawPeople() : rawContracts(); });
    await expect(refreshStoredPayfitInsights("w-fictif", "acteur-fictif", 0)).rejects.toThrow(/changé/);
    expect(m.save).not.toHaveBeenCalled(); expect(m.documents.get(A)).toEqual(doc());
  });
  it("refuse une reconnexion intervenue pendant les deux GET", async () => {
    m.connection.mockResolvedValueOnce(connection()).mockResolvedValueOnce({ ...connection(), updatedAt: new Date("2026-12-04T12:00:00Z") });
    await expect(refreshStoredPayfitInsights("w-fictif", "acteur-fictif", 0)).rejects.toThrow(/changé/); expect(m.save).not.toHaveBeenCalled();
  });
  it("refuse un ancien formulaire avant les appels API et une collision CAS après les appels", async () => {
    m.documents.set(A, { ...doc(), revision: 2 });
    await expect(refreshStoredPayfitInsights("w-fictif", "acteur-fictif", 0)).rejects.toThrow(/onglet/); expect(m.introspect).not.toHaveBeenCalled();
    m.documents.clear(); m.save.mockRejectedValue(new CompanyDocumentError("Le dossier a changé."));
    await expect(refreshStoredPayfitInsights("w-fictif", "acteur-fictif", 0)).rejects.toThrow(/changé/); expect(m.documents.size).toBe(0);
  });
  it("une réponse ambiguë, une absence de source ou une panne ne modifie aucun dossier", async () => {
    m.sources.delete(A); await expect(refreshStoredPayfitInsights("w-fictif", "acteur-fictif", 0)).rejects.toThrow(/première|d’abord/); expect(m.configured).not.toHaveBeenCalled();
    m.sources.set(A, source()); m.paginate.mockRejectedValue(new Error("PANNE_FICTIVE"));
    await expect(refreshStoredPayfitInsights("w-fictif", "acteur-fictif", 0)).rejects.toThrow(); expect(m.save).not.toHaveBeenCalled();
    m.paginate.mockImplementation(async (_company, path) => path === "collaborators" ? [rawPeople()[0], rawPeople()[0]] : rawContracts());
    await expect(refreshStoredPayfitInsights("w-fictif", "acteur-fictif", 0)).rejects.toThrow(/ambigu/); expect(m.save).not.toHaveBeenCalled();
  });
});
