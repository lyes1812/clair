import ExcelJS from "exceljs";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { payrollBook } from "@/lib/rh/payroll-book";
import type { PayrollItemRow, PayrollItemsModel } from "@/lib/rh/payroll-items";
const mocks = vi.hoisted(() => ({ role: "reader" as "reader" | "editor" | "admin", load: vi.fn() }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: async () => ({ workspace: { id: "fake-workspace", name: "Espace fictif", role: mocks.role, company: { id: "10000000-0000-4000-8000-000000000001", name: "Société A fictive" } } }), workspaceDisplayName: () => "Espace fictif · Société A fictive" }));
vi.mock("@/app/e/[slug]/studio-rh/kpi/payroll-book-data", () => ({ loadPayrollBook: (...args: unknown[]) => mocks.load(...args) }));
import { GET } from "@/app/e/[slug]/studio-rh/kpi/payroll-book/export/route";
function data(role: "reader" | "editor") {
  const row: PayrollItemRow = { id: "fictive", attachment: "linked", personKey: "payfit:PERSON-FICTIVE", personLabel: "=PERSONNE FICTIVE", contractKey: "payfit:CONTRACT-FICTIF", contractLabel: "CONTRAT FICTIF", rubricKey: "salaires", rubricLabel: "Salaires", amount: { kind: "value", cents: -12345 }, accountId: "641100", accountLabel: "Fictif", paymentDate: null, operationDate: null, startDate: null, endDate: null, provenance: [{ syncId: "10000000-0000-4000-8000-000000000001", recordId: "fictive", period: "2026-09", path: "debitCents − creditCents" }] };
  const payroll: PayrollItemsModel = { source: "payfit", month: "2026-09", kind: "value", reason: null, readAt: "2026-10-03T10:00:00Z", currency: "EUR", coverage: { status: "complete", reason: null }, rows: [row], rubrics: [{ key: "salaires", label: "Salaires", role: "brut" }], totals: [], notices: [], sourceRows: 1, filter: { q: "", rubricKey: "" } };
  return { model: payrollBook({ payroll, role }), workspaceName: "Espace fictif · Société A fictive", notices: [] };
}
const request = (query = "") => new NextRequest("https://clair.example/e/fiction/studio-rh/kpi/payroll-book/export?mois=2026-09"+query);
const params = { params: Promise.resolve({ slug: "fiction" }) };
async function workbook(response: Response) { const book = new ExcelJS.Workbook(); await book.xlsx.load(Buffer.from(await response.arrayBuffer()) as unknown as ExcelJS.Buffer); return book; }
function rowWith(sheet: ExcelJS.Worksheet, text: string) { let found: ExcelJS.Row | null = null; sheet.eachRow(row => { if (row.getCell(1).value === text) found = row; }); if (!found) throw new Error("Ligne fictive absente"); return found as ExcelJS.Row; }
beforeEach(() => { mocks.role = "reader"; mocks.load.mockReset().mockResolvedValue(data("reader")); });
describe("Livre de paie — export et droits", () => {
  it("refuse le détail explicite d'un lecteur avant de charger les données", async () => {
    const response = await GET(request("&detail=1"), params);
    expect(response.status).toBe(403); expect(mocks.load).not.toHaveBeenCalled();
  });
  it("un lecteur exporte seulement les agrégats, la société et les définitions", async () => {
    const response = await GET(request(), params);
    expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("no-store");
    const book = await workbook(response);
    expect(book.worksheets.map(s => s.name)).toEqual(["Totaux par rubrique", "Filtres", "Sources", "Définitions"]);
    expect(rowWith(book.getWorksheet("Totaux par rubrique")!, "Salaires").getCell(3).value).toBe(-123.45);
    const content = JSON.stringify(book.worksheets.map(s => s.getSheetValues()));
    expect(content).not.toContain("PERSONNE FICTIVE"); expect(content).not.toContain("PERSON-FICTIVE");
    expect(content).toContain("Société A fictive"); expect(content).toContain("Types DSN");
  });
  it("un éditeur reçoit les lignes et un texte protégé contre une formule Excel", async () => {
    mocks.role = "editor"; mocks.load.mockResolvedValue(data("editor"));
    const response = await GET(request("&detail=1"), params), book = await workbook(response);
    const detail = rowWith(book.getWorksheet("Lignes source")!, "'=PERSONNE FICTIVE");
    expect(detail.getCell(1).value).toBe("'=PERSONNE FICTIVE");
    expect(detail.getCell(6).value).toBe(-123.45);
    expect(detail.getCell(7).value).toBe("n.d.");
  });
  it("une lecture indisponible est refusée avec sa raison", async () => {
    const d = data("reader"); d.model.kind = "nd"; d.model.reason = "Mois non clos"; mocks.load.mockResolvedValue(d);
    const response = await GET(request(), params);
    expect(response.status).toBe(422); expect(await response.text()).toContain("Mois non clos");
  });
  it("un paramètre de détail invalide est refusé sans lecture", async () => {
    expect((await GET(request("&detail=inconnu"), params)).status).toBe(400); expect(mocks.load).not.toHaveBeenCalled();
  });
});
