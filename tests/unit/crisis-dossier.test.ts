import { describe, expect, it } from "vitest";
import { buildCashPlan, buildScenarioPlan, emptyCashPlan, type CashPlanSettings, type Scenario } from "@/lib/restructuring/crisis/cashplan";
import { claimsSchedule, type Claim, type ClaimsView } from "@/lib/restructuring/crisis/claims";
import { crisisWorkbook, dossierFingerprint, stampVersion, type CrisisExportContext } from "@/lib/restructuring/crisis/export";
import type { CategorizedFlow } from "@/lib/bank/categories";

// Cap 13, lot L7 : onglets du dossier (passif par rang et échéance, créances, flux catégorisés, contrôles, hypothèses)
// et versionnement. Cas de référence écrits à la main, société fictive, arrêté au mercredi 04/03/2026 (semaine 1 = 02/03 → 08/03).
const ASOF = "2026-03-04";
const claim = (key: string, patch: Partial<Claim>): Claim => ({
  key, source: "fec", nature: "suppliers", natureLabel: "Fournisseurs", creditor: `Créancier fictif ${key}`, auxiliary: null, accountId: "401000",
  invoice: null, invoiceDate: null, amountCents: 100_000, dueDate: null, dueOrigin: null, exigibility: { kind: "nd", reason: "Échéance inconnue : à saisir." },
  aging: null, rank: null, rankOrigin: null, fecMatch: null, paid: null, ...patch,
});
const CLAIMS: Claim[] = [
  claim("A", { rank: "chirographaire", rankOrigin: "nature", amountCents: 300_000, dueDate: "2026-02-15", dueOrigin: "lue", exigibility: { kind: "echu" }, source: "balance", invoice: "FA-1", invoiceDate: "2026-01-15" }),
  claim("B", { rank: "chirographaire", rankOrigin: "nature", amountCents: 200_000, dueDate: "2026-03-10", dueOrigin: "saisie", exigibility: { kind: "semaine", week: 2 } }),
  claim("C", { rank: "surete", rankOrigin: "creance", nature: "banks", natureLabel: "Emprunts bancaires", amountCents: 4_900_000, dueDate: "2026-04-10", exigibility: { kind: "semaine", week: 6 } }),
  claim("D", { rank: "privilege", rankOrigin: "nature", nature: "social", natureLabel: "Organismes sociaux", amountCents: 80_000, dueDate: "2026-12-31", exigibility: { kind: "au_dela" } }),
  claim("E", { amountCents: 15_000 }),
  claim("F", { rank: "chirographaire", amountCents: 70_000, accountId: "408000", exigibility: { kind: "non_exigible", reason: "Charge à payer" } }),
  claim("G", { rank: "chirographaire", amountCents: 50_000, exigibility: { kind: "payee", date: "2026-03-05" }, paid: { rule: 1, date: "2026-03-05", pieceRef: null, cents: 50_000, label: "VIR FICTIF" } }),
];
const VIEW: ClaimsView = {
  kind: "value", asOf: ASOF, claims: CLAIMS,
  totals: { passifCents: 5_615_000, exigibleCents: 5_495_000, echuCents: 300_000, weeks: [], auDelaCents: 80_000, ndCents: 15_000, nonExigibleCents: 70_000, payeeCents: 50_000 },
  reconciliation: { fecDebtCents: 0, coveredFecCents: 0, agedCents: 0, passifCents: 0 },
  control: { kind: "value", agedCents: 300_000, fecCents: 310_000, gapCents: -10_000, strong: false, lines: [] }, aging: [], unranked: 1, warnings: [],
};
const FLOW: CategorizedFlow = { key: "k1", date: "2026-02-02", amountCents: -120_000, label: "PRLV LOYER FICTIF", counterparty: "SCI Fictive", direction: "out", tier: "SCI FICTIVE", category: "rent", source: "regle", reason: "loyer", confidence: null, review: false, reviewReason: null };
const SCENARIO: Scenario = { id: "s1", name: "Moratoire fictif", measures: [{ id: "m1", kind: "encaissement", label: "Cession fictive", nature: "cession", amountCents: 1_000_000, date: "2026-04-28" }] };

function context(patch: Partial<CrisisExportContext> = {}): CrisisExportContext {
  const settings: CashPlanSettings = { ...emptyCashPlan(), revision: 2, start: { date: ASOF, cents: 1_000_000 }, scenarios: [SCENARIO] };
  const plan = buildCashPlan({ date: ASOF, cents: 1_000_000, source: "saisi" }, "sans objet", settings);
  return {
    workspaceName: "Espace fictif", generatedAt: "2026-12-04T10:00:00Z", exercise: null, asOf: ASOF, position: { kind: "nd", reason: "Aucun FEC appliqué." },
    plan, scenarioPlan: null, settings, fecStart: null, openItems: { kind: "nd", reason: "sans objet" }, supplierNet: null,
    claims: VIEW, bankFlows: [FLOW], bankFlowsUnreadable: false, bankAccounts: [{ masked: "FR76 •••• 1234", warnings: [] }],
    fecChecks: null, fecReason: "Aucun FEC appliqué dans Données : aucun contrôle F01 à F09.",
    alerts: [{ level: "fort", source: "Balance âgée", text: "Écart fictif", target: "aged" }],
    scenarioPlans: [buildScenarioPlan(plan, settings, SCENARIO)], ...patch,
  };
}
const sheet = (name: string, ctx = context()) => crisisWorkbook(ctx)!.sheets.find((s) => s.name === name)!;

describe("Cap 13 L7 : passif par rang et échéance", () => {
  it("échu, semaines, au-delà et sans échéance par rang, hors charges à payer et factures payées", () => {
    const { rows, total } = claimsSchedule(CLAIMS);
    const chiro = rows.find((r) => r.id === "chirographaire")!;
    expect([chiro.count, chiro.echuCents, chiro.weeks[1], chiro.totalCents]).toEqual([2, 300_000, 200_000, 500_000]);
    expect(rows.find((r) => r.id === "surete")!.weeks[5]).toBe(4_900_000);
    expect(rows.find((r) => r.id === "privilege")!.auDelaCents).toBe(80_000);
    expect(rows.at(-1)).toMatchObject({ id: null, label: "Rang non choisi", count: 1, ndCents: 15_000 });
    // 300 000 + 200 000 + 4 900 000 + 80 000 + 15 000 = 5 495 000 : le total du passif exigible de l'écran.
    expect(total.totalCents).toBe(5_495_000);
    expect(total.totalCents).toBe(VIEW.kind === "value" ? VIEW.totals.exigibleCents : -1);
  });
  it("onglet Excel : semaines datées par leur lundi, total égal à l’écran", () => {
    const s = sheet("Passif par rang et échéance");
    expect(s.columns.map((c) => c.header).slice(3, 5)).toEqual(["S1 02/03", "S2 09/03"]);
    expect(s.rows.find((r) => r[0] === "Garanti par une sûreté")![3 + 5]).toBe(4_900_000);
    expect(s.rows.at(-1)!.at(-1)).toBe(5_495_000);
  });
});

describe("Cap 13 L7 : créances, flux catégorisés, contrôles, hypothèses", () => {
  it("une ligne par créance : échéance absente n.d., origine du rang et de l’échéance, paiement depuis l’arrêté", () => {
    const s = sheet("Créances");
    expect(s.rows).toHaveLength(7);
    const a = s.rows[0];
    expect([a[2], a[5], a[6], a[7], a[8], a[9], a[10], a[11], a[12]]).toEqual(["Balance âgée", "FA-1", "2026-01-15", "2026-02-15", "Lue", "Échu", "Chirographaire", "La nature", 300_000]);
    expect(s.rows[4][9]).toEqual({ nd: "Échéance inconnue : à saisir." });
    expect(s.rows[4][10]).toBe("Non choisi");
    expect(s.rows[5][9]).toBe("Non exigible : Charge à payer");
    expect(s.rows[6][14]).toContain("Payée le 05/03/2026");
  });
  it("flux bancaires : montant signé, catégorie et origine", () => {
    expect(sheet("Flux bancaires catégorisés").rows).toEqual([["2026-02-02", "PRLV LOYER FICTIF", "SCI Fictive", "SCI FICTIVE", -120_000, "Loyers", "Référentiel", "loyer", "", ""]]);
  });
  it("contrôles : alerte, FEC n.d. avec sa raison, balance âgée ↔ FEC, relevés", () => {
    const rows = sheet("Contrôles").rows;
    expect(rows[0]).toEqual(["Alerte du tableau de bord", "Balance âgée", "Avertissement fort", "Écart fictif"]);
    expect(rows[1]).toEqual(["Contrôles F01 à F09", "FEC", "n.d.", "Aucun FEC appliqué dans Données : aucun contrôle F01 à F09."]);
    expect(rows[2].slice(0, 3)).toEqual(["Balance âgée ↔ FEC 401", "Balance âgée", "Constat"]);
    expect(rows[2][3]).toContain("écart -100,00 €");
    expect(rows[3].slice(0, 3)).toEqual(["Continuité des relevés · FR76 •••• 1234", "Relevés bancaires", "Conforme"]);
  });
  it("hypothèses : départ, découvert non saisi, saisies par créance, mesures des scénarios", () => {
    const rows = sheet("Hypothèses").rows;
    expect(rows[0].slice(1, 3)).toEqual(["Solde bancaire saisi", 1_000_000]);
    expect(rows[1].slice(1, 3)).toEqual(["Non saisi", ""]);
    expect(rows.find((r) => r[0] === "Échéances saisies créance par créance")![1]).toBe("1 créance(s)");
    expect(rows.find((r) => r[0] === "Rangs choisis créance par créance")![1]).toBe("1 créance(s)");
    expect(rows.find((r) => r[0] === "Scénario « Moratoire fictif »")![3]).toBe("Appliquée");
  });
});

describe("Cap 13 L7 : versionnement", () => {
  it("l’empreinte ignore l’heure d’export et change avec les données", () => {
    const a = dossierFingerprint(crisisWorkbook(context())!);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(dossierFingerprint(crisisWorkbook(context({ generatedAt: "2026-12-05T08:00:00Z" }))!)).toBe(a);
    expect(dossierFingerprint(crisisWorkbook(context({ bankFlows: [{ ...FLOW, amountCents: -120_001 }] }))!)).not.toBe(a);
  });
  it("version, empreinte et mention de confidentialité en tête du classeur", () => {
    const spec = stampVersion(crisisWorkbook(context())!, { number: 4, fingerprint: "f".repeat(64), sameAs: 2 });
    expect(spec.title).toBe("Cap 13 — dossier de crise v4 · document préparatoire, confidentiel");
    expect(spec.filters.slice(0, 3)).toEqual([
      { label: "Version", value: "v4 (mêmes données que la v2)" },
      { label: "Empreinte des données (SHA-256)", value: "f".repeat(64) },
      { label: "Mention", value: "Document préparatoire, confidentiel" },
    ]);
  });
});
