import { describe, expect, it } from "vitest";
import { buildCashPlan, buildScenarioPlan, emptyCashPlan, type CashFlow, type CashPlanSettings, type PlanValue, type Scenario } from "@/lib/restructuring/crisis/cashplan";
import type { Claim, ClaimsView } from "@/lib/restructuring/crisis/claims";
import { availableAssets, crisisRatio, dashboardAlerts, scenarioRows, topCreditors } from "@/lib/restructuring/crisis/dashboard";
import { crisisWorkbook, type CrisisExportContext } from "@/lib/restructuring/crisis/export";
import { buildCrisisPosition, type CrisisLine } from "@/lib/restructuring/crisis/model";

// Cap 13, lot L6 : tableau de bord. Cas de référence écrits à la main, données fictives.
// Au 28/02/2026 : banque 512000 débitrice 10 000,00 ; 512100 créditrice 2 000,00 (découvert tiré).
// Découvert autorisé saisi 5 000,00 → autorisation non tirée 3 000,00 → actif disponible 13 000,00.
// Passif échu 3 900,00 → ratio 13 000 / 3 900 = 3,333… → 3,33.
const line = (accountId: string, debit: number, credit: number): CrisisLine => ({ accountId, accountName: `Compte fictif ${accountId}`, auxiliary: null, auxiliaryLabel: null, date: "2026-02-01", debitCents: debit, creditCents: credit });
const POSITION = buildCrisisPosition([line("512000", 1_000_000, 0), line("512100", 0, 200_000), line("401000", 0, 800_000)], "2026-02-28", null);

type Ex = Claim["exigibility"];
const claim = (key: string, creditor: string, auxiliary: string | null, nature: Claim["nature"], amountCents: number, exigibility: Ex, rank: Claim["rank"]) =>
  ({ key, creditor, auxiliary, nature, natureLabel: nature, amountCents, exigibility, rank, dueDate: null } as unknown as Claim);
const CLAIMS: Claim[] = [
  claim("a", "Fournisseur fictif A", "F1", "suppliers", 100_000, { kind: "echu" }, "chirographaire"),
  claim("b", "FOURNISSEUR FICTIF A", "F1", "suppliers", 50_000, { kind: "semaine", week: 3 }, "chirographaire"),
  claim("c", "URSSAF fictive", null, "social", 120_000, { kind: "echu" }, "privilege"),
  claim("d", "Fournisseur fictif B", "F2", "suppliers", 70_000, { kind: "nd", reason: "" }, null),
  claim("e", "Fournisseur fictif C", "F3", "suppliers", 500_000, { kind: "payee", date: "2026-03-02" }, "chirographaire"),
  claim("f", "Charges à payer fictives", null, "suppliers", 900_000, { kind: "non_exigible", reason: "charge à payer" }, null),
  claim("g", "Banque fictive", null, "banks", 150_000, { kind: "au_dela" }, "surete"),
  claim("h", "Banque fictive", null, "banks", 10_000, { kind: "echu" }, null),
];
const view = (echuCents: number, claims = CLAIMS, extra: Partial<Extract<ClaimsView, { kind: "value" }>> = {}): ClaimsView =>
  ({ kind: "value", asOf: "2026-02-28", claims, totals: { echuCents }, control: { kind: "nd", reason: "" }, unranked: 0, warnings: [], ...extra } as unknown as ClaimsView);

describe("actif disponible et ratio", () => {
  it("disponibilités + autorisation non tirée ; découvert non saisi : rien n’est compté", () => {
    expect(availableAssets(POSITION, 500_000)).toEqual({ kind: "value", asOf: "2026-02-28", availableCents: 1_000_000, drawnCents: 200_000, overdraftCents: 500_000, undrawnCents: 300_000, totalCents: 1_300_000 });
    expect(availableAssets(POSITION, null)).toMatchObject({ undrawnCents: null, totalCents: 1_000_000 });
    expect(availableAssets(POSITION, 100_000)).toMatchObject({ undrawnCents: 0, totalCents: 1_000_000 });
    expect(availableAssets({ kind: "nd", reason: "Aucun FEC." }, 500_000)).toEqual({ kind: "nd", reason: "Aucun FEC." });
  });
  it("ratio arrondi au centième ; n.d. sans passif échu ou sans actif", () => {
    const assets = availableAssets(POSITION, 500_000);
    expect(crisisRatio(assets, view(390_000))).toEqual({ kind: "value", hundredths: 333, assetsCents: 1_300_000, echuCents: 390_000 });
    expect(crisisRatio(assets, view(0))).toMatchObject({ kind: "nd", reason: expect.stringContaining("Aucun passif échu") });
    expect(crisisRatio({ kind: "nd", reason: "Aucun FEC." }, view(390_000))).toEqual({ kind: "nd", reason: "Actif disponible n.d. : Aucun FEC." });
    expect(crisisRatio(assets, { kind: "nd", reason: "Position non disponible." })).toEqual({ kind: "nd", reason: "Passif exigible n.d. : Position non disponible." });
  });
});

describe("premiers créanciers", () => {
  it("regroupés par nature et créancier, hors payées et charges à payer, rang mixte, classés par montant dû", () => {
    const out = topCreditors(CLAIMS, 2);
    expect(out.count).toBe(4);
    expect(out.totalCents).toBe(500_000);
    expect(out.topCents).toBe(310_000);
    expect(out.top).toEqual([
      { creditor: "Banque fictive", nature: "banks", natureLabel: "banks", rank: "mixte", count: 2, echuCents: 10_000, aEchoirCents: 150_000, ndCents: 0, totalCents: 160_000 },
      { creditor: "Fournisseur fictif A", nature: "suppliers", natureLabel: "suppliers", rank: "chirographaire", count: 2, echuCents: 100_000, aEchoirCents: 50_000, ndCents: 0, totalCents: 150_000 },
    ]);
    expect(topCreditors(CLAIMS).top.map((g) => [g.creditor, g.totalCents, g.rank])).toEqual([["Banque fictive", 160_000, "mixte"], ["Fournisseur fictif A", 150_000, "chirographaire"], ["URSSAF fictive", 120_000, "privilege"], ["Fournisseur fictif B", 70_000, null]]);
  });
});

// Plan : départ 04/03/2026, 20 000,00 ; URSSAF −9 000,00 le 16/03 (S3) ; salaires −12 000,00 fin de mois.
// Base : S3 11 000,00 ; S5 −1 000,00 (rupture) ; S13 −25 000,00 (point bas). Scénario : URSSAF reportée de 4 semaines (S7).
const flow = (id: string, patch: Partial<CashFlow>): CashFlow => ({ id, label: `Flux fictif ${id}`, category: "other", direction: "out", amountCents: 1, date: "2026-03-05", recurrence: "once", until: null, ...patch });
const SCENARIO: Scenario = { id: "s1", name: "Report fictif", measures: [{ id: "m1", kind: "report", flowId: "U", weeks: 4 }, { id: "m2", kind: "encaissement", label: "Trop tôt", nature: "autre", amountCents: 1, date: "2026-03-01" }] };
const SETTINGS: CashPlanSettings = { ...emptyCashPlan(), start: { date: "2026-03-04", cents: 2_000_000 }, flows: [flow("U", { category: "social", amountCents: 900_000, date: "2026-03-16" }), flow("S", { category: "payroll", amountCents: 1_200_000, date: "2026-01-31", recurrence: "monthly" })], scenarios: [SCENARIO] };
const PLAN = buildCashPlan({ date: "2026-03-04", cents: 2_000_000, source: "saisi" }, "", SETTINGS) as PlanValue;

describe("rupture et point bas par scénario", () => {
  it("mêmes chiffres que l’écran des scénarios", () => {
    const sp = buildScenarioPlan(PLAN, SETTINGS, SCENARIO);
    const { rows } = scenarioRows(PLAN, [sp]);
    expect(rows[0]).toMatchObject({ id: null, name: "Plan de base", rupture: { week: 5, cents: -100_000 }, lowPoint: { week: 13, cents: -2_500_000 }, beyondCents: 0 });
    if (sp.kind !== "value") throw new Error("scénario n.d.");
    expect(rows[1]).toMatchObject({ id: "s1", rupture: sp.plan.rupture, lowPoint: { week: sp.plan.lowPoint.week, cents: sp.plan.lowPoint.cents }, endCents: sp.plan.weeks[12].closing, inapplicable: 1 });
    expect(rows[1].closings).toEqual(sp.plan.weeks.map((w) => w.closing));
    expect(scenarioRows(PLAN, [{ kind: "nd", reason: "illisible" }]).unavailable).toEqual(["illisible"]);
  });
});

describe("alertes de contrôle", () => {
  it("avertissements forts d’abord, chacun avec l’écran où corriger", () => {
    const alerts = dashboardAlerts({
      fecChecks: [
        { code: "F04", label: "x", severity: "blocking", status: "ok", detail: "ok" },
        { code: "F06", label: "x", severity: "strong", status: "fail", detail: "Dernière écriture vieille de 90 jours." },
        { code: "F07", label: "x", severity: "warning", status: "fail", detail: "Compte 164 absent." },
        { code: "F08", label: "Solde 512", severity: "warning", status: "nd", detail: "aucun relevé" },
        { code: "F09", label: "x", severity: "info", status: "fail", detail: "info" },
      ],
      fecReason: null,
      bankAccounts: [{ masked: "FR76 •••• 0001", warnings: [], gaps: [{ after: "2026-01-10", before: "2026-01-20", businessDays: 7 }] }],
      claims: view(0, CLAIMS, { control: { kind: "value", agedCents: 0, fecCents: 0, gapCents: 45_000, strong: true, lines: [] }, unranked: 2 }),
      uncategorized: 3, toReview: 0,
      plan: { startBelowFloor: false, overdraftSaisi: false },
    });
    expect(alerts.map((a) => [a.level, a.source, a.target])).toEqual([
      ["fort", "FEC F06", "fec"], ["fort", "Balance âgée", "aged"],
      ["avertissement", "FEC F07", "fec"], ["avertissement", "Relevés FR76 •••• 0001", "bank"], ["avertissement", "Catégories bancaires", "categories"],
      ["avertissement", "Passif", "crisis"], ["avertissement", "Passif", "crisis"],
      ["information", "FEC F08", "fec"], ["information", "Trésorerie", "cash"],
    ]);
    expect(alerts[3].text).toBe("Trou de 7 jours ouvrés entre le 10/01/2026 et le 20/01/2026.");
    expect(alerts[1].text).toMatch(/450,00/);
  });
});

describe("écran = Excel", () => {
  it("la synthèse et l’onglet des créanciers reprennent les objets de l’écran, au centime", () => {
    const sp = buildScenarioPlan(PLAN, SETTINGS, SCENARIO);
    const scenarios = scenarioRows(PLAN, [sp]);
    const assets = availableAssets(POSITION, 500_000);
    const ratio = crisisRatio(assets, view(390_000));
    const creditors = topCreditors(CLAIMS);
    const ctx: CrisisExportContext = {
      workspaceName: "Espace fictif", generatedAt: "2026-12-04T10:00:00Z", exercise: null, asOf: "2026-02-28", position: POSITION, plan: PLAN, scenarioPlan: null,
      settings: SETTINGS, fecStart: null, openItems: { kind: "nd", reason: "" }, supplierNet: null, scenarios, assets, ratio, creditors,
    };
    const spec = crisisWorkbook(ctx)!;
    const synth = spec.sheets.find((s) => s.name === "Synthèse")!.rows;
    const find = (label: string) => synth.find((r) => r[0] === label)!;
    expect(find("Point bas du plan de base")[1]).toBe(scenarios.rows[0].lowPoint.cents);
    expect(find("Scénario « Report fictif » : point bas")[1]).toBe(scenarios.rows[1].lowPoint.cents);
    expect(find("Scénario « Report fictif » : solde à la rupture")[1]).toBe(scenarios.rows[1].rupture?.cents ?? "");
    expect(find("Actif disponible")[1]).toBe(1_300_000);
    expect(find("Passif exigible échu")[1]).toBe(390_000);
    expect(find("Actif disponible / passif exigible échu")[2]).toMatch(/^3,33 · indicateur/);
    const top = spec.sheets.find((s) => s.name === "Premiers créanciers")!.rows;
    expect(top.slice(0, 4).map((r) => [r[1], r[7]])).toEqual(creditors.top.map((g) => [g.creditor, g.totalCents]));
    expect(top.at(-1)![7]).toBe(creditors.totalCents);
  });
});
