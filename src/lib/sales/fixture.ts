import ExcelJS from "exceljs";
import type { SalesRules } from "./revenue";

// Factures clients fictives (aucun nom de personne), au format d'un export de plateforme de financement participatif.
// Cas de référence écrit à la main (montants en euros) :
//   F-001 15/01/2026 Collecte · prêt     Ferme fictive A  FR  volume 10 000,00  HT 800,00  TVA 160,00  TTC 960,00
//   F-002 20/01/2026 Échéance · prêt     Ferme fictive A  FR  volume    500,00  HT  25,00  TVA   5,00  TTC  30,00
//   F-003 03/02/2026 Collecte · don      Ferme fictive B  RE  volume  2 000,00  HT 160,00  TVA  32,00  TTC 192,00
//   F-004 10/02/2026 Pénalité · prêt     Ferme fictive C  BE  volume     40,00  HT  40,00  TVA   0,00  TTC  48,00  (HT + TVA ≠ TTC)
//   F-005 25/02/2026 Mécénat · don       Partenaire fictif FR volume  1 500,00  HT   0,00  TVA   0,00  TTC   0,00
//   F-006 28/02/2026 Avoir · prêt        Ferme fictive B  FR  volume vide        HT -100,00 TVA -20,00 TTC -120,00 (aucune règle)
// CA HT : janvier 825,00 ; février 100,00 ; total 925,00. Volume (collectes) : 10 000,00 + 2 000,00 = 12 000,00.
// France (FR, RE) 885,00 ; export (BE) 40,00.
export const SALES_HEADER = ["numero_de_facture", "date_de_la_facture", "type_de_facture", "type_de_collecte", "nom_du_client", "pays", "somme", "montant_fees_ht", "montant_tva", "montant_ttc"];
export const SALES_ROWS = [
  ["F-001", "15-01-2026", "Collecte", "Prêt", "Ferme fictive A", "FR", "10000.00", "800.00", "160.00", "960.00"],
  ["F-002", "20-01-2026", "Echeance", "Prêt", "Ferme fictive A", "FR", "500.00", "25.00", "5.00", "30.00"],
  ["F-003", "03-02-2026", "Collecte", "Don", "Ferme fictive B", "RE", "2000.00", "160.00", "32.00", "192.00"],
  ["F-004", "10-02-2026", "Penalite", "Prêt", "Ferme fictive C", "BE", "40.00", "40.00", "0.00", "48.00"],
  ["F-005", "25-02-2026", "Mecenat", "Don", "Partenaire fictif", "FR", "1500.00", "0.00", "0.00", "0.00"],
  ["F-006", "28-02-2026", "Avoir", "Prêt", "Ferme fictive B", "FR", "", "-100.00", "-20.00", "-120.00"],
];

export const SALES_RULES: SalesRules = {
  version: 1,
  lines: [
    { label: "Crédit frais de services", when: [{ column: "type_de_facture", value: "Collecte" }, { column: "type_de_collecte", value: "Prêt" }], volume: true },
    { label: "Dons", when: [{ column: "type_de_facture", value: "Collecte" }, { column: "type_de_collecte", value: "Don" }], volume: true },
    { label: "Crédit frais de gestion", when: [{ column: "type_de_facture", value: "Echeance" }], volume: false },
    { label: "Pénalités", when: [{ column: "type_de_facture", value: "Penalite" }], volume: false },
    { label: "Sponsor", when: [{ column: "type_de_facture", value: "Mecenat" }], volume: false },
  ],
  volumeColumn: "somme",
  geoColumn: "pays",
  domestic: ["FR", "RE"],
  runoff: null,
};

export function salesCsv(rows = SALES_ROWS): string {
  return [SALES_HEADER.join(";"), ...rows.map((r) => r.join(";"))].join("\r\n") + "\r\n";
}

export async function salesXlsx(): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet1");
  ws.addRow(SALES_HEADER);
  for (const r of SALES_ROWS) ws.addRow(r.map((v, i) => (i >= 6 && v !== "" ? Number(v) : v)));
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
