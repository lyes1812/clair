import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyCounterUnits, type CounterUnitsDocument } from "@/lib/payroll/counter-unit-settings";

const A = "00000000-0000-4000-8000-000000000001", B = "00000000-0000-4000-8000-000000000002";
const m = vi.hoisted(() => ({ selected: "", scoped: "", documents: new Map<string, unknown>(), load: vi.fn(), save: vi.fn() }));
vi.mock("@/db/workspace-scope", () => ({ currentCompanyId: async () => m.scoped || m.selected, withCompanyScope: async (_w: string, company: string, fn: () => Promise<unknown>) => { const before = m.scoped; m.scoped = company; try { return await fn(); } finally { m.scoped = before; } } }));
vi.mock("@/lib/reporting/company-document-store", () => ({ CompanyDocumentError: class extends Error {}, loadCompanyDocument: (...args: unknown[]) => m.load(...args), saveCompanyDocument: (...args: unknown[]) => m.save(...args) }));
import { CompanyDocumentError, CounterUnitSettingsError, confirmCounterUnit, disableCounterUnit, loadCounterUnits } from "@/lib/payroll/counter-unit-settings-store";
const input = { counter: "cpN" as const, unit: "jours-ouvres" as const, from: "2025-01", to: "2026-11" };
const document = (company = A) => m.documents.get(company) as CounterUnitsDocument | undefined;

beforeEach(() => {
  vi.clearAllMocks(); m.selected = A; m.scoped = ""; m.documents.clear();
  m.load.mockImplementation(async (_w, _key, parse, empty) => { const raw = m.documents.get(m.scoped || m.selected); if (raw === undefined) return empty(); const parsed = parse(raw); if (!parsed) throw new CompanyDocumentError("Dossier illisible."); return parsed; });
  m.save.mockImplementation(async (_w, _actor, _key, expected, next, parse) => {
    const company = m.scoped || m.selected;
    if ((document(company)?.revision ?? 0) !== expected) throw new CompanyDocumentError("Le dossier a changé.");
    if (!parse(next)) throw new CompanyDocumentError("Dossier invalide.");
    m.documents.set(company, { ...next, revision: expected + 1 }); return expected + 1;
  });
});

describe("Unité confirmée : dossier minimal de la société", () => {
  it("ne crée aucune règle par défaut et refuse un dossier illisible", async () => {
    expect(await loadCounterUnits("espace-fictif")).toEqual(emptyCounterUnits());
    m.documents.set(A, { version: 1, revision: 0, rules: "INTERDIT_FICTIF" });
    await expect(loadCounterUnits("espace-fictif")).rejects.toThrow("illisible");
    expect(m.save).not.toHaveBeenCalled();
  });
  it("confirme avec identité et date serveur et audite seulement la révision et le nombre de règles", async () => {
    const before = Date.now();
    const next = await confirmCounterUnit("espace-fictif", "acteur-fictif", 0, input);
    expect(next.revision).toBe(1); expect(next.rules).toHaveLength(1);
    expect(next.rules[0]).toMatchObject({ ...input, active: true, confirmedBy: "acteur-fictif", id: expect.stringMatching(/^[a-f0-9-]{36}$/) });
    expect(Date.parse(next.rules[0].confirmedAt)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(next.rules[0].confirmedAt)).toBeLessThanOrEqual(Date.now());
    const args = m.save.mock.calls[0];
    expect(args.slice(0, 4)).toEqual(["espace-fictif", "acteur-fictif", "rh.payroll.counterUnits.v1", 0]);
    expect(args[6]).toEqual({ operation: "counter-unit-confirmed", itemCount: 1 });
    expect(args[6]).not.toHaveProperty("unit"); expect(args[6]).not.toHaveProperty("from");
  });
  it("ne modifie pas une autre société et garde celle capturée même si la sélection change", async () => {
    const originalLoad = m.load.getMockImplementation()!;
    m.load.mockImplementationOnce(async (...args) => { m.selected = B; return originalLoad(...args); });
    const a = await confirmCounterUnit("espace-fictif", "acteur-a", 0, input);
    expect(document(A)).toEqual(a); expect(document(B)).toBeUndefined();
    expect(await loadCounterUnits("espace-fictif")).toEqual(emptyCounterUnits());
    await confirmCounterUnit("espace-fictif", "acteur-b", 0, { ...input, unit: "hours" });
    expect(document(A)?.rules[0].unit).toBe("jours-ouvres"); expect(document(B)?.rules[0].unit).toBe("hours");
  });
  it("refuse les chevauchements sans toucher la confirmation en place", async () => {
    const first = await confirmCounterUnit("w", "acteur", 0, input);
    await expect(confirmCounterUnit("w", "acteur", 1, { ...input, from: "2026-11", to: "2026-12" })).rejects.toThrow(/déjà confirmée/);
    expect(document()).toEqual(first); expect(m.save).toHaveBeenCalledTimes(1);
    const distinct = await confirmCounterUnit("w", "acteur", 1, { ...input, counter: "rtt", unit: "hours" });
    expect(distinct.rules).toHaveLength(2);
  });
  it("remplace par une nouvelle règle et conserve la confirmation historique inactive", async () => {
    const first = await confirmCounterUnit("w", "acteur-initial", 0, input);
    const changed = await confirmCounterUnit("w", "acteur-nouveau", 1, { ...input, unit: "jours-ouvrables" }, first.rules[0].id);
    expect(changed.revision).toBe(2); expect(changed.rules).toHaveLength(2);
    expect(changed.rules[0]).toEqual({ ...first.rules[0], active: false });
    expect(changed.rules[1]).toMatchObject({ unit: "jours-ouvrables", active: true, confirmedBy: "acteur-nouveau" });
    expect(changed.rules[1].id).not.toBe(first.rules[0].id);
    expect(first.rules[0].active).toBe(true);
    await expect(confirmCounterUnit("w", "acteur", 2, input, first.rules[0].id)).rejects.toThrow(/plus active/);
  });
  it("désactive sans effacer l’historique, et ne désactive jamais un autre compteur ou une autre société", async () => {
    const first = await confirmCounterUnit("w", "acteur", 0, input);
    await expect(confirmCounterUnit("w", "acteur", 1, { ...input, counter: "rtt" }, first.rules[0].id)).rejects.toThrow(/compteur/);
    m.selected = B;
    await expect(disableCounterUnit("w", "acteur", 0, first.rules[0].id)).rejects.toThrow(/plus active/);
    expect(document(A)).toEqual(first); expect(document(B)).toBeUndefined();
    m.selected = A;
    const next = await disableCounterUnit("w", "acteur", 1, first.rules[0].id);
    expect(next.rules[0]).toEqual({ ...first.rules[0], active: false }); expect(next.revision).toBe(2);
    expect(m.save.mock.calls.at(-1)?.[6]).toEqual({ operation: "counter-unit-disabled", itemCount: 1 });
    await expect(disableCounterUnit("w", "acteur", 2, first.rules[0].id)).rejects.toThrow(/plus active/);
  });
  it("refuse un ancien formulaire avant sauvegarde et propage une collision CAS sans écrasement", async () => {
    const first = await confirmCounterUnit("w", "acteur", 0, input); m.save.mockClear();
    await expect(confirmCounterUnit("w", "acteur", 0, { ...input, counter: "rtt" })).rejects.toThrow(/autre onglet/);
    expect(m.save).not.toHaveBeenCalled();
    m.save.mockRejectedValueOnce(new CompanyDocumentError("Collision CAS fictive"));
    await expect(confirmCounterUnit("w", "acteur", 1, { ...input, counter: "rtt" })).rejects.toThrow("Collision CAS");
    expect(document()).toEqual(first);
  });
  it("refuse auteur, révision, ID et saisie arbitraires sans écrire", async () => {
    await expect(confirmCounterUnit("w", "", 0, input)).rejects.toBeInstanceOf(CounterUnitSettingsError);
    await expect(confirmCounterUnit("w", "acteur", -1, input)).rejects.toBeInstanceOf(CounterUnitSettingsError);
    await expect(confirmCounterUnit("w", "acteur", 0, { ...input, confirmedBy: "imposteur-fictif" } as typeof input)).rejects.toThrow(/Choisis/);
    await expect(confirmCounterUnit("w", "acteur", 0, input, "invalide")).rejects.toThrow(/invalide/);
    await expect(disableCounterUnit("w", "acteur", 0, "invalide")).rejects.toThrow(/invalide/);
    expect(m.save).not.toHaveBeenCalled();
  });
});
