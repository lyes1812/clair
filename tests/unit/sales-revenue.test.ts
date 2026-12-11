import { describe, expect, it } from "vitest";
import { parseSalesFile, SalesError } from "@/lib/sales/parser";
import { buildRevenue, classify, parseSalesRules } from "@/lib/sales/revenue";
import { SALES_RULES, SALES_ROWS, salesCsv, salesXlsx } from "@/lib/sales/fixture";

const enc = (s: string) => new TextEncoder().encode(s);
const JAN = "2026-01", FEB = "2026-02";
const cents = (row: { months: Record<string, { cents: number | null }>; total: { cents: number | null } }) => [row.months[JAN].cents, row.months[FEB].cents, row.total.cents];

describe("factures clients : lecture", () => {
  it("CSV : colonnes reconnues, autres colonnes gardées en attributs, montants au centime, anomalie HT + TVA ≠ TTC signalée", async () => {
    const r = await parseSalesFile(enc(salesCsv()));
    expect(r.profile.columns).toEqual({ number: "numero_de_facture", date: "date_de_la_facture", customer: "nom_du_client", ht: "montant_fees_ht", vat: "montant_tva", ttc: "montant_ttc" });
    expect(r.profile.attributes).toEqual(["type_de_facture", "type_de_collecte", "pays", "somme"]);
    expect(r.invoices).toHaveLength(6);
    expect(r.invoices[0]).toMatchObject({ number: "F-001", date: "2026-01-15", customer: "Ferme fictive A", htCents: 80_000, vatCents: 16_000, ttcCents: 96_000, attributes: { type_de_facture: "Collecte", somme: "10000.00" } });
    expect(r.invoices[5]).toMatchObject({ htCents: -10_000, attributes: { somme: "" } });
    expect(r.anomalies).toEqual([expect.objectContaining({ number: "F-004", kind: "ht_vat_ttc" })]);
    expect(r.anomalyCount).toBe(1);
  });

  it("XLSX : nombres natifs, mêmes factures et mêmes attributs", async () => {
    const csv = await parseSalesFile(enc(salesCsv()));
    const x = await parseSalesFile(await salesXlsx());
    expect(x.invoices.map(({ line: _l, attributes, ...i }) => ({ ...i, somme: attributes.somme }))).toEqual(csv.invoices.map(({ line: _l, attributes, ...i }) => ({ ...i, somme: attributes.somme.replace(/\.00$/, "") })));
  });

  it("refus : n° de facture en double, date illisible, en-tête inconnu", async () => {
    await expect(parseSalesFile(enc(salesCsv([...SALES_ROWS, SALES_ROWS[0]])))).rejects.toThrow(/F-001 présente deux fois/);
    await expect(parseSalesFile(enc(salesCsv([["F-9", "31-02-2026", ...SALES_ROWS[0].slice(2)]])))).rejects.toThrow(/date de facture illisible/);
    await expect(parseSalesFile(enc("a;b;c\n1;2;3\n"))).rejects.toBeInstanceOf(SalesError);
  });
});

describe("factures clients : chiffre d'affaires (cas de référence écrit à la main)", () => {
  const months = [JAN, FEB];
  it("CA HT, TVA et TTC par mois", async () => {
    const { invoices } = await parseSalesFile(enc(salesCsv()));
    const r = buildRevenue(invoices, SALES_RULES, months);
    expect(r.invoiceCount).toBe(6);
    expect(cents(r.ht)).toEqual([82_500, 10_000, 92_500]);
    expect(cents(r.vat)).toEqual([16_500, 1_200, 17_700]);
    expect(cents(r.ttc)).toEqual([99_000, 12_000, 111_000]);
  });

  it("lignes d'activité : première règle vraie, facture sans règle isolée", async () => {
    const { invoices } = await parseSalesFile(enc(salesCsv()));
    expect(classify(invoices[5], SALES_RULES)).toBeNull();
    const r = buildRevenue(invoices, SALES_RULES, months);
    expect(r.lines!.map((l) => [l.label, ...cents(l)])).toEqual([
      ["Crédit frais de services", 80_000, 0, 80_000],
      ["Dons", 0, 16_000, 16_000],
      ["Crédit frais de gestion", 2_500, 0, 2_500],
      ["Pénalités", 0, 4_000, 4_000],
      ["Sponsor", 0, 0, 0],
    ]);
    expect(cents(r.unclassified!)).toEqual([0, -10_000, -10_000]);
    expect(r.unclassified!.count).toBe(1);
  });

  it("volume d'affaires : collectes seulement, autres lignes à part", async () => {
    const { invoices } = await parseSalesFile(enc(salesCsv()));
    const v = buildRevenue(invoices, SALES_RULES, months).volume!;
    expect(cents(v.total)).toEqual([1_000_000, 200_000, 1_200_000]);
    expect(v.outside.map((o) => [o.label, o.total.cents])).toEqual([["Crédit frais de gestion", 50_000], ["Pénalités", 4_000], ["Sponsor", 150_000]]);
  });

  it("France / export par la colonne pays", async () => {
    const { invoices } = await parseSalesFile(enc(salesCsv()));
    const g = buildRevenue(invoices, SALES_RULES, months).geo!;
    expect(cents(g.domestic)).toEqual([82_500, 6_000, 88_500]);
    expect(cents(g.export)).toEqual([0, 4_000, 4_000]);
    expect(g.exportByValue).toEqual([{ value: "BE", total: { cents: 4_000, reason: null }, count: 1 }]);
  });

  it("sans règle : ventilation, volume et export n.d. ; volume vide sur une ligne suivie : n.d. avec la raison", async () => {
    const { invoices } = await parseSalesFile(enc(salesCsv()));
    const r = buildRevenue(invoices, null, months);
    expect(r.lines).toBeNull();
    expect(r.volume).toBeNull();
    expect(r.geo).toBeNull();
    expect(r.ht.total.cents).toBe(92_500);
    const rules = { ...SALES_RULES, lines: [...SALES_RULES.lines, { label: "Avoirs", when: [{ column: "type_de_facture", value: "Avoir" }], volume: true }] };
    const v = buildRevenue(invoices, rules, months).volume!;
    expect(v.total.months[FEB]).toEqual({ cents: null, reason: "« somme » vide (1 facture(s))" });
    expect(v.total.months[JAN].cents).toBe(1_000_000);
  });

  it("top clients au centime", async () => {
    const { invoices } = await parseSalesFile(enc(salesCsv()));
    const c = buildRevenue(invoices, SALES_RULES, months).customers;
    expect(c.map((x) => [x.customer, x.total.cents, x.count])).toEqual([["Ferme fictive A", 82_500, 2], ["Ferme fictive B", 6_000, 2], ["Ferme fictive C", 4_000, 1], ["Partenaire fictif", 0, 1]]);
  });

  it("règles enregistrées : forme stricte, rien n'est complété", () => {
    expect(parseSalesRules(SALES_RULES)).toEqual(SALES_RULES);
    expect(parseSalesRules({ ...SALES_RULES, lines: [{ label: "X", when: [], volume: false }] })).toBeNull();
    expect(parseSalesRules({ ...SALES_RULES, lines: [SALES_RULES.lines[0], SALES_RULES.lines[0]] })).toBeNull();
    expect(parseSalesRules({ version: 2 })).toBeNull();
  });
});

describe("factures clients : arrondis et formulaire des correspondances", () => {
  it("un écart d'un centime est un arrondi de TVA, pas une anomalie", async () => {
    const r = await parseSalesFile(enc(salesCsv([["F-1", "01-03-2026", "Collecte", "Prêt", "Ferme fictive A", "FR", "1", "10.00", "2.00", "12.01"]])));
    expect(r.anomalyCount).toBe(0);
    expect(r.warnings.join(" ")).toMatch(/1 facture\(s\) où HT \+ TVA et TTC diffèrent d'un centime/);
  });

  it("formulaire : lignes lues dans l'ordre, colonnes vérifiées, aucune ligne sans condition", async () => {
    const { salesRulesFromForm } = await import("@/lib/sales/revenue");
    const cols = ["type_de_facture", "type_de_collecte", "pays", "somme"];
    const f = new FormData();
    SALES_RULES.lines.forEach((l, i) => {
      f.set(`line-${i}-label`, l.label);
      l.when.forEach((c, j) => { f.set(`line-${i}-c${j}-col`, c.column); f.set(`line-${i}-c${j}-val`, c.value); });
      if (l.volume) f.set(`line-${i}-volume`, "on");
    });
    f.set("volumeColumn", "somme"); f.set("geoColumn", "pays"); f.set("domestic", "FR, RE");
    expect(salesRulesFromForm(f, cols)).toEqual(SALES_RULES);
    f.set("line-7-label", "Sans condition");
    expect(() => salesRulesFromForm(f, cols)).toThrow(/au moins une condition/);
    f.delete("line-7-label");
    f.set("geoColumn", "inconnue");
    expect(() => salesRulesFromForm(f, cols)).toThrow(/absente du fichier/);
  });
});
