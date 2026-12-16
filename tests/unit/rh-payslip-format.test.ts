import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { inspectRhPayslipRows, inspectRhPayslipFormat } from "@/lib/payroll/rh-payslip-format";
import { sha256 } from "@/lib/crypto";
import { fixturePayslipPdf } from "@/lib/connectors/payfit/fixture-payslips";
import type { RcPayslipTextRow } from "@/lib/payroll/rc-payslip-parser";
const m = vi.hoisted(() => ({ auth: vi.fn(), active: vi.fn(), connection: vi.fn(), configured: vi.fn(), rhScan: vi.fn(), rcScan: vi.fn(), fetch: vi.fn(), company: vi.fn(), scope: vi.fn() }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: m.auth }));
vi.mock("@/lib/connectors/sync", () => ({ activeSync: m.active, getConnection: m.connection, configuredPayfitClient: m.configured }));
vi.mock("@/lib/payroll/rh-payslips-store", () => ({ loadRhPayslipScan: m.rhScan }));
vi.mock("@/lib/payroll/rc-payslips-store", () => ({ getRcPayslipScan: m.rcScan }));
vi.mock("@/lib/connectors/payfit/payslips", () => ({ fetchPayFitPayslip: m.fetch }));
vi.mock("@/db/workspace-scope", () => ({ currentCompanyId: m.company, withCompanyScope: m.scope }));
import ControlePage from "@/app/e/[slug]/studio-rh/masse-salariale/controle-bulletins/page";

const row = (line: number, text: string, page = 1): RcPayslipTextRow => ({ page, line, items: [{ text, x: 20, y: 700 - line * 20, width: 120 }] });
describe("Diagnostic des compteurs : aucun contenu individuel", () => {
  it("ne rend que mots fermés et géométrie, jamais valeurs, dates, noms ou durées", () => {
    const data = inspectRhPayslipRows([row(1, "NOMPRIVE_FICTIF 1987-05-12 NIRPRIVE123456789"), row(2, "Ancienneté : 14 ans 7 mois et 12 jours"), row(3, "Date ancienneté : 09/03/2012"), row(4, "CP N-1 acquis pris solde 1234,56 NOMPRIVE_FICTIF"), row(5, "RTT en jours ouvrés 987,65")]);
    const json = JSON.stringify(data);
    for (const forbidden of ["NOMPRIVE", "NIRPRIVE", "123456789", "1987-05-12", "09/03/2012", "1234,56", "987,65", "14 ans", "7 mois", "12 jours"]) expect(json).not.toContain(forbidden);
    expect(data.rows[1].cells[0]).toMatchObject({ tokens: ["ANCIENNETE", "ANS", "MOIS", "JOURS"], durationUnits: { years: true, months: true, days: true }, hasNumber: true });
    expect(data.rows[2].numericCells[0].hasDatePattern).toBe(true);
    expect(data.rows[4].cells[0].tokens).toEqual(["RTT", "EN", "JOURS", "OUVRES"]);
  });
  it("ne prend que deux lignes voisines de même page et borne le diagnostic", () => {
    const data = inspectRhPayslipRows([row(1, "aucune ancre"), row(2, "CP N 98,76"), row(3, "sans ancre"), row(4, "sans ancre"), row(5, "hors voisinage"), row(6, "hors page", 2)]);
    expect(data.rows.map(row => row.line)).toEqual([1, 2, 3, 4]);
    expect(inspectRhPayslipRows([row(1, "RTT")] ).status).toBe("value");
    expect(inspectRhPayslipRows(Array.from({ length: 20_001 }, () => row(1, "RTT"))).status).toBe("review");
    expect(inspectRhPayslipRows([{ ...row(1, "RTT"), items: [{ text: "RTT", x: Infinity, y: 1, width: 20 }] }]).status).toBe("review");
  });
  it("un faux PDF reste indisponible sans rendre son texte", async () => {
    expect(await inspectRhPayslipFormat(new TextEncoder().encode("SECRET_FICTIF"))).toEqual({ version: "rh-format-v1", status: "review", pageCount: 0, rowCount: 0, rows: [] });
  });
});

const bytes = fixturePayslipPdf("2026-11", 123456, 12345, null);
const record = (person: string, month = "2026-11") => ({ collaboratorId: person, contractId: `CONTRAT-${person}`, payslipId: `PDF-${person}-${month}`, month, pdfHash: sha256(Buffer.from(bytes)) });
const scan = () => ({ status: "partial", payrollSyncId: "sync-fictif", companyId: "externe-fictive", closedMonths: ["2026-10", "2026-11"], records: [record("PERSONNE1"), record("PERSONNE1", "2026-10"), record("PERSONNE2"), record("PERSONNE3"), record("PERSONNE4")] });
const render = async () => renderToStaticMarkup(await ControlePage({ params: Promise.resolve({ slug: "espace-fictif" }), searchParams: Promise.resolve({ source: "rh" }) }));
beforeEach(() => {
  vi.resetAllMocks(); m.auth.mockResolvedValue({ workspace: { id: "espace-fictif" } }); m.company.mockResolvedValue("societe-fictive"); m.scope.mockImplementation(async (_w, _c, fn) => fn());
  m.rhScan.mockResolvedValue(scan()); m.active.mockResolvedValue({ id: "sync-fictif", summary: { company: { id: "externe-fictive" } } });
  m.connection.mockResolvedValue({ externalCompanyId: "externe-fictive", updatedAt: new Date("2026-12-05T10:00:00Z") }); m.configured.mockResolvedValue({ client: {}, companyId: "externe-fictive" }); m.fetch.mockResolvedValue(bytes);
});
describe("Diagnostic RH privé : société, source et empreinte", () => {
  it("refuse le lecteur avant tout accès métier", async () => {
    m.auth.mockRejectedValue(new Error("404")); await expect(render()).rejects.toThrow("404");
    expect(m.auth).toHaveBeenCalledWith("espace-fictif", "editor"); expect(m.rhScan).not.toHaveBeenCalled(); expect(m.fetch).not.toHaveBeenCalled();
  });
  it("prend trois collaborateurs différents sur les mois récents, sans identité dans le rendu", async () => {
    const html = await render(); expect(m.fetch).toHaveBeenCalledTimes(3);
    expect(m.fetch.mock.calls.map(args => args[2])).toEqual(["PERSONNE1", "PERSONNE2", "PERSONNE3"]);
    expect(html).toContain("Empreinte vérifiée"); expect(html).toContain("rh-payslip-safe-format");
    expect(html).not.toMatch(/PERSONNE|CONTRAT-|PDF-PERSONNE|123456|12345|externe-fictive/);
    expect(m.scope).toHaveBeenCalledWith("espace-fictif", "societe-fictive", expect.any(Function));
    expect(m.rcScan).not.toHaveBeenCalled();
  });
  it.each(["sync", "company", "credential", "running", "not-closed"])("refuse un périmètre invalide : %s", async condition => {
    if (condition === "sync") m.active.mockResolvedValue({ id: "autre-sync" });
    if (condition === "company") m.active.mockResolvedValue({ id: "sync-fictif", summary: { company: { id: "autre-societe" } } });
    if (condition === "credential") m.connection.mockResolvedValue({ externalCompanyId: "autre-societe" });
    if (condition === "running") m.rhScan.mockResolvedValue({ ...scan(), status: "running" });
    if (condition === "not-closed") m.rhScan.mockResolvedValue({ ...scan(), closedMonths: [] });
    const html = await render(); expect(m.fetch).not.toHaveBeenCalled(); expect(html).not.toContain("rh-payslip-safe-format");
  });
  it("un PDF modifié ne rend aucun format", async () => {
    m.fetch.mockResolvedValue(new TextEncoder().encode("%PDF-DOCUMENT_MODIFIE_FICTIF")); const html = await render();
    expect(html).toContain("Bulletin modifié"); expect(html).not.toContain("rh-payslip-safe-format"); expect(html).not.toContain("DOCUMENT_MODIFIE_FICTIF");
  });
  it("rejette la réponse si source ou connexion change pendant la récupération", async () => {
    m.active.mockResolvedValueOnce({ id: "sync-fictif", summary: { company: { id: "externe-fictive" } } }).mockResolvedValueOnce({ id: "nouveau-sync" });
    expect(await render()).not.toContain("rh-payslip-safe-format");
    m.active.mockResolvedValue({ id: "sync-fictif", summary: { company: { id: "externe-fictive" } } });
    m.connection.mockResolvedValueOnce({ externalCompanyId: "externe-fictive", updatedAt: new Date("2026-12-05T10:00:00Z") }).mockResolvedValueOnce({ externalCompanyId: "externe-fictive", updatedAt: new Date("2026-12-05T11:00:00Z") });
    expect(await render()).not.toContain("rh-payslip-safe-format");
  });
});
