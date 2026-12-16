import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ require: vi.fn(), load: vi.fn(), payroll: vi.fn(), social: vi.fn() }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.require, workspaceDisplayName: (w: { name: string; company?: { name: string } }) => `${w.name} · ${w.company?.name ?? ""}` }));
vi.mock("@/lib/reporting/company-document-store", () => ({ loadCompanyDocument: mocks.load }));
vi.mock("@/lib/payroll/context", () => ({ loadPayrollContext: mocks.payroll }));
vi.mock("@/lib/reporting/social", () => ({ socialReportOf: mocks.social }));
vi.mock("@/app/e/[slug]/studio-rh/reporting-social/BdeseForms", () => ({ BdeseScopeForm: () => h("div", { "data-testid": "scope-form" }), BdeseRowForm: () => h("div", { "data-testid": "row-form" }), BdeseDeleteForm: () => h("div", { "data-testid": "delete-form" }) }));
vi.mock("@/app/e/[slug]/studio-rh/reporting-social/ReportView", () => ({ ReportView: ({ report }: { report: { selection: { year: number } } }) => h("p", { "data-testid": "source-report" }, `Année lue ${report.selection.year}`) }));
import { BdesePage } from "@/app/e/[slug]/studio-rh/reporting-social/BdesePage";
import { BdeseView } from "@/app/e/[slug]/studio-rh/reporting-social/BdeseView";
import { GET } from "@/app/e/[slug]/studio-rh/reporting-social/bdese-export/route";
import { bdeseDossier, emptyBdeseState, putBdeseRow } from "@/lib/reporting/bdese";
const companyId = "10000000-0000-4000-8000-000000000001";
const state = putBdeseRow(emptyBdeseState(), 2026, { id: "20000000-0000-4000-8000-000000000001", chapter: "10", year: 2027, title: "+Information fictive", value: "=1+1", unit: "MWh", origin: "perspective", source: "Document fictif", sourceDate: "2026-11-01", comment: "Hypothèse explicite", status: "review", updatedAt: "2026-11-21T12:00:00.000Z", author: "Auteur fictif" }, false);
const view = (canEdit: boolean) => renderToStaticMarkup(h(BdeseView, { slug: "fictif", companyId, companyName: "Société fictive A", workspaceName: "Espace fictif · Société fictive A", dossier: bdeseDossier(state, 2026), revision: 0, chapter: "10", canEdit, report: null }));
beforeEach(() => { vi.clearAllMocks(); mocks.require.mockResolvedValue({ workspace: { id: "fictif", name: "Espace fictif", role: "reader", company: { id: companyId, name: "Société fictive A" } } }); mocks.load.mockResolvedValue(state); mocks.payroll.mockResolvedValue({}); mocks.social.mockReturnValue({ kind: "no-period", selection: { year: 0 } }); });
describe("BDESE écran et export", () => {
  it("un lecteur voit le dossier sourcé et toutes les rubriques, sans formulaires d'édition", () => {
    const html = view(false);
    expect(html).toContain("Dossier de préparation"); expect(html).toContain("Société fictive A");
    expect(html).toContain('data-testid="bdese-chapter-10"'); expect(html).toContain('data-testid="bdese-chapter-00"');
    expect(html).toContain("Environnement"); expect(html).toContain("Perspective saisie");
    expect(html).toContain("ne mesurent pas la complétude réglementaire");
    expect(html).not.toContain('data-testid="row-form"'); expect(html).not.toContain('data-testid="scope-form"');
    expect(html).toContain(`societe=${companyId}`); expect(html).toContain("bdese-export?annee=2026");
  });
  it("l'éditeur dispose de la saisie, modification et retrait, le PDF reprend aussi les chapitres vides", () => {
    const html = view(true);
    expect(html).toContain('data-testid="row-form"'); expect(html).toContain('data-testid="scope-form"'); expect(html).toContain('data-testid="delete-form"');
    expect(html).toContain('data-testid="bdese-print-dossier"'); expect(html).toContain("n.d. — chapitre non renseigné.");
    expect(html).toContain("Imprimer / Enregistrer en PDF");
  });
  it("une source renvoyant une autre année n'est jamais affichée dans le dossier choisi", async () => {
    mocks.social.mockReturnValue({ kind: "ready", selection: { year: 2025 } });
    const html = renderToStaticMarkup(await BdesePage({ slug: "fictif", search: { annee: "2026", chapitre: "10" } }));
    expect(html).toContain("aucune lecture close disponible pour l’année 2026"); expect(html).not.toContain('data-testid="source-report"');
    expect(mocks.social.mock.calls[0][1]).toEqual({ mode: "civil", annee: "2026" });
  });
  it("les agrégats de la bonne année restent explicitement des repères Clair", async () => {
    mocks.social.mockReturnValue({ kind: "ready", selection: { year: 2026 } });
    const html = renderToStaticMarkup(await BdesePage({ slug: "fictif", search: { annee: "2026" } }));
    expect(html).toContain("Année lue 2026"); expect(html).toContain("distincte des effectifs réglementaires");
  });
  it("exporte l'horizon, la société, les 11 rubriques, des n.d. et le texte protégé", async () => {
    const response = await GET(new Request(`https://clair.invalid/e/fictif/studio-rh/reporting-social/bdese-export?annee=2026&societe=${companyId}`), { params: Promise.resolve({ slug: "fictif" }) });
    expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("no-store");
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await response.arrayBuffer()) as unknown as Parameters<typeof wb.xlsx.load>[0]);
    expect(wb.worksheets.map(w => w.name)).toEqual(["Rubriques", "BDESE 2026", "Filtres", "Sources", "Définitions"]);
    const strings: string[] = []; for (const worksheet of wb.worksheets) worksheet.eachRow(row => row.eachCell(cell => { if (typeof cell.value === "string") strings.push(cell.value); else if (cell.value && typeof cell.value === "object") expect("formula" in cell.value).toBe(false); }));
    expect(strings.some(s => s.includes("Société fictive A"))).toBe(true); expect(strings).toContain("2024 · 2025 · 2026 · 2027 · 2028 · 2029");
    expect(strings).toContain("Environnement"); expect(strings).toContain("n.d."); expect(strings.some(s => s.endsWith("=1+1"))).toBe(true);
    expect(strings).toContain("Perspective saisie"); expect(strings).toContain("Auteur fictif");
  });
  it("refuse une année d'export invalide avant la lecture du dossier", async () => {
    const response = await GET(new Request("https://clair.invalid/bdese-export?annee=2026-01"), { params: Promise.resolve({ slug: "fictif" }) });
    expect(response.status).toBe(400); expect(mocks.load).not.toHaveBeenCalled();
  });
});
