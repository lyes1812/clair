import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActualNonRecurringBreakdown, nonRecurringTileReading } from "@/components/ActualNonRecurringBreakdown";
import type { LiveNonRecurring, LiveNonRecurringEntry } from "@/lib/payroll/live-non-recurring";
import type { RcPayslipPeriod } from "@/lib/payroll/rc-payslips";

const entry = (kind: LiveNonRecurringEntry["kind"], amount: number | null, patch: Partial<LiveNonRecurringEntry> = {}): LiveNonRecurringEntry => ({
  month: "2026-02", kind, amount, reason: null, estimated: false, ...patch,
});
const model = (entries: readonly LiveNonRecurringEntry[], patch: Partial<LiveNonRecurring> = {}): LiveNonRecurring => ({
  rows: [], sourceRows: [], entries, count: entries.length,
  raw: 1_000_000, nonRecurring: null, adjusted: null, reasons: [], ...patch,
});
const period = (patch: Partial<RcPayslipPeriod> = {}): RcPayslipPeriod => ({
  status: "not-read", amountCents: null, identifiedCount: 0, mergedCount: 0, reviewCount: 0,
  reason: null, rows: [], costStatus: "not-read", chargedCents: null, employerChargesCents: null, costReason: null, ...patch,
});
const render = (live: LiveNonRecurring, rc = period()) => renderToStaticMarkup(createElement(ActualNonRecurringBreakdown, { live, rc }));
const category = (html: string, kind: "rc" | "tuilage") => html.match(new RegExp(`<div data-testid="ms-non-recurring-${kind}">([\\s\\S]*?)<\\/div>`))?.[1] ?? "";

describe("détail RC et tuilages de la vignette — données fictives", () => {
  it("met en avant le nominal connu avec sa nature, sans le présenter comme un total chargé", () => {
    const live = model([entry("rupture-conventionnelle", null)]);
    const rc = period({ status: "value", amountCents: 100_000 });
    expect(nonRecurringTileReading(live, rc)).toEqual({ amount: 100_000, lead: "Indemnités RC · hors charges", empty: "" });
    expect(live.nonRecurring).toBeNull();
    expect(nonRecurringTileReading(model(live.entries, { nonRecurring: 130_000 }), rc)).toMatchObject({ amount: 130_000, lead: "Total chargé identifié · détail" });
    expect(nonRecurringTileReading(model(live.entries, { nonRecurring: 0 }), rc).amount).toBe(0);
    expect(nonRecurringTileReading(model([]), period())).toMatchObject({ amount: null, empty: "À compléter" });
    expect(nonRecurringTileReading(model([]), period({ status: "none" }))).toMatchObject({ amount: null, empty: "Aucun identifié" });
  });
  it("lit les entrées fusionnées une fois, sans réadditionner déclaration et bulletin RC", () => {
    const live = model([entry("rupture-conventionnelle", 130_000), entry("tuilage", 20_000)], {
      nonRecurring: 150_000, adjusted: 850_000,
      rows: [{ event: { id: "11111111-1111-4111-8111-111111111111", syncId: "22222222-2222-4222-8222-222222222222", month: "2026-02", kind: "rupture-conventionnelle", chargedCents: 130_000, contractKeys: ["CONTRAT_PRIVE_FICTIF"], note: "NOTE_PRIVEE_FICTIVE" }, amount: 130_000, reason: null }],
      sourceRows: [{ month: "2026-02", kind: "rupture-conventionnelle", amount: 130_000, reason: null, contractKey: "CONTRAT_PRIVE_FICTIF", payslipId: "PDF_PRIVE_FICTIF" }],
    });
    const rc = period({ status: "value", amountCents: 100_000, costStatus: "value", chargedCents: 130_000, employerChargesCents: 30_000 });
    const before = JSON.stringify({ live, rc });
    const html = render(live, rc);
    expect(category(html, "rc")).toContain("RC · coût chargé");
    expect(category(html, "rc")).toContain('data-money-cents="130000"');
    expect(category(html, "rc")).not.toContain('data-money-cents="260000"');
    expect(category(html, "tuilage")).toContain('data-money-cents="20000"');
    expect(html).not.toMatch(/CONTRAT_PRIVE|NOTE_PRIVEE|PDF_PRIVE|11111111-1111|22222222-2222/);
    expect(JSON.stringify({ live, rc })).toBe(before);
  });

  it("distingue l’indemnité RC hors charges du tuilage connu sans compléter le total chargé", () => {
    const live = model([entry("rupture-conventionnelle", null, { reason: "Contributions à vérifier" }), entry("tuilage", 20_000)]);
    const rc = period({ status: "value", amountCents: 100_000, costStatus: "review" });
    const html = render(live, rc);
    expect(category(html, "rc")).toContain("RC · indemnités");
    expect(category(html, "rc")).toContain('data-money-cents="100000"');
    expect(category(html, "rc")).toContain("hors charges");
    expect(category(html, "rc")).toContain("Coût chargé à vérifier");
    expect(category(html, "tuilage")).toContain('data-money-cents="20000"');
    expect(html).not.toContain('data-money-cents="120000"');
    expect(live.nonRecurring).toBeNull();
  });

  it("distingue l’absence d’identification et un zéro explicitement confirmé", () => {
    const empty = render(model([]), period({ status: "none" }));
    expect(category(empty, "rc")).toContain("Aucune RC identifiée");
    expect(category(empty, "tuilage")).toContain("Tuilages : aucun identifié");
    expect(empty).not.toContain("data-money-cents");
    const zero = render(model([entry("rupture-conventionnelle", 0), entry("tuilage", 0)]));
    expect(category(zero, "rc")).toContain('data-money-cents="0"');
    expect(category(zero, "tuilage")).toContain('data-money-cents="0"');
    const nominalZero = render(model([]), period({ status: "value", amountCents: 0 }));
    expect(category(nominalZero, "rc")).toContain('data-money-cents="0"');
    expect(category(nominalZero, "rc")).toContain("hors charges");
  });

  it.each(["Une autre lecture de paie", "Pas ventilé par service", "", "Coût déjà compris dans le tuilage"])("ne reprend pas un montant bloqué par le résolveur (%s)", (reason) => {
    const live = model([entry("rupture-conventionnelle", 130_000, { reason }), entry("tuilage", 20_000, { reason })], {
      rows: [{ event: { id: "11111111-1111-4111-8111-111111111111", syncId: "22222222-2222-4222-8222-222222222222", month: "2026-02", kind: "tuilage", chargedCents: 765_432, contractKeys: ["ENTRANT_PRIVE_FICTIF", "SORTANT_PRIVE_FICTIF"], note: "NOTE_PRIVEE_FICTIVE" }, amount: null, reason }],
      sourceRows: [{ month: "2026-02", kind: "rupture-conventionnelle", amount: 654_321, reason, contractKey: "CONTRAT_PRIVE_FICTIF", payslipId: "PDF_PRIVE_FICTIF" }],
    });
    const html = render(live);
    expect(category(html, "rc")).toContain("RC : n.d.");
    expect(category(html, "tuilage")).toContain("Tuilages : n.d.");
    expect(html).not.toContain("data-money-cents");
    expect(html).not.toContain(reason || "ABSENT_PRIVATE_MARKER");
    expect(html).not.toMatch(/ENTRANT_PRIVE|SORTANT_PRIVE|CONTRAT_PRIVE|NOTE_PRIVEE|PDF_PRIVE/);
  });

  it("signale l’estimation calendaire et ne révèle aucune provenance individuelle", () => {
    const html = render(model([entry("tuilage", 20_000), entry("tuilage", 30_000, { estimated: true })]));
    expect(category(html, "tuilage")).toContain('data-money-cents="50000"');
    expect(category(html, "tuilage")).toContain("estimation calendaire");
    expect(category(render(model([entry("tuilage", 20_000)])), "tuilage")).not.toContain("estimation calendaire");
  });

  it("conserve une catégorie n.d. si une seule de ses entrées est inconnue", () => {
    const html = render(model([entry("tuilage", 20_000), entry("tuilage", null)]));
    expect(category(html, "tuilage")).toContain("Tuilages : n.d.");
    expect(category(html, "tuilage")).not.toContain("data-money-cents");
  });

  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN, Number.POSITIVE_INFINITY])("rejette les montants non sûrs (%s) avant BigInt", (amount) => {
    const html = render(model([entry("rupture-conventionnelle", amount), entry("tuilage", amount)]), period({ amountCents: amount }));
    expect(html).not.toContain("data-money-cents");
    expect(category(html, "rc")).toContain("RC : n.d.");
    expect(category(html, "tuilage")).toContain("Tuilages : n.d.");
  });

  it("ne présente pas un total de catégorie dépassant la précision entière sûre", () => {
    const html = render(model([entry("rupture-conventionnelle", Number.MAX_SAFE_INTEGER), entry("rupture-conventionnelle", 1), entry("tuilage", Number.MAX_SAFE_INTEGER), entry("tuilage", 1)]));
    expect(html).not.toContain("data-money-cents");
    expect(category(html, "rc")).toContain("RC : n.d.");
    expect(category(html, "tuilage")).toContain("Tuilages : n.d.");
  });
});
