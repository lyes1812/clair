import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ active: vi.fn(), stored: vi.fn(), scope: vi.fn(), records: [] as { collection: string; key: string; data: Record<string, unknown> }[] }));
vi.mock("@/lib/connectors/sync", () => ({ activeSync: (...args: unknown[]) => m.active(...args) }));
vi.mock("@/lib/rh/payfit-insights-store", () => ({ loadStoredPayfitInsights: (...args: unknown[]) => m.stored(...args) }));
vi.mock("@/db/workspace-scope", () => ({ withWorkspace: async (workspace: string, run: (tx: unknown) => unknown) => { m.scope(workspace); const query = { from: () => query, where: () => query, orderBy: async () => m.records }; return run({ select: () => query }); } }));
import { buildPayfitInsights, loadPayfitInsights, parsePayfitInsightSnapshot, payfitInsightBirthDates, type PayfitInsightRecord } from "@/lib/rh/payfit-insights";

const SYNC = "10000000-0000-4000-8000-000000000001", OLD = "10000000-0000-4000-8000-000000000002";
const person = (extra: Record<string, unknown> = {}) => ({ collection: "collaborators", key: "P1", data: { id: "P1", birthDate: "1988-06-01", gender: "female", insightIssues: [], ...extra } });
const contract = (extra: Record<string, unknown> = {}) => ({ collection: "contracts", key: "C1", data: { contractId: "C1", collaboratorId: "P1", probationEndDate: "2026-05-15", motifRuptureDeContratDsn: "031", statutConventionnelDsn: "04", idcc: "9999", insightIssues: [], ...extra } });
const snapshot = (records: PayfitInsightRecord[] = [person(), contract()]) => {
  const result = buildPayfitInsights({ syncId: SYNC, readAt: "2026-12-04T10:00:00Z", companyId: "company-a", records });
  if (result.kind !== "value") throw new Error("Photographie fictive attendue");
  return result;
};
beforeEach(() => { vi.clearAllMocks(); m.records = [person(), contract()]; m.active.mockResolvedValue({ id: SYNC, startedAt: new Date("2026-10-31T10:00:00Z"), summary: { company: { id: "company-a" } } }); m.stored.mockResolvedValue({ version: 1, revision: 0, snapshot: null }); });

describe("Champs PayFit complémentaires : minimisation et qualité", () => {
  it("garde seulement les champs utiles et distingue l’ancien format d’un champ nouveau nul", () => {
    const result = snapshot([person({ firstName: "NOM_FICTIF_SECRET", ssn: "NIR_FICTIF_SECRET", address: "ADRESSE_FICTIVE_SECRETE" }), contract()]);
    expect(result.collaborators[0]).toMatchObject({ gender: "female", birthDate: "1988-06-01", fieldsRead: { gender: true, birthDate: true } });
    expect(JSON.stringify(result)).not.toContain("SECRET");
    const legacy = snapshot([{ collection: "collaborators", key: "P1", data: { id: "P1" } }, { collection: "contracts", key: "C1", data: { contractId: "C1", collaboratorId: "P1" } }]);
    expect(legacy.collaborators[0]).toMatchObject({ birthDate: null, gender: null, fieldsRead: { birthDate: false, gender: false } });
    expect(snapshot([person({ birthDate: null, gender: null }), contract()]).collaborators[0].fieldsRead).toEqual({ birthDate: true, gender: true });
  });
  it("ne transforme jamais une valeur optionnelle invalide en valeur exploitable ni en texte libre", () => {
    const result = snapshot([person({ gender: "GENRE_FICTIF_SECRET", birthDate: "2026-02-30" }), contract({ statutConventionnelDsn: "99", idcc: "NOM_FICTIF_SECRET", probationEndDate: "hier", motifRuptureDeContratDsn: "faute" })]);
    expect(result.collaborators[0]).toMatchObject({ birthDate: null, gender: null, insightIssues: ["birthDate", "gender"] });
    expect(result.contracts[0]).toMatchObject({ statutConventionnelDsn: null, idcc: null, probationEndDate: null, motifRuptureDeContratDsn: null });
    expect(JSON.stringify(result)).not.toContain("SECRET");
    expect(parsePayfitInsightSnapshot(result)).not.toBeNull();
  });
  it.each(["personne", "contrat"])("refuse les identifiants %s ambigus au lieu de choisir la dernière ligne", type => {
    const duplicate = type === "personne" ? person() : contract();
    expect(buildPayfitInsights({ syncId: SYNC, readAt: "2026-12-04T10:00:00Z", companyId: "company-a", records: [person(), contract(), duplicate] }).kind).toBe("nd");
  });
  it("valide strictement tous les niveaux du snapshot auxiliaire et les métadonnées de qualité", () => {
    const good = snapshot(); expect(parsePayfitInsightSnapshot(good)).toEqual(good);
    for (const bad of [
      { ...good, unknown: "secret" }, { ...good, syncId: "not-a-uuid" }, { ...good, readAt: "hier" },
      { ...good, collaborators: [{ ...good.collaborators[0], name: "secret" }] },
      { ...good, collaborators: [{ ...good.collaborators[0], fieldsRead: { ...good.collaborators[0].fieldsRead, gender: false } }] },
      { ...good, collaborators: [{ ...good.collaborators[0], insightIssues: ["gender"] }] },
      { ...good, contracts: [{ ...good.contracts[0], insightIssues: ["idcc", "idcc"] }] },
      { ...good, contracts: [good.contracts[0], good.contracts[0]] },
    ]) expect(parsePayfitInsightSnapshot(bad)).toBeNull();
  });
  it("n’applique les dates de naissance qu’aux identifiants PayFit exacts, jamais par nom ou clé DSN", () => {
    const persons = [{ personKey: "payfit:P1", externalId: "P1" }, { personKey: "dsn:P1", externalId: "P1" }, { personKey: "payfit:P2", externalId: "P2" }];
    expect([...payfitInsightBirthDates(snapshot(), persons)]).toEqual([["payfit:P1", "1988-06-01"]]);
    expect(payfitInsightBirthDates(snapshot(), [persons[0], persons[0]]).size).toBe(0);
    expect([...payfitInsightBirthDates(snapshot(), persons.slice(0, 1))]).toEqual([["payfit:P1", "1988-06-01"]]);
    expect(payfitInsightBirthDates({ kind: "nd", reason: "Fictif" }, persons).size).toBe(0);
  });
});

describe("Chargement société / lecture PayFit", () => {
  it("préfère la lecture auxiliaire liée à la même paie et à la même société, sans relire le journal", async () => {
    const auxiliary = snapshot(); m.stored.mockResolvedValue({ version: 1, revision: 1, snapshot: auxiliary });
    expect(await loadPayfitInsights("workspace-a", SYNC)).toEqual(auxiliary);
    expect(m.stored).toHaveBeenCalledWith("workspace-a"); expect(m.scope).not.toHaveBeenCalled(); expect(m.active).toHaveBeenCalledTimes(2);
  });
  it.each(["ancienne-lecture", "autre-societe"])("ignore un auxiliaire %s et relit seulement les enregistrements actifs de la société", async variant => {
    m.stored.mockResolvedValue({ version: 1, revision: 1, snapshot: { ...snapshot(), ...(variant === "ancienne-lecture" ? { syncId: OLD } : { companyId: "company-b" }) } });
    const result = await loadPayfitInsights("workspace-a", SYNC);
    expect(result.kind).toBe("value"); if (result.kind !== "value") throw new Error("Valeur attendue");
    expect(result.readAt).toBe("2026-10-31T10:00:00.000Z"); expect(result.companyId).toBe("company-a"); expect(m.scope).toHaveBeenCalledWith("workspace-a");
  });
  it("refuse une autre lecture avant de lire les données et refuse un changement pendant la requête", async () => {
    expect((await loadPayfitInsights("workspace-a", OLD)).kind).toBe("nd"); expect(m.stored).not.toHaveBeenCalled(); expect(m.scope).not.toHaveBeenCalled();
    m.active.mockResolvedValueOnce({ id: SYNC, startedAt: new Date(), summary: {} }).mockResolvedValueOnce({ id: OLD });
    expect((await loadPayfitInsights("workspace-a", SYNC)).kind).toBe("nd");
  });
  it("ne masque pas un dossier auxiliaire illisible avec une ancienne photographie", async () => {
    m.stored.mockRejectedValue(new Error("Corruption fictive"));
    await expect(loadPayfitInsights("workspace-a", SYNC)).rejects.toThrow("Corruption fictive"); expect(m.scope).not.toHaveBeenCalled();
  });
});
