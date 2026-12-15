import { describe, expect, it } from "vitest";
import { parseSalesFile } from "@/lib/sales/parser";
import { attr, buildRevenue, classify, compareRevenue, coveredMonths, parseSalesRules, salesRulesFromForm, SalesRulesError } from "@/lib/sales/revenue";
import { commissionRates } from "@/lib/sales/insights";
import { overlaps, sameKind } from "@/lib/sales/import";
import { mergeSummaries, type SalesFileInForce } from "@/lib/sales/store";
import { PRIOR_ROWS, SALES_RULES, priorXlsx, salesCsv } from "@/lib/sales/fixture";

// Comparaison N / N-1 sur les factures fictives : 2026 (6 factures, janvier-février) et 2025 (4 factures, janvier-mars),
// cas de référence écrits à la main dans src/lib/sales/fixture.ts.
const enc = (s: string) => new TextEncoder().encode(s);
const RULES = { ...SALES_RULES, aliases: [{ from: "Encours de projet", to: "somme" }] };
const load = async () => {
  const cur = await parseSalesFile(enc(salesCsv()));
  const prev = await parseSalesFile(await priorXlsx());
  return { cur, prev, invoices: [...cur.invoices, ...prev.invoices] };
};
const covered = coveredMonths([{ firstDate: "2026-01-15", lastDate: "2026-02-28" }, { firstDate: "2025-01-10", lastDate: "2025-03-15" }]);

describe("factures clients : classeur à plusieurs feuilles", () => {
  it("lit la première feuille dont l'en-tête est reconnu, la nomme et signale la copie laissée de côté", async () => {
    const { prev } = await load();
    expect(prev.profile.sheet).toBe("Extraction 2025");
    expect(prev.invoices.map((i) => i.number)).toEqual(PRIOR_ROWS.map((r) => r[3]));
    expect(prev.invoices.reduce((t, i) => t + i.htCents, 0)).toBe(100_000);
    expect(prev.warnings[0]).toMatch(/Feuille lue : « Extraction 2025 » \(3 feuilles.*« Copie »/);
  });
});

describe("correspondances : casse, accents et colonnes équivalentes", () => {
  it("« fr » = « FR », « Encours de projet » lue comme « somme », « montant_TVA » = « Montant_tva »", async () => {
    const { prev } = await load();
    const p101 = prev.invoices[0];
    expect(attr(p101, "pays")).toBe("fr");
    expect(attr(p101, "ENCOURS DE PROJET")).toBe("8000");
    expect(attr(p101, "somme")).toBeUndefined();
    expect(attr(p101, "somme", RULES)).toBe("8000");
    expect(classify(p101, { ...RULES, lines: [{ label: "X", when: [{ column: "TYPE_DE_FACTURE", value: "collecte" }], volume: false }] })).toBe("X");
  });

  it("France / export : « fr » compté en France avec la valeur FR ; « be » à l'export, regroupé avec « BE »", async () => {
    const { invoices } = await load();
    const r = buildRevenue(invoices, RULES, ["2025-01", "2025-02", "2025-03"]);
    expect(r.geo!.domestic.total.cents).toBe(70_000);
    expect(r.geo!.export.total.cents).toBe(30_000);
    const both = buildRevenue(invoices, RULES, ["2025-03", "2026-02"]);
    expect(both.geo!.exportByValue).toEqual([{ value: "BE", total: { cents: 34_000, reason: null }, count: 2 }]);
  });

  it("taux de commission 2025 lu sur la colonne équivalente : 600 / 8 000 et 300 / 5 000 = 6,92 % pondéré (900 ÷ 13 000)", async () => {
    const { invoices } = await load();
    const rates = commissionRates(invoices, RULES, ["2025-01", "2025-02", "2025-03"])!;
    expect(rates[0]).toMatchObject({ label: "Crédit frais de services", feesCents: 90_000, volumeCents: 1_300_000, weightedBps: 692, excluded: 0 });
  });

  it("règles enregistrées : colonnes équivalentes relues ; forme inattendue refusée", () => {
    expect(parseSalesRules(RULES)).toEqual(RULES);
    expect(parseSalesRules({ ...RULES, aliases: [{ from: "somme", to: "Somme" }] })).toBeNull();
    expect(parseSalesRules(SALES_RULES)).not.toHaveProperty("aliases");
  });

  it("formulaire : colonne équivalente saisie, incomplète ou inconnue refusée", () => {
    const form = (extra: Record<string, string>) => {
      const f = new FormData();
      f.set("line-0-label", "Crédit frais de services"); f.set("line-0-c0-col", "TYPE_DE_FACTURE"); f.set("line-0-c0-val", "Collecte");
      for (const [k, v] of Object.entries(extra)) f.set(k, v);
      return f;
    };
    const columns = ["type_de_facture", "somme", "Encours de projet"];
    expect(salesRulesFromForm(form({ "alias-0-from": "Encours de projet", "alias-0-to": "somme" }), columns).aliases).toEqual([{ from: "Encours de projet", to: "somme" }]);
    expect(() => salesRulesFromForm(form({ "alias-0-from": "Encours de projet" }), columns)).toThrow(SalesRulesError);
    // Clients équivalents : une ligne « nom lu = nom retenu » ; ligne mal écrite ou noms déjà identiques refusés.
    expect(salesRulesFromForm(form({ customerAliases: "AMARENCO FRANCE = AMARENCO\n\nCHANEL COORDINATION = CHANEL" }), columns).customerAliases).toEqual([{ from: "AMARENCO FRANCE", to: "AMARENCO" }, { from: "CHANEL COORDINATION", to: "CHANEL" }]);
    expect(() => salesRulesFromForm(form({ customerAliases: "AMARENCO FRANCE" }), columns)).toThrow(/nom lu = nom retenu/);
    expect(() => salesRulesFromForm(form({ customerAliases: "Élan = ELAN" }), columns)).toThrow(/déjà identiques/);
    expect(() => salesRulesFromForm(form({ "alias-0-from": "inconnue", "alias-0-to": "somme" }), columns)).toThrow(/absente/);
  });
});

describe("comparaison N / N-1", () => {
  it("janvier-février : CA 925,00 contre 700,00, écart +225,00 (+32,1 %) ; 2025 complet n.d. (avril-décembre non couverts)", async () => {
    const { invoices } = await load();
    const c = compareRevenue(invoices, RULES, ["2026-01", "2026-02"], covered)!;
    expect(c).toMatchObject({ year: 2026, previousYear: 2025 });
    expect(c.total.current["2026-01"].cents).toBe(82_500);
    expect(c.total.previous["2026-01"].cents).toBe(62_000);
    expect(c.total.previous["2026-02"].cents).toBe(8_000);
    expect([c.total.currentTotal.cents, c.total.previousTotal.cents, c.total.gap.cents]).toEqual([92_500, 70_000, 22_500]);
    expect(c.total.gapShare).toBeCloseTo(225 / 700, 10);
    expect(c.total.previousFullYear.cents).toBeNull();
    expect(c.total.previousFullYear.reason).toMatch(/04\/2025/);
    expect(c.uncovered).toEqual({ current: [], previous: [], previousFullYear: ["2025-04", "2025-05", "2025-06", "2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12"] });
  });

  it("par ligne d'activité : écarts au centime, écart % n.d. quand N-1 est nul ; volume 12 000,00 contre 9 000,00", async () => {
    const { invoices } = await load();
    const c = compareRevenue(invoices, RULES, ["2026-01", "2026-02"], covered)!;
    const by = Object.fromEntries(c.lines!.map((l) => [l.label, [l.currentTotal.cents, l.previousTotal.cents, l.gap.cents, l.gapShare === null ? null : Math.round(l.gapShare * 1000) / 1000]]));
    expect(by).toEqual({
      "Crédit frais de services": [80_000, 60_000, 20_000, 0.333],
      Dons: [16_000, 8_000, 8_000, 1],
      "Crédit frais de gestion": [2_500, 2_000, 500, 0.25],
      Pénalités: [4_000, 0, 4_000, null],
      Sponsor: [0, 0, 0, null],
      "Sans ligne d'activité": [-10_000, 0, -10_000, null],
    });
    expect([c.volume!.currentTotal.cents, c.volume!.previousTotal.cents, c.volume!.gap.cents]).toEqual([1_200_000, 900_000, 300_000]);
  });

  it("clients distincts : 4 en janvier-février 2026 (CA moyen 231,25 €), 2 en 2025 (350,00 €) ; n.d. si un mois n'est pas couvert", async () => {
    const { invoices } = await load();
    const c = compareRevenue(invoices, RULES, ["2026-01", "2026-02"], covered)!;
    expect(c.customers).toEqual({ current: 4, previous: 2 });
    expect(c.total.currentTotal.cents! / c.customers.current!).toBe(23_125);
    expect(c.total.previousTotal.cents! / c.customers.previous!).toBe(35_000);
    const r = buildRevenue(invoices, RULES, ["2026-01", "2026-02"]);
    expect(r.customersByMonth).toEqual({ "2026-01": 1, "2026-02": 3 });
    const gap = compareRevenue(invoices, RULES, ["2026-01", "2026-02", "2026-03"], covered)!;
    expect(gap.customers.current).toBeNull();
  });

  it("dossiers mis en service : factures des lignes du volume ; 2026 janv. 1, févr. 1 contre 2025 janv. 1, févr. 1 ; mois non couvert n.d.", async () => {
    const { invoices } = await load();
    const r = buildRevenue(invoices, RULES, ["2026-01", "2026-02"]);
    expect(r.launches).toEqual({ lines: [{ label: "Crédit frais de services", total: 1 }, { label: "Dons", total: 1 }], total: 2, byMonth: { "2026-01": 1, "2026-02": 1 } });
    const c = compareRevenue(invoices, RULES, ["2026-01", "2026-02"], covered)!;
    expect(c.launches).toMatchObject({ current: { "2026-01": 1, "2026-02": 1 }, previous: { "2026-01": 1, "2026-02": 1 }, currentTotal: 2, previousTotal: 2 });
    const mar = compareRevenue(invoices, RULES, ["2026-01", "2026-02", "2026-03"], covered)!;
    expect(mar.launches!.current["2026-03"]).toBeNull();
    expect(mar.launches!.previous["2026-03"]).toBe(1);
    expect(mar.launches!.currentTotal).toBeNull();
    expect(buildRevenue(invoices, { ...RULES, lines: RULES.lines.map((l) => ({ ...l, volume: false })), volumeColumn: null }, ["2026-01"]).launches).toBeNull();
  });

  it("un mois non couvert est n.d., jamais zéro : mars 2026 (aucun fichier) rend le cumul et l'écart n.d.", async () => {
    const { invoices } = await load();
    const c = compareRevenue(invoices, RULES, ["2026-01", "2026-02", "2026-03"], covered)!;
    expect(c.total.current["2026-03"]).toEqual({ cents: null, reason: "Aucun fichier de factures en vigueur ne couvre 03/2026." });
    expect(c.total.previous["2026-03"].cents).toBe(30_000);
    expect(c.total.currentTotal.cents).toBeNull();
    expect(c.total.gap.cents).toBeNull();
    expect(c.uncovered.current).toEqual(["2026-03"]);
  });

  it("sans fichier N-1 : toute la colonne N-1 est n.d.", async () => {
    const { cur } = await load();
    const c = compareRevenue(cur.invoices, RULES, ["2026-01", "2026-02"], coveredMonths([{ firstDate: "2026-01-15", lastDate: "2026-02-28" }]))!;
    expect(c.total.previousTotal.cents).toBeNull();
    expect(c.uncovered.previous).toEqual(["2025-01", "2025-02"]);
  });

  it("mois couverts : du mois de la première au mois de la dernière facture, à cheval sur deux années", () => {
    expect([...coveredMonths([{ firstDate: "2025-11-30", lastDate: "2026-02-01" }])]).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(coveredMonths([{ firstDate: null, lastDate: null }]).size).toBe(0);
  });
});

describe("couleurs des graphiques (charte de l'espace)", () => {
  const form = (extra: Record<string, string>) => {
    const f = new FormData();
    f.set("line-0-label", "Crédit frais de services"); f.set("line-0-c0-col", "type_de_facture"); f.set("line-0-c0-val", "Collecte");
    for (const [k, v] of Object.entries(extra)) f.set(k, v);
    return f;
  };
  it("saisie : #RRGGBB ou RRGGBB, casse indifférente ; vide = charte de Clair ; forme invalide refusée", () => {
    const rules = salesRulesFromForm(form({ colorSeries: "#0000FF, 00aa00", colorUp: "00AA00", colorCurrent: "#00aa00", colorPrevious: "#FF8800" }), ["type_de_facture"]);
    expect(rules.colors).toEqual({ series: ["#0000ff", "#00aa00"], up: "#00aa00", down: null, current: "#00aa00", previous: "#ff8800" });
    expect(salesRulesFromForm(form({}), ["type_de_facture"])).not.toHaveProperty("colors");
    expect(() => salesRulesFromForm(form({ colorUp: "vert" }), ["type_de_facture"])).toThrow(/#RRGGBB/);
    expect(() => salesRulesFromForm(form({ colorSeries: "#000001 #000002 #000003 #000004 #000005 #000006 #000007" }), ["type_de_facture"])).toThrow(/6 au plus/);
    expect(parseSalesRules(rules)).toEqual(rules);
    expect(parseSalesRules({ ...rules, colors: { series: ["red"], up: null, down: null } })).toBeNull();
  });
});

describe("plusieurs fichiers en vigueur", () => {
  it("un fichier ne remplace que ceux dont la période chevauche la sienne (au mois près)", () => {
    const f2026 = { firstDate: "2026-01-15", lastDate: "2026-11-30" };
    expect(overlaps(f2026, "2025-01-10", "2025-12-31")).toBe(false);
    expect(overlaps(f2026, "2025-06-01", "2026-01-02")).toBe(true);
    expect(overlaps(f2026, "2026-11-01", "2026-12-31")).toBe(true);
    expect(overlaps({ firstDate: null, lastDate: null }, "2025-01-10", "2025-12-31")).toBe(true);
  });

  it("synthèse : totaux additionnés, période réunie, colonnes réunies sans doublon de casse", () => {
    const file = (first: string, last: string, ht: number, attributes: string[]): SalesFileInForce => ({ syncId: first, filename: `${first}.xlsx`, appliedAt: null, invoiceCount: 1,
      summary: { mode: "additive", files: [], invoiceCount: 2, htCents: ht, firstDate: first, lastDate: last, profile: { format: "xlsx", columns: {}, attributes }, anomalies: [], anomalyCount: 1, collections: [], months: [first.slice(0, 7)] } });
    const m = mergeSummaries([file("2025-01-10", "2025-12-31", 100, ["Echeance", "Encours de projet"]), file("2026-01-15", "2026-11-30", 200, ["echeance", "somme"])]);
    expect(m).toMatchObject({ invoiceCount: 4, htCents: 300, firstDate: "2025-01-10", lastDate: "2026-11-30", anomalyCount: 2, months: ["2025-01", "2026-01"] });
    expect(m.profile!.attributes).toEqual(["Echeance", "Encours de projet", "somme"]);
  });
});

describe("revenus complémentaires", () => {
  it("ne remplacent que des fichiers de même nature", () => {
    expect(sameKind({}, false)).toBe(true);
    expect(sameKind({}, true)).toBe(false);
    expect(sameKind({ complement: true }, true)).toBe(true);
    expect(sameKind({ complement: true }, false)).toBe(false);
  });
});
