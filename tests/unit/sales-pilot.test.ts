import { describe, expect, it } from "vitest";
import { parseSalesFile } from "@/lib/sales/parser";
import { compareRevenue, coveredMonths, parseBudgetRow, parseSalesRules, salesRulesFromForm, suggestPilotLine, type SalesRules } from "@/lib/sales/revenue";
import { buildPilot, parseActivity } from "@/lib/sales/pilot";
import { buildContributors } from "@/lib/sales/contributors";
import type { Runoff } from "@/lib/sales/insights";
import { SALES_RULES, priorXlsx, salesCsv } from "@/lib/sales/fixture";

// Tableau de bord de pilotage sur les factures fictives de src/lib/sales/fixture.ts. Cas de référence écrit à la main (euros) :
//   Réglages : Crédit frais de services → Crédit / crédit ; Dons → Dons / dons ; Crédit frais de gestion → Gestion / crédit ;
//   Pénalités → Divers / sans activité ; Sponsor → Partenariats / sans activité ; F-006 (avoir) n'a pas de ligne.
//   Catégories janvier-février 2026 : Dons 160 ; Crédit 800 ; Gestion 25 ; Partenariats 0 ; Divers 40 ; Non ventilé −100.
//   Somme 925 = CA HT total.
//   Une catégorie à laquelle aucune ligne n'est rattachée (Transactions ici) n'apparaît pas : ni zéro, ni n.d.
//   Débloqué (factures de collecte émises au déblocage) : F-001 10 000 + F-003 2 000 = 12 000 ;
//   net versé = (10 000 − 960) + (2 000 − 192) = 10 848 ; crédit 10 000 / 9 040 ; dons 2 000 / 1 808.
//   Taux effectif : crédit 800 / 10 000 = 8,00 % ; dons 160 / 2 000 = 8,00 %.
//   Filtre crédit : F-001 + F-002 = 825 contre 2025 (mêmes mois) P-101 600 + P-102 20 = 620, écart +205 ;
//   hors filtre, sans activité : F-004, F-005, F-006 = 3 factures, 40 + 0 − 100 = −60.
//   Budget 500 + 500 = 1 000 : écart 925 − 1 000 = −75, soit −7,5 %.
const enc = (s: string) => new TextEncoder().encode(s);
const PILOT: SalesRules = {
  ...SALES_RULES,
  aliases: [{ from: "Encours de projet", to: "somme" }],
  pilot: {
    releasedAtInvoice: true,
    lines: [
      { label: "Crédit frais de services", category: "credit", activity: "credit" },
      { label: "Dons", category: "dons", activity: "dons" },
      { label: "Crédit frais de gestion", category: "gestion", activity: "credit" },
      { label: "Pénalités", category: "divers", activity: null },
      { label: "Sponsor", category: "partenariats", activity: null },
    ],
  },
};
const MONTHS = ["2026-01", "2026-02"];
const covered = coveredMonths([{ firstDate: "2026-01-15", lastDate: "2026-02-28" }, { firstDate: "2025-01-10", lastDate: "2025-03-15" }]);
const load = async () => [...(await parseSalesFile(enc(salesCsv()))).invoices, ...(await parseSalesFile(await priorXlsx())).invoices];
const base = { months: MONTHS, covered, budget: null, runoff: null };

describe("tableau de bord de pilotage", () => {
  it("ventile le CA par catégorie de revenu et le réconcilie avec le total", async () => {
    const d = buildPilot({ ...base, invoices: await load(), rules: PILOT, activity: "all" })!;
    expect(Object.fromEntries(d.categories.map((c) => [c.id, c.total.cents]))).toEqual({ dons: 16_000, credit: 80_000, gestion: 2_500, partenariats: 0, divers: 4_000, "non-ventile": -10_000 });
    expect(d.reconciled).toBe(true);
    expect(d.ca.currentTotal.cents).toBe(92_500);
    expect(d.ca.previousTotal.cents).toBe(70_000);
    expect(d.asOf).toBe("2026-02-28");
  });

  it("financement débloqué et net versé, par activité", async () => {
    const d = buildPilot({ ...base, invoices: await load(), rules: PILOT, activity: "all" })!;
    if ("reason" in d.released) throw new Error(d.released.reason);
    expect(d.released.total.cents).toBe(1_200_000);
    expect(d.released.net.cents).toBe(1_084_800);
    expect(d.released.months["2026-01"].cents).toBe(1_000_000);
    expect(d.released.byActivity.map((a) => [a.activity, a.gross.cents, a.net.cents])).toEqual([["dons", 200_000, 180_800], ["credit", 1_000_000, 904_000]]);
  });

  it("débloqué n.d. tant que l'espace ne dit pas que les collectes sont facturées au déblocage", async () => {
    const rules = { ...PILOT, pilot: { ...PILOT.pilot!, releasedAtInvoice: false } };
    const d = buildPilot({ ...base, invoices: await load(), rules, activity: "all" })!;
    expect("reason" in d.released && d.released.reason).toMatch(/déblocage/);
  });

  it("taux effectif pondéré par activité", async () => {
    const d = buildPilot({ ...base, invoices: await load(), rules: PILOT, activity: "all" })!;
    expect(d.rates.credit).toMatchObject({ bps: 800, feesCents: 80_000, volumeCents: 1_000_000, invoices: 1 });
    expect(d.rates.dons).toMatchObject({ bps: 800, feesCents: 16_000, volumeCents: 200_000 });
  });

  it("filtre d'activité : CA et N-1 du crédit, factures sans activité comptées à part", async () => {
    const d = buildPilot({ ...base, invoices: await load(), rules: PILOT, activity: "credit" })!;
    expect(d.ca.currentTotal.cents).toBe(82_500);
    expect(d.ca.previousTotal.cents).toBe(62_000);
    expect(d.ca.gap.cents).toBe(20_500);
    expect(d.unattached).toEqual({ count: 3, cents: -6_000 });
    expect("reason" in d.budget).toBe(true);
  });

  it("écart au budget sur les mêmes mois", async () => {
    const budget = { "2026-01": { cents: 50_000, reason: null }, "2026-02": { cents: 50_000, reason: null } };
    const d = buildPilot({ ...base, invoices: await load(), rules: PILOT, activity: "all", budget })!;
    if ("reason" in d.budget) throw new Error(d.budget.reason);
    expect(d.budget.gap.cents).toBe(-7_500);
    expect(d.budget.gapShare).toBe(-0.075);
  });

  it("sans réglages : tout le CA est « Non ventilé », rien n'est réparti", async () => {
    const d = buildPilot({ ...base, invoices: await load(), rules: { ...SALES_RULES }, activity: "all" })!;
    expect(d.configured).toBe(false);
    expect(d.categories.find((c) => c.id === "non-ventile")!.total.cents).toBe(92_500);
    expect(d.categories.filter((c) => c.id !== "non-ventile").every((c) => c.total.cents === 0)).toBe(true);
    expect(d.rates.credit.bps).toBeNull();
  });

  it("prévision : trois mois du portefeuille échéancé, potentiel non daté à part", async () => {
    const runoff = { line: "Crédit frais de gestion", horizon: ["2026-03", "2026-04", "2026-05", "2026-06"], projected: { "2026-03": 2_500, "2026-04": 2_500, "2026-05": 0, "2026-06": 2_500 }, undatedCents: 7_500, projects: { unknownCadence: 1 } } as unknown as Runoff;
    const d = buildPilot({ ...base, invoices: await load(), rules: PILOT, activity: "all", runoff })!;
    if ("reason" in d.forecast) throw new Error(d.forecast.reason);
    expect(d.forecast.months).toEqual(["2026-03", "2026-04", "2026-05"]);
    expect(d.forecast.total).toBe(5_000);
    expect(d.forecast.undatedCents).toBe(7_500);
    const dons = buildPilot({ ...base, invoices: await load(), rules: PILOT, activity: "dons", runoff })!;
    expect("reason" in dons.forecast).toBe(true);
  });
});

describe("réglages du tableau de bord", () => {
  it("propose une catégorie et une activité d'après le libellé, sans rien enregistrer", () => {
    expect(suggestPilotLine("Crédit frais de gestion")).toMatchObject({ category: "gestion", activity: "credit" });
    expect(suggestPilotLine("Crédit frais de services")).toMatchObject({ category: "credit", activity: "credit" });
    expect(suggestPilotLine("Dons")).toMatchObject({ category: "dons", activity: "dons" });
    expect(suggestPilotLine("Pénalités")).toMatchObject({ category: "divers", activity: null });
    expect(suggestPilotLine("Sponsor")).toMatchObject({ category: "partenariats", activity: null });
    expect(suggestPilotLine("Autre chose")).toMatchObject({ category: null, activity: null });
  });

  it("lit et valide les réglages enregistrés", () => {
    expect(parseSalesRules(PILOT)?.pilot).toEqual(PILOT.pilot);
    expect(parseSalesRules({ ...PILOT, pilot: { releasedAtInvoice: true, lines: [{ label: "Inconnue", category: "dons", activity: null }] } })).toBeNull();
    expect(parseSalesRules({ ...PILOT, pilot: { releasedAtInvoice: true, lines: [{ label: "Dons", category: "autre", activity: null }] } })).toBeNull();
    expect(parseSalesRules({ ...SALES_RULES })?.pilot).toBeUndefined();
  });

  it("lit le formulaire : catégorie et activité sur la ligne d'activité", () => {
    const f = new FormData();
    f.set("line-0-label", "Dons"); f.set("line-0-c0-col", "type_de_collecte"); f.set("line-0-c0-val", "Don"); f.set("line-0-volume", "on");
    f.set("line-0-category", "dons"); f.set("line-0-activity", "dons");
    f.set("line-1-label", "Pénalités"); f.set("line-1-c0-col", "type_de_facture"); f.set("line-1-c0-val", "Penalite"); f.set("line-1-category", "divers");
    f.set("releasedAtInvoice", "on");
    const r = salesRulesFromForm(f, ["type_de_collecte", "type_de_facture"]);
    expect(r.pilot).toEqual({ releasedAtInvoice: true, lines: [{ label: "Dons", category: "dons", activity: "dons" }, { label: "Pénalités", category: "divers", activity: null }] });
  });

  it("filtre d'activité inconnu = toutes", () => {
    expect(parseActivity("credit")).toBe("credit");
    expect(parseActivity("x")).toBe("all");
    expect(parseActivity(undefined)).toBe("all");
  });
});

describe("mises en service par ligne, N et N-1", () => {
  // Janvier-février : crédit 2026 = F-001 (janv.) contre 2025 = P-101 (janv.) ; dons 2026 = F-003 (févr.) contre 2025 = P-103 (févr.).
  // Volumes : crédit 10 000 contre 8 000 ; dons 2 000 contre 1 000.
  it("compte les dossiers et le volume de chaque ligne, mois par mois", async () => {
    const c = compareRevenue(await load(), PILOT, MONTHS, covered)!;
    const [credit, dons] = c.launches!.lines!;
    expect(credit).toMatchObject({ label: "Crédit frais de services", current: { "2026-01": 1, "2026-02": 0 }, previous: { "2026-01": 1, "2026-02": 0 }, currentTotal: 1, previousTotal: 1 });
    expect(dons).toMatchObject({ label: "Dons", current: { "2026-01": 0, "2026-02": 1 }, previous: { "2026-01": 0, "2026-02": 1 } });
    expect(credit.volume!.currentTotal.cents).toBe(1_000_000);
    expect(credit.volume!.previousTotal.cents).toBe(800_000);
    expect(dons.volume!.previousTotal.cents).toBe(100_000);
  });
});

// Top contributeurs, cas écrit à la main (factures construites ici, euros HT) :
//   Crédit frais de services (catégorie crédit) 2026 : A 300 + A 100 = 400, B 250, C 50 ; 2025 : B 500, A 200.
//   Rangs 2026 : A 1, B 2, C 3 ; rangs 2025 : B 1, A 2, C absent. Total 2026 700 (A 57,1 %), 2025 700.
//   La facture de frais de gestion de A (900) est d'une autre catégorie : exclue du classement crédit.
describe("top contributeurs", () => {
  const inv = (date: string, customer: string, ht: number, type: string) => ({ line: 1, number: `${customer}-${date}`, date, customer, htCents: ht * 100, vatCents: null, ttcCents: null, attributes: { type_de_facture: type, type_de_collecte: type === "Collect" ? "Lending" : "" } });
  const rules: SalesRules = { ...PILOT, lines: [
    { label: "Crédit frais de services", when: [{ column: "type_de_facture", value: "Collect" }], volume: true },
    { label: "Crédit frais de gestion", when: [{ column: "type_de_facture", value: "DebitTerm" }], volume: false },
  ] as SalesRules["lines"], pilot: { releasedAtInvoice: false, lines: [
    { label: "Crédit frais de services", category: "credit", activity: "credit" },
    { label: "Crédit frais de gestion", category: "gestion", activity: "credit" },
  ] } };
  const invoices = [
    inv("2026-01-05", "A", 300, "Collect"), inv("2026-02-05", "A", 100, "Collect"), inv("2026-01-09", "B", 250, "Collect"), inv("2026-02-09", "C", 50, "Collect"),
    inv("2026-01-20", "A", 900, "DebitTerm"), inv("2025-01-05", "B", 500, "Collect"), inv("2025-02-05", "A", 200, "Collect"), inv("2025-06-05", "Z", 999, "Collect"),
  ];
  const cov = coveredMonths([{ firstDate: "2025-01-01", lastDate: "2026-02-28" }]);
  it("classe les clients d'une catégorie, N contre N-1 aux mêmes mois", () => {
    const r = buildContributors({ invoices, rules, months: MONTHS, covered: cov, categories: ["credit"], top: 10 });
    expect(r && r.rankings).not.toBeNull();
    const k = r!.rankings![0];
    expect(k.lines).toEqual(["Crédit frais de services"]);
    expect(k.rows.map((x) => [x.customer, x.currentCents, x.previousCents, x.currentRank, x.previousRank])).toEqual([["A", 40000, 20000, 1, 2], ["B", 25000, 50000, 2, 1], ["C", 5000, 0, 3, null]]);
    expect([k.currentTotal, k.previousTotal, k.currentCount, k.previousCount]).toEqual([70000, 70000, 3, 2]);
    expect(k.rows[0].share).toBeCloseTo(400 / 700, 6);
    expect(buildContributors({ invoices, rules, months: MONTHS, covered: cov, categories: ["credit"], top: 2 })!.rankings![0].rows).toHaveLength(2);
    // Volume N par client (colonne « somme ») : A = 10 000 + 2 000 ; une valeur illisible rend le volume du client n.d.
    const withSomme = invoices.map((x, i) => ({ ...x, attributes: { ...x.attributes, somme: x.customer === "C" ? "abc" : x.customer === "A" ? (i === 0 ? "10000" : "2000") : "5000" } }));
    const v = buildContributors({ invoices: withSomme, rules: { ...rules, volumeColumn: "somme" }, months: MONTHS, covered: cov, categories: ["credit"], top: 10 })!.rankings![0].rows;
    expect(v.map((x) => [x.customer, x.currentVolumeCents])).toEqual([["A", 1_200_000], ["B", 500_000], ["C", null]]);
    expect(k.rows[0].currentVolumeCents).toBeNull();
    // Même client écrit autrement en N-1 (casse, accent, espaces) : rapproché, nom de l'année N affiché.
    const renamed = [...invoices, inv("2026-01-07", "Fondation Élan", 100, "Collect"), inv("2025-01-07", "FONDATION  elan", 80, "Collect")];
    const e = buildContributors({ invoices: renamed, rules, months: MONTHS, covered: cov, categories: ["credit"], top: 10 })!.rankings![0].rows.find((x) => x.customer === "Fondation Élan")!;
    expect([e.currentCents, e.previousCents, e.previousRank !== null]).toEqual([10000, 8000, true]);
    // Clients équivalents des réglages : « Élan France » (N) est compté comme « Élan » (N-1) ; nom retenu affiché.
    const aliased = [...invoices, inv("2026-01-07", "Élan France", 100, "Collect"), inv("2025-01-07", "ELAN", 80, "Collect")];
    const ra = { ...rules, customerAliases: [{ from: "elan france", to: "Élan" }] };
    const f = buildContributors({ invoices: aliased, rules: ra, months: MONTHS, covered: cov, categories: ["credit"], top: 10 })!.rankings![0].rows.find((x) => x.customer === "Élan")!;
    expect([f.currentCents, f.previousCents, f.previousRank !== null]).toEqual([10000, 8000, true]);
    expect(parseSalesRules(JSON.parse(JSON.stringify(ra)))?.customerAliases).toEqual([{ from: "elan france", to: "Élan" }]);
    expect(parseSalesRules({ ...JSON.parse(JSON.stringify(ra)), customerAliases: [{ from: "ÉLAN", to: "elan" }] })).toBeNull();
  });
  it("refuse de comparer si un mois N-1 n'est pas couvert", () => {
    const r = buildContributors({ invoices, rules, months: MONTHS, covered: coveredMonths([{ firstDate: "2026-01-01", lastDate: "2026-02-28" }]), categories: ["credit"], top: 10 });
    expect(r!.rankings).toBeNull();
  });
});

// Budget par catégorie, cas écrit à la main sur le fixture (janvier-février 2026, CA total 925 €) :
//   Crédit 300 + 300, Gestion 10 + 10, Dons 50 + 50 (en euros) → budget total 720, écart 925 − 720 = +205 (+28,47 %).
//   Filtre crédit : budget Crédit + Gestion = 620 ; CA crédit 825 → écart +205. Filtre dons : budget 100.
describe("budget de CA par catégorie", () => {
  const months = (v: number) => Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`2026-${String(i + 1).padStart(2, "0")}`, v * 100]));
  const rules: SalesRules = { ...PILOT, budget: { year: 2026, categories: { credit: months(300), gestion: months(10), dons: months(50) } } };
  it("compare le CA au budget des catégories, et par activité", async () => {
    const invoices = await load();
    const all = buildPilot({ ...base, invoices, rules, activity: "all" });
    expect(all!.budget).toMatchObject({ total: { cents: 72_000 }, gap: { cents: 20_500 }, categories: ["credit", "gestion", "dons"] });
    const credit = buildPilot({ ...base, invoices, rules, activity: "credit" });
    expect(credit!.budget).toMatchObject({ total: { cents: 62_000 }, gap: { cents: 20_500 }, categories: ["credit", "gestion"] });
    expect(buildPilot({ ...base, invoices, rules, activity: "dons" })!.budget).toMatchObject({ total: { cents: 10_000 } });
  });
  it("lit une ligne collée d'Excel, en euros ou en k€", () => {
    expect(parseBudgetRow("164,6\t198,28\t284,56\t236,8\t218,97\t289,97\t231,93\t182,66\t211,43\t321,24\t366,99\t306,34", 1000)).toEqual([16_460_000, 19_828_000, 28_456_000, 23_680_000, 21_897_000, 28_997_000, 23_193_000, 18_266_000, 21_143_000, 32_124_000, 36_699_000, 30_634_000]);
    expect(parseBudgetRow("1 000,50 ; 2.5 ; 3 ; 4 ; 5 ; 6 ; 7 ; 8 ; 9 ; 10 ; 11 ; 12", 1)[0]).toBe(100_050);
    expect(parseBudgetRow("1;2;3", 1)).toMatch(/12 attendus/);
    expect(parseBudgetRow("1;2;3;4;5;6;7;8;9;10;11;x", 1)).toMatch(/pas un montant/);
  });
  it("relit le budget enregistré et refuse un mois manquant", () => {
    expect(parseSalesRules(JSON.parse(JSON.stringify(rules)))?.budget?.categories.credit?.["2026-03"]).toBe(30_000);
    const broken = JSON.parse(JSON.stringify(rules)); delete broken.budget.categories.dons["2026-12"];
    expect(parseSalesRules(broken)).toBeNull();
  });
});
