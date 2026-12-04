import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/lib/rh/payfit-insights", async original => ({ ...(await original<typeof import("@/lib/rh/payfit-insights")>()), loadPayfitInsights: (...args: unknown[]) => m.load(...args) }));
import { loadPyramidBirthDates, mergeBirthDates } from "@/lib/rh/pyramid-birth-dates";
import { demographyIdentity } from "@/lib/rh/demography-store";
import { buildPayfitInsights } from "@/lib/rh/payfit-insights";
import type { PersonDraft, RhBuildInputs } from "@/lib/rh/referential/types";
const person = { personKey: "payfit:P1", externalId: "P1", identifierKind: "payfit", siren: "000000000" } as PersonDraft;
const snapshot = buildPayfitInsights({ syncId: "fictif-sync", companyId: "company-fictive", readAt: "2026-12-04T10:00:00Z", records: [{ collection: "collaborators", key: "P1", data: { id: "P1", birthDate: "1988-06-01", gender: "female" } }] });
const inputs = { source: "payfit", syncId: "fictif-sync" } as RhBuildInputs;
const manual = { source: "payfit" as const, personKey: person.personKey, identity: demographyIdentity(person), birthDate: "1987-05-01", sourceLabel: "Correction documentaire fictive" };
beforeEach(() => { vi.clearAllMocks(); m.load.mockResolvedValue(snapshot); });
describe("Pyramide : dates API et corrections documentées", () => {
  it("utilise les dates exactes de la photographie liée, sans écrire de complément", async () => {
    const data = await loadPyramidBirthDates({ workspaceId: "w-fictif", source: "payfit", inputs, persons: [person], settings: { revision: 0, entries: [] } });
    expect([...data.dates]).toEqual([[person.personKey, "1988-06-01"]]);
    expect(m.load).toHaveBeenCalledWith("w-fictif", "fictif-sync");
    expect(data.readAt).toBe("2026-12-04T10:00:00Z");
  });
  it("conserve une correction manuelle liée à la bonne identité et signale le conflit", async () => {
    const settings = { revision: 2, entries: [manual] };
    const data = await loadPyramidBirthDates({ workspaceId: "w-fictif", source: "payfit", inputs, persons: [person], settings });
    expect(data.dates.get(person.personKey)).toBe(manual.birthDate); expect(data.conflicts).toBe(1);
    expect(settings).toEqual({ revision: 2, entries: [manual] });
    const stale = await loadPyramidBirthDates({ workspaceId: "w-fictif", source: "payfit", inputs, persons: [person], settings: { revision: 2, entries: [{ ...manual, identity: "0".repeat(64) }] } });
    expect(stale.dates.get(person.personKey)).toBe("1988-06-01");
  });
  it("ne rapproche jamais une naissance PayFit d’une personne DSN", async () => {
    const dsn = { ...person, personKey: "dsn:P1", identifierKind: "nir" } as PersonDraft;
    const data = await loadPyramidBirthDates({ workspaceId: "w-fictif", source: "dsn", persons: [dsn], settings: { revision: 0, entries: [] } });
    expect(data.dates.size).toBe(0); expect(m.load).not.toHaveBeenCalled();
  });
  it("un dossier API illisible garde les déclarations valides et une notice sans contenu source", async () => {
    m.load.mockRejectedValue(new Error("CONTENU_FICTIF_SECRET"));
    const data = await loadPyramidBirthDates({ workspaceId: "w-fictif", source: "payfit", inputs, persons: [person], settings: { revision: 2, entries: [manual] } });
    expect(data.dates.get(person.personKey)).toBe(manual.birthDate); expect(data.notice).toContain("indisponible ou illisible");
    expect(data.notice).not.toContain("CONTENU_FICTIF_SECRET"); expect(data.readAt).toBeNull();
  });
  it("une autre photographie API n’est pas substituée à une lecture indisponible", async () => {
    m.load.mockResolvedValue({ kind: "nd", reason: "La lecture a changé." });
    const data = await loadPyramidBirthDates({ workspaceId: "w-fictif", source: "payfit", inputs, persons: [person], settings: { revision: 0, entries: [] } });
    expect(data.dates.size).toBe(0); expect(data.notice).toBe("La lecture a changé.");
  });
  it("la fusion ne modifie aucun registre d’origine", () => {
    const api = new Map([["P1", "1988-06-01"]]), declared = new Map([["P1", "1987-05-01"]]);
    expect(mergeBirthDates(api, declared).dates.get("P1")).toBe("1987-05-01");
    expect(api.get("P1")).toBe("1988-06-01"); expect(declared.get("P1")).toBe("1987-05-01");
  });
});
