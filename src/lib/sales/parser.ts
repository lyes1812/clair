import ExcelJS from "exceljs";
import { decodeBankBytes } from "@/lib/bank/parser";
import { decimalToCents, isoFromParts, normalizeLabel } from "@/lib/bank/model";

// Factures clients (ventes) : CSV ou XLSX exporté du logiciel de facturation, une ligne par facture. Les colonnes obligatoires
// sont reconnues sur la ligne d'en-tête (n° de facture, date, client, montant HT) ; TVA et TTC sont lus s'ils existent.
// Toutes les autres colonnes sont conservées telles quelles comme « attributs » de la facture : c'est sur elles que portent
// les règles de l'espace (ligne d'activité, volume d'affaires, France / export). Rien de propre à un client n'est codé ici.

export const SALES_MAX_BYTES = 20 * 1024 * 1024;
export const SALES_MAX_FILES = 1;
const MAX_ROWS = 100_000;
const MAX_ATTRIBUTES = 40;
const MAX_TEXT = 200;
export const SALES_MAX_ANOMALIES = 200;

export class SalesError extends Error {
  constructor(message: string) { super(message); this.name = "SalesError"; }
}

export type SalesInvoice = {
  line: number;
  number: string;
  /** Date de facture, AAAA-MM-JJ. */
  date: string;
  customer: string;
  /** Montant HT en centimes : c'est le chiffre d'affaires facturé. Négatif pour un avoir. */
  htCents: number;
  /** null : colonne absente du fichier (jamais zéro par défaut). */
  vatCents: number | null;
  ttcCents: number | null;
  /** Autres colonnes du fichier, par intitulé d'origine, en texte ("" pour une cellule vide). */
  attributes: Record<string, string>;
};

export type SalesField = "number" | "date" | "customer" | "ht" | "vat" | "ttc";
export type SalesProfile = { format: "csv" | "xlsx"; columns: Partial<Record<SalesField, string>>; attributes: string[]; /** Feuille lue (classeur seulement). */ sheet?: string };
export type SalesAnomaly = { line: number; number: string; kind: "ht_vat_ttc"; detail: string };
export type SalesParseResult = { invoices: SalesInvoice[]; profile: SalesProfile; encoding: string; warnings: string[]; anomalies: SalesAnomaly[]; anomalyCount: number };

export const SALES_FIELD_LABELS: Record<SalesField, string> = {
  number: "N° de facture", date: "Date de facture", customer: "Client", ht: "Montant HT", vat: "TVA", ttc: "Montant TTC",
};

// En-têtes reconnus après normalisation (majuscules, sans accents ; « _ » et ponctuation deviennent des espaces).
const HEADERS: [SalesField, RegExp][] = [
  ["number", /^(N|NO|NUM|NUMERO)( DE)?( LA)? FACTURE$|^FACTURE N[O]?$|^(REF|REFERENCE)( DE)?( LA)? FACTURE$|^INVOICE (NUMBER|NO|ID)$/],
  ["date", /^DATE( DE)?( LA)?( D)? ?(FACTURE|FACTURATION|EMISSION)$|^INVOICE DATE$/],
  ["customer", /^(NOM )?(DU )?CLIENT$|^(NOM|RAISON SOCIALE)( DU)? CLIENT$|^CUSTOMER( NAME)?$/],
  ["ht", /^(MONTANT|TOTAL)( [A-Z]+)* HT$|^HT$|^(MONTANT|TOTAL) HORS TAXES?$|^NET AMOUNT$/],
  ["vat", /^(MONTANT |TOTAL )?(DE )?(LA )?TVA$|^VAT( AMOUNT)?$/],
  ["ttc", /^(MONTANT|TOTAL)( [A-Z]+)* TTC$|^TTC$|^(MONTANT|TOTAL) TOUTES TAXES COMPRISES$|^GROSS AMOUNT$/],
];
const REQUIRED: SalesField[] = ["number", "date", "customer", "ht"];

function profileOf(header: string[]): { map: Map<SalesField, number>; columns: SalesProfile["columns"]; attributes: [string, number][] } {
  const map = new Map<SalesField, number>();
  const columns: SalesProfile["columns"] = {};
  const attributes: [string, number][] = [];
  header.forEach((raw, i) => {
    const h = normalizeLabel(raw);
    const hit = HEADERS.find(([field, re]) => !map.has(field) && re.test(h));
    if (hit) { map.set(hit[0], i); columns[hit[0]] = raw.trim(); } else if (raw.trim()) attributes.push([raw.trim().slice(0, MAX_TEXT), i]);
  });
  return { map, columns, attributes };
}

function dateOf(raw: unknown): string | null {
  if (raw instanceof Date) return isoFromParts(raw.getUTCFullYear(), raw.getUTCMonth() + 1, raw.getUTCDate());
  const v = String(raw ?? "").trim();
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v);
  if (m) return isoFromParts(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(v);
  if (m) return isoFromParts(Number(m[1]), Number(m[2]), Number(m[3]));
  return null;
}

/** Montant en centimes ; null si illisible. Une cellule numérique à plus de deux décimales n'est pas un montant. */
export function amountOf(raw: unknown): number | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    const cents = Math.round(raw * 100);
    return Math.abs(cents - raw * 100) < 1e-6 && Number.isSafeInteger(cents) ? cents : null;
  }
  return decimalToCents(String(raw ?? ""), "auto");
}

const cellText = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").trim());
// Attribut numérique d'un classeur : écrit sans les résidus binaires (1209.0100000000002 → « 1209.01 »).
const attributeText = (v: unknown) => {
  if (typeof v === "number" && Number.isFinite(v) && Math.abs(Math.round(v * 100) - v * 100) < 1e-6) return String(Math.round(v * 100) / 100);
  return cellText(v);
};
const fr = (iso: string) => iso.split("-").reverse().join("/");
const euros = (cents: number) => (cents / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const HEADER_NOT_FOUND = `En-tête non reconnu : colonnes ${REQUIRED.map((f) => SALES_FIELD_LABELS[f]).join(", ")} attendues (TVA et TTC si disponibles).`;

/** Ligne d'en-tête (dans les 21 premières lignes) portant toutes les colonnes obligatoires ; -1 si aucune. */
function headerRow(rows: unknown[][]): number {
  const i = rows.slice(0, 21).findIndex((r) => {
    const { map } = profileOf((r ?? []).map(cellText));
    return REQUIRED.every((f) => map.has(f));
  });
  return i;
}

function readRows(rows: unknown[][], format: SalesProfile["format"], encoding: string): SalesParseResult {
  const headerIndex = headerRow(rows);
  if (headerIndex < 0) throw new SalesError(HEADER_NOT_FOUND);
  const { map, columns, attributes } = profileOf(rows[headerIndex].map(cellText));
  if (attributes.length > MAX_ATTRIBUTES) throw new SalesError(`Plus de ${MAX_ATTRIBUTES} colonnes en plus des colonnes reconnues : fichier non pris en charge.`);
  const names = attributes.map(([n]) => n);
  if (new Set(names).size !== names.length) throw new SalesError("Deux colonnes portent le même intitulé : renomme-les dans le fichier.");
  const warnings: string[] = [];
  if (!map.has("vat")) warnings.push("Aucune colonne de TVA : TVA n.d. sur chaque facture.");
  if (!map.has("ttc")) warnings.push("Aucune colonne TTC : TTC n.d. sur chaque facture, contrôle HT + TVA = TTC impossible.");
  const get = (r: unknown[], f: SalesField) => (map.has(f) ? r[map.get(f)!] : undefined);
  const invoices: SalesInvoice[] = [];
  const anomalies: SalesAnomaly[] = [];
  let anomalyCount = 0;
  let roundings = 0;
  const seen = new Map<string, number>();
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const line = i + 1;
    if (r.every((c) => cellText(c) === "")) continue;
    const number = cellText(get(r, "number")).slice(0, MAX_TEXT);
    const customer = cellText(get(r, "customer")).slice(0, MAX_TEXT);
    // Lignes de total ou de sous-total : ignorées, Clair refait ses totaux.
    if (/^(SOUS )?TOTAL\b/.test(normalizeLabel(number || customer))) continue;
    if (invoices.length >= MAX_ROWS) throw new SalesError(`Plus de ${MAX_ROWS} factures : fichier non pris en charge.`);
    if (!number) throw new SalesError(`Ligne ${line} : n° de facture absent.`);
    if (!customer) throw new SalesError(`Ligne ${line} : client absent (facture ${number}).`);
    const prior = seen.get(number);
    if (prior !== undefined) throw new SalesError(`Facture ${number} présente deux fois (lignes ${prior} et ${line}) : corrige le fichier, Clair ne choisit pas entre les deux.`);
    seen.set(number, line);
    const date = dateOf(get(r, "date"));
    if (!date) throw new SalesError(`Ligne ${line} : date de facture illisible (JJ/MM/AAAA attendu).`);
    const htCents = amountOf(get(r, "ht"));
    if (htCents === null) throw new SalesError(`Ligne ${line} : montant HT illisible (facture ${number}).`);
    const amountOrNd = (f: SalesField, label: string) => {
      if (!map.has(f)) return null;
      const raw = get(r, f);
      if (cellText(raw) === "") throw new SalesError(`Ligne ${line} : ${label} vide (facture ${number}).`);
      const v = amountOf(raw);
      if (v === null) throw new SalesError(`Ligne ${line} : ${label} illisible (facture ${number}).`);
      return v;
    };
    const vatCents = amountOrNd("vat", "TVA");
    const ttcCents = amountOrNd("ttc", "montant TTC");
    // Contrôle à l'euro près : signalé, jamais corrigé.
    const gap = vatCents !== null && ttcCents !== null ? htCents + vatCents - ttcCents : 0;
    // Un écart d'un centime est un arrondi de TVA du logiciel de facturation : compté à part, pas une anomalie.
    if (Math.abs(gap) === 1) roundings++;
    else if (gap !== 0 && vatCents !== null && ttcCents !== null) {
      anomalyCount++;
      if (anomalies.length < SALES_MAX_ANOMALIES) anomalies.push({ line, number, kind: "ht_vat_ttc", detail: `HT ${euros(htCents)} + TVA ${euros(vatCents)} ≠ TTC ${euros(ttcCents)} (écart ${euros(htCents + vatCents - ttcCents)} €), facture du ${fr(date)}` });
    }
    const attrs: Record<string, string> = {};
    for (const [name, idx] of attributes) attrs[name] = attributeText(r[idx]).slice(0, MAX_TEXT);
    invoices.push({ line, number, date, customer, htCents, vatCents, ttcCents, attributes: attrs });
  }
  if (!invoices.length) throw new SalesError("Aucune facture dans le fichier.");
  if (roundings) warnings.push(`${roundings} facture(s) où HT + TVA et TTC diffèrent d'un centime (arrondi de TVA) : non signalées comme anomalies.`);
  if (anomalyCount) warnings.push(`${anomalyCount} facture(s) où HT + TVA ≠ TTC : signalées, non corrigées. Le chiffre d'affaires lu reste le montant HT.`);
  return { invoices, profile: { format, columns, attributes: names }, encoding, warnings, anomalies, anomalyCount };
}

function splitCsv(text: string): string[][] {
  const lines = text.split(/\r\n|\n|\r/);
  const head = lines.find((l) => l.trim()) ?? "";
  const sep = [";", "\t", ","].map((s) => [s, head.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  return lines.map((l) => {
    const out: string[] = [];
    let cur = "";
    let quoted = false;
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (quoted) {
        if (c === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c;
      } else if (c === '"') quoted = true;
      else if (c === sep) { out.push(cur); cur = ""; } else cur += c;
    }
    out.push(cur);
    return out;
  });
}

function sheetRows(ws: ExcelJS.Worksheet): unknown[][] {
  const rows: unknown[][] = [];
  ws.eachRow({ includeEmpty: true }, (row, n) => {
    rows[n - 1] = (row.values as unknown[]).slice(1).map((v) => (v && typeof v === "object" && !(v instanceof Date) && "result" in v ? (v as { result: unknown }).result : v));
  });
  for (let i = 0; i < rows.length; i++) rows[i] ??= [];
  return rows;
}

const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b;

export async function parseSalesFile(bytes: Uint8Array): Promise<SalesParseResult> {
  if (bytes.byteLength === 0) throw new SalesError("Fichier vide.");
  if (bytes.byteLength > SALES_MAX_BYTES) throw new SalesError("Fichier trop volumineux (20 Mo au plus).");
  if (isZip(bytes)) {
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer); }
    catch { throw new SalesError("Classeur XLSX illisible."); }
    if (!wb.worksheets.length) throw new SalesError("Classeur sans feuille.");
    // Un classeur peut porter des tableaux croisés ou d'autres extractions avant les factures : la feuille lue est la
    // première, dans l'ordre du classeur, dont l'en-tête porte les colonnes obligatoires. Elle est nommée dans le compte rendu.
    const sheets = wb.worksheets.map((ws) => ({ name: ws.name, rows: sheetRows(ws) }));
    const readable = sheets.filter((s) => headerRow(s.rows) >= 0);
    if (!readable.length) throw new SalesError(sheets.length > 1 ? `${HEADER_NOT_FOUND} Aucune des ${sheets.length} feuilles du classeur ne les porte.` : HEADER_NOT_FOUND);
    const [chosen, ...others] = readable;
    const result = readRows(chosen.rows, "xlsx", "xlsx");
    result.profile.sheet = chosen.name;
    if (sheets.length > 1) {
      result.warnings.unshift(`Feuille lue : « ${chosen.name} » (${sheets.length} feuilles dans le classeur).${others.length ? ` Feuille(s) au même en-tête non lue(s) : ${others.map((s) => `« ${s.name} »`).join(", ")}.` : ""}`);
    }
    return result;
  }
  if (/^\s*</.test(new TextDecoder().decode(bytes.slice(0, 64)))) throw new SalesError("Format non lu : les factures clients sont attendues en CSV ou XLSX.");
  const { text, encoding } = decodeBankBytes(bytes);
  return readRows(splitCsv(text), "csv", encoding);
}
