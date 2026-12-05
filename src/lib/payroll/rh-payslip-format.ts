import { withRcPayslipRows, type RcPayslipTextRow } from "./rc-payslip-parser";

const WORDS = new Set(["CONGES", "PAYES", "CP", "N", "N1", "RTT", "ACQUIS", "PRIS", "SOLDE", "RESTANT", "JOUR", "JOURS", "OUVRES", "OUVRABLES", "HEURE", "HEURES", "ANCIENNETE", "DATE", "AN", "ANS", "MOIS", "AU", "DU", "EN", "PERIODE", "COMPTEURS", "ACQUISITION", "REFERENCE", "CUMUL", "ANNEE"]);
const normalized = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[’']/g, " ");
const tokens = (text: string) => (normalized(text).replace(/\bN\s*[-−–]\s*1\b/g, "N1").match(/[A-Z]+[0-9]?/g) ?? []).filter(word => WORDS.has(word));
const anchor = (text: string) => /\b(?:CP|RTT|SOLDE|ACQUIS|PRIS|ANCIENNETE)\b|\bCONGES\s+PAYES\b/.test(normalized(text));
type Geometry = { x: number; y: number; width: number };
type Shape = { hasNumber: boolean; hasDatePattern: boolean; durationUnits: { years: boolean; months: boolean; days: boolean } };
export type RhPayslipFormat = {
  version: "rh-format-v1"; status: "value" | "review"; pageCount: number; rowCount: number;
  rows: { page: number; line: number; cells: (Geometry & Shape & { tokens: string[] })[]; numericCells: (Geometry & Shape)[] }[];
};
const unavailable = (): RhPayslipFormat => ({ version: "rh-format-v1", status: "review", pageCount: 0, rowCount: 0, rows: [] });
const geometry = (item: RcPayslipTextRow["items"][number]): Geometry => ({ x: Math.round(item.x * 100) / 100, y: Math.round(item.y * 100) / 100, width: Math.round(item.width * 100) / 100 });
const shape = (text: string): Shape => {
  const value = normalized(text);
  return { hasNumber: /\d/.test(value), hasDatePattern: /\b(?:\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2})\b/.test(value), durationUnits: { years: /\b\d+\s*ANS?\b/.test(value), months: /\b\d+\s*MOIS\b/.test(value), days: /\b\d+\s*JOURS?\b/.test(value) } };
};

/** Structure bornée uniquement : aucun nombre lu, mot libre, date ou identifiant n’est rendu. */
export function inspectRhPayslipRows(source: RcPayslipTextRow[]): RhPayslipFormat {
  if (!Array.isArray(source) || source.length === 0 || source.length > 20_000 || source.some(row => !Number.isInteger(row.page) || row.page < 1 || row.page > 20 || !Number.isInteger(row.line) || row.line < 1 || row.line > 20_000 || !Array.isArray(row.items) || row.items.some(item => typeof item.text !== "string" || item.text.length > 5000 || ![item.x, item.y, item.width].every(Number.isFinite) || item.width < 0))) return unavailable();
  const rows = [...source].sort((a, b) => a.page - b.page || a.line - b.line);
  const wanted = new Set<number>();
  rows.forEach((row, i) => {
    if (!anchor(row.items.map(item => item.text).join(" "))) return;
    for (let j = Math.max(0, i - 2); j <= Math.min(rows.length - 1, i + 2); j++) if (rows[j].page === row.page) wanted.add(j);
  });
  return { version: "rh-format-v1", status: "value", pageCount: Math.max(...rows.map(row => row.page)), rowCount: rows.length, rows: [...wanted].slice(0, 100).map(i => {
    const row = rows[i];
    const cells = row.items.flatMap(item => { const words = tokens(item.text); return words.length ? [{ tokens: words.slice(0, 40), ...geometry(item), ...shape(item.text) }] : []; });
    const numericCells = row.items.filter(item => /\d/.test(item.text)).slice(0, 30).map(item => ({ ...geometry(item), ...shape(item.text) }));
    return { page: row.page, line: row.line, cells: cells.slice(0, 30), numericCells };
  }) };
}
export function inspectRhPayslipFormat(bytes: Uint8Array): Promise<RhPayslipFormat> {
  return withRcPayslipRows(bytes, inspectRhPayslipRows, unavailable);
}
