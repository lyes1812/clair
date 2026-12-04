import { beforeEach, describe, expect, it, vi } from "vitest";
import { complementSheets } from "@/lib/croisee/complements-model";
import type { ContractDraft, PersonDraft } from "@/lib/rh/referential/types";
import type { EventRow } from "@/lib/rh/headcount";
import type { PayfitInsightContract, PayfitInsightSnapshot } from "@/lib/rh/payfit-insights";
import type { CroiseeContext } from "@/app/e/[slug]/studio-rh/masse-salariale/croisee/context";
const m = vi.hoisted(() => ({ load: vi.fn(), headcount: vi.fn(), movements: vi.fn() }));
vi.mock("@/lib/rh/payfit-insights", () => ({ loadPayfitInsights: (...args: unknown[]) => m.load(...args) }));
vi.mock("@/lib/rh/headcount", () => ({ headcountAt: (...args: unknown[]) => m.headcount(...args), movements: (...args: unknown[]) => m.movements(...args) }));
import { buildCroiseePayfitTables, loadCroiseePayfitTables, PAYFIT_CONVENTIONAL_STATUS_LABELS } from "@/app/e/[slug]/studio-rh/masse-salariale/croisee/CroiseePayfit-data";

const SYNC = "10000000-0000-4000-8000-000000000001";
const person = (key: string) => ({ personKey: `payfit:${key}`, externalId: key, familyName: "NOM_FICTIF_SECRET", givenNames: "PRENOM_FICTIF_SECRET" }) as PersonDraft;
const contract = (key: string, personKey: string | null) => ({ contractKey: `payfit:${key}`, externalId: key, personKey: personKey ? `payfit:${personKey}` : null, nature: "01" }) as ContractDraft;
const sourceContract = (key: string, personKey: string, patch: Partial<PayfitInsightContract> = {}): PayfitInsightContract => ({ contractId: key, collaboratorId: personKey, probationEndDate: "2026-05-15", motifRuptureDeContratDsn: "031", statutConventionnelDsn: "04", idcc: "9999", fieldsRead: { probationEndDate: true, motifRuptureDeContratDsn: true, statutConventionnelDsn: true, idcc: true }, insightIssues: [], ...patch });
const snapshot = (): PayfitInsightSnapshot => ({ kind: "value", syncId: SYNC, readAt: "2026-12-04T10:00:00Z", companyId: "fictif-a", collaborators: ["P1", "P2", "P3", "P4"].map((id, i) => ({ id, birthDate: "1988-06-01", gender: (["female", "male", "other", null] as const)[i], fieldsRead: { birthDate: true, gender: true }, insightIssues: [] })), contracts: [sourceContract("C1", "P1", { statutConventionnelDsn: "03" }), sourceContract("C2", "P2"), sourceContract("C3", "P3", { statutConventionnelDsn: "07" }), sourceContract("C4", "P4", { statutConventionnelDsn: null, probationEndDate: null }), sourceContract("C5", "P1", { statutConventionnelDsn: "03" })] });
const input = (): Parameters<typeof buildCroiseePayfitTables>[0] => ({ snapshot: snapshot(), persons: ["P1", "P2", "P3", "P4"].map(person), currentContracts: [contract("C1", "P1"), contract("C2", "P2"), contract("C3", "P3"), contract("C4", "P4"), contract("C5", "P1")], exits: [], allExits: [], referenceDate: "2026-10-31", periodLabel: "2026-01 → 2026-10", exitsReason: null, canEdit: true, threshold: 5 });
const exit = (c: ContractDraft, month = "2026-05", inScope = true) => ({ contract: c, person: null, inScope, event: { kind: "exit", date: `${month}-31`, month, contractKey: c.contractKey } }) as EventRow;

describe("Croisée : informations PayFit sourcées et datées", () => {
  it("déduplique les personnes, conserve les contrats multiples et ne confond pas cadre dirigeant et autres cadres", () => {
    const tables = buildCroiseePayfitTables(input());
    expect(tables.find(t => t.id === "payfit-sexe")!.rows).toEqual([["Femmes", 1], ["Hommes", 1], ["Autre valeur déclarée", 1], ["Non renseigné dans la source", 1], ["Total des personnes rattachées", 4]]);
    const status = tables.find(t => t.id === "payfit-statut-conventionnel")!;
    expect(status.rows).toContainEqual(["03 · Cadre dirigeant", 2]);
    expect(status.rows).toContainEqual([`04 · ${PAYFIT_CONVENTIONAL_STATUS_LABELS["04"]}`, 1]);
    expect(status.rows).toContainEqual(["Total des contrats présents", 5]);
    expect(status.definition).toContain("distinct de la PCS-ESE");
    expect(status.definition).toContain("ne désigne pas tous les cadres");
  });
  it("sépare la date de population de la date des caractéristiques et n’affirme aucun historique ni convention applicable", () => {
    const tables = buildCroiseePayfitTables(input());
    expect(tables[0].definition).toContain("présents au 2026-10-31"); expect(tables[0].definition).toContain("PayFit le 2026-12-04");
    expect(tables[0].definition).toContain("ne sont pas présentées comme leur valeur historique"); expect(tables[0].sourceDate).toBe("2026-12-04");
    const idcc = tables.find(t => t.id === "payfit-idcc")!; expect(idcc.rows).toContainEqual(["IDCC 9999", 5]); expect(idcc.definition).toContain("Aucun intitulé, champ d’application ni règle conventionnelle");
    const probation = tables.find(t => t.id === "payfit-essai")!; expect(probation.rows).toEqual([["2026-05", 4], ["Date non renseignée", 1]]); expect(probation.definition).toContain("ne prouvent ni un renouvellement");
  });
  it("rend les anciennes lectures explicitement à synchroniser au lieu de créer des zéros", () => {
    const x = input(); x.snapshot.collaborators.forEach(p => { p.fieldsRead.gender = false; p.gender = null; }); x.snapshot.contracts.forEach(c => { c.fieldsRead = { probationEndDate: false, statutConventionnelDsn: false, motifRuptureDeContratDsn: false, idcc: false }; c.statutConventionnelDsn = c.idcc = c.probationEndDate = null; });
    const tables = buildCroiseePayfitTables(x);
    for (const id of ["payfit-sexe", "payfit-statut-conventionnel", "payfit-idcc", "payfit-essai"]) { expect(tables.find(t => t.id === id)!.rows).toEqual([]); expect(tables.find(t => t.id === id)!.reason).toContain("Compléter les données RH"); }
  });
  it("masque toute répartition lorsque l’un de ses groupes est petit, y compris les inconnus et contrats multiples d’une seule personne", () => {
    const x = input(); x.canEdit = false; x.threshold = 2;
    const tables = buildCroiseePayfitTables(x);
    for (const id of ["payfit-sexe", "payfit-statut-conventionnel", "payfit-essai"]) { expect(tables.find(t => t.id === id)!.rows).toEqual([]); expect(tables.find(t => t.id === id)!.reason).toContain("déduire"); }
    const sheets = complementSheets([], tables, false, 2, new Map());
    expect(JSON.stringify(sheets)).not.toContain("NOM_FICTIF_SECRET"); expect(JSON.stringify(sheets)).not.toContain("1988-06-01"); expect(JSON.stringify(sheets)).not.toContain("payfit:C1");
  });
  it("masque les motifs avant le filtre temporel pour interdire la déduction d’un petit mois depuis un cumul", () => {
    const x = input(); x.canEdit = false; x.threshold = 5; x.snapshot.contracts = [];
    const rows = Array.from({ length: 6 }, (_, i) => { const key = `EXIT${i}`; x.snapshot.contracts.push(sourceContract(key, key)); return exit(contract(key, key)); });
    x.exits = rows.slice(0, 5); x.allExits = [...x.exits, { ...rows[5], event: { ...rows[5].event, month: "2026-04", date: "2026-04-30" } }];
    const result = buildCroiseePayfitTables(x).find(t => t.id === "payfit-motifs-sortie")!;
    expect(result.rows).toEqual([]); expect(result.reason).toContain("un autre mois");
  });
  it("conserve une couverture incomplète en n.d. et ne déduit jamais le motif à partir d’une RC", () => {
    const x = input(); x.exits = [exit(x.currentContracts[0])]; x.allExits = x.exits; x.snapshot.contracts[0].motifRuptureDeContratDsn = null;
    let result = buildCroiseePayfitTables(x).find(t => t.id === "payfit-motifs-sortie")!;
    expect(result.rows).toEqual([["Motif non renseigné", 1]]);
    x.exitsReason = "Mouvements incomplets"; result = buildCroiseePayfitTables(x).find(t => t.id === "payfit-motifs-sortie")!;
    expect(result.rows).toEqual([]); expect(result.reason).toBe("Mouvements incomplets");
  });
});

const ctx = (patch: Record<string, unknown> = {}) => ({ chapter: { id: "effectifs" }, workspace: { id: "fictif" }, service: { value: undefined }, settings: { confidentialite: { kind: "set", value: 5 } }, canEdit: true, period: { months: ["2026-05"] }, load: { kpi: async () => ({ collab: { chosen: "payfit", natures: { codes: ["01"] }, data: { build: { source: "payfit", referenceDate: "2026-10-31", presenceFrom: "2026-01", presenceTo: "2026-10", inputs: { source: "payfit", syncId: SYNC } }, persons: input().persons, contracts: input().currentContracts } } }) }, ...patch }) as unknown as CroiseeContext;
beforeEach(() => { vi.clearAllMocks(); m.load.mockResolvedValue(snapshot()); m.headcount.mockReturnValue({ kind: "exact", contractKeys: input().currentContracts.map(c => c.contractKey) }); m.movements.mockReturnValue({ exits: [], notes: [] }); });
describe("Croisée : garde de source et de périmètre", () => {
  it("utilise uniquement la lecture du référentiel courant et les natures paramétrées", async () => {
    const tables = await loadCroiseePayfitTables(ctx()); expect(tables).toHaveLength(5); expect(m.load).toHaveBeenCalledWith("fictif", SYNC); expect(m.headcount).toHaveBeenCalledWith(expect.anything(), "2026-10-31", { natures: ["01"] });
  });
  it("ne lit aucune source auxiliaire sous un filtre de service ni une source DSN", async () => {
    expect((await loadCroiseePayfitTables(ctx({ service: { value: "A" } })))[0].reason).toContain("ne peut pas être prouvée"); expect(m.load).not.toHaveBeenCalled();
    const source = ctx({ load: { kpi: async () => ({ collab: { data: { build: { inputs: { source: "dsn" } } }, chosen: "dsn" } }) } }); expect(await loadCroiseePayfitTables(source)).toEqual([]); expect(m.load).not.toHaveBeenCalled();
  });
  it("ne répartit pas une population en borne basse et ne présente pas les sorties hors natures comptées", async () => {
    m.headcount.mockReturnValueOnce({ kind: "lower_bound" }); expect((await loadCroiseePayfitTables(ctx()))[0].reason).toContain("Population exacte");
    m.movements.mockReturnValue({ exits: [exit(input().currentContracts[0], "2026-05", false)], notes: [] }); const tables = await loadCroiseePayfitTables(ctx()); expect(tables.find(t => t.id === "payfit-motifs-sortie")!.rows).toEqual([]);
  });
});
