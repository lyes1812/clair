import { isIsoDate, isMonth } from '@/lib/connectors/months';
import { withRcPayslipRows, type RcPayslipTextItem, type RcPayslipTextRow } from './rc-payslip-parser';

export const RH_PAYSLIP_PARSER_VERSION = 'payfit-rh-coordinate-v1';
export const RH_PAYSLIP_FIELDS = ['baseSalaryCents', 'overtimeHours4', 'overtimeGrossCents', 'iccpGrossCents', 'cpNBalanceDays4', 'cpN1BalanceDays4', 'rttBalanceDays4', 'seniorityDate'] as const;
export type RhPayslipField = typeof RH_PAYSLIP_FIELDS[number];
export const RH_PAYSLIP_CODES = ['explicit-value', 'not-present', 'unreadable-text', 'invalid-pdf', 'pdf-unreadable', 'page-limit', 'text-limit', 'column-unrecognized', 'value-ambiguous', 'signed-or-corrected', 'duplicate-field', 'unit-unconfirmed', 'date-invalid', 'unsafe-value', 'period-mismatch', 'invalid-period', 'multiple-payslips', 'pdf-unavailable', 'pdf-content-changed', 'pdf-invalid-response', 'pdf-not-found', 'pdf-timeout'] as const;
export type RhPayslipCode = typeof RH_PAYSLIP_CODES[number];
export type RhPayslipDayBasis = 'jours-ouvres' | 'jours-ouvrables' | 'jours-non-precises';
export type RhPayslipObservation<T extends number | string = number | string> = { status: 'value' | 'missing' | 'review'; value: T | null; code: RhPayslipCode; page: number | null; line: number | null; dayBasis?: RhPayslipDayBasis };
export type RhPayslipFields = { [K in RhPayslipField]: RhPayslipObservation<K extends 'seniorityDate' ? string : number> };
export type RhPayslipExtraction = { parserVersion: string; fields: RhPayslipFields };
type Row = RcPayslipTextRow;
type Item = RcPayslipTextItem;
type Column = { x: number; role: 'quantity' | 'employee' | 'employer' | 'rate' | 'other' };
const normalized = (text: string) => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, ' ').replace(/\s+/g, ' ').trim();
const plain = (row: Row) => row.items.map(item => item.text).join(' ').replace(/\s+/g, ' ').trim();
const observation = <T extends number | string>(status: RhPayslipObservation<T>['status'], code: RhPayslipCode, row?: Row, value: T | null = null): RhPayslipObservation<T> => ({ status, code, value, page: row?.page ?? null, line: row?.line ?? null });
function empty(status: 'missing' | 'review' = 'missing', code: RhPayslipCode = 'not-present'): RhPayslipExtraction {
  return { parserVersion: RH_PAYSLIP_PARSER_VERSION, fields: Object.fromEntries(RH_PAYSLIP_FIELDS.map(field => [field, observation(status, code)])) as RhPayslipFields };
}
const correction = (text: string) => /\b(?:regularisation|rectificatif|annule|annulation|correction|rappel|cumul|annuel|annuelle)\b/.test(normalized(text));

/** Entiers exacts : aucun nombre flottant, aucune valeur absente assimilée à zéro. */
function scaled(value: string, digits: 2 | 4): number | null {
  const clean = value.trim().replace(/[−–]/g, '-').replace(/\s*€$/, '').trim();
  if (!new RegExp(`^[+-]?(?:\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3})+|\\d+)(?:[,.]\\d{1,${digits}})?$`).test(clean)) return null;
  const match = /^([+-]?)(\d+)(?:[,.](\d+))?$/.exec(clean.replace(/\s/g, ''))!;
  const amount = BigInt(match[2]) * 10n ** BigInt(digits) + BigInt((match[3] ?? '').padEnd(digits, '0') || '0');
  return amount > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(amount) * (match[1] === '-' ? -1 : 1);
}
const numeric = (item: Item) => /^[\s+−–()\-]*\d[\d\s.,%€)\u00a0\u202f]*$/.test(item.text.trim());
function cells(row: Row): Item[] {
  const result: Item[] = [];
  for (const item of [...row.items].sort((a, b) => a.x - b.x)) {
    const previous = result.at(-1), gap = previous ? item.x - previous.x - previous.width : Infinity;
    // pdf.js peut fragmenter un nombre ou une étiquette sans changer ses coordonnées.
    if (previous && gap >= -1 && gap <= 4 && /^[+−–-]?\d{1,3}(?:[ \u00a0\u202f]\d{3})*$/.test(previous.text.trim()) && /^\d{3}(?:[,.]\d{1,4})?$/.test(item.text.trim())) {
      previous.text += ` ${item.text}`; previous.width = item.x + item.width - previous.x;
    } else if (previous && gap >= -1 && gap <= 2 && /^[+−–-]?\d[\d \u00a0\u202f]*$/.test(previous.text.trim()) && /^[,.]\d{1,4}$/.test(item.text.trim())) {
      previous.text += item.text; previous.width = item.x + item.width - previous.x;
    } else result.push({ ...item });
  }
  return result;
}
function headerCells(row: Row): Item[] {
  const result: Item[] = [];
  for (const item of [...row.items].sort((a, b) => a.x - b.x)) {
    const previous = result.at(-1), gap = previous ? item.x - previous.x - previous.width : Infinity;
    const prefix = previous ? normalized(previous.text) : '';
    if (previous && gap >= -1 && gap <= 9 && (/^(?:a|part|charges?|cotisations?|taux|taux ou|conges|conges payes|cp|solde|en)$/.test(prefix))) {
      previous.text += ` ${item.text}`; previous.width = item.x + item.width - previous.x;
    } else result.push({ ...item });
  }
  return result;
}
function payrollColumns(rows: Row[], at: number): Column[] | null {
  const page = rows[at].page;
  for (let index = at - 1; index >= 0 && rows[index].page === page; index--) {
    // Les rubriques fiscales et sociales réutilisent parfois le mot « heures ».
    // Leur géométrie ne doit jamais hériter de la table de rémunération brute.
    if (/^(?:total(?: du)?(?: salaire)? brut|salaire brut|remuneration brute|net (?:fiscal|imposable|a payer)|total cotisations|cotisations et contributions|compteurs?|cumuls?)\b/.test(normalized(plain(rows[index])))) return null;
    const header = headerCells(rows[index]);
    const parents = rows.slice(Math.max(0, index - 1), Math.min(at, index + 2)).flatMap((row, offset) => row.page === page ? headerCells(row).map(item => ({ item, label: normalized(item.text), rowIndex: Math.max(0, index - 1) + offset })) : []);
    const employees = parents.filter(({ label }) => /^(?:part )?salari(?:e|es|al|ale|ales)$/.test(label));
    const employers = parents.filter(({ label }) => /^(?:part )?(?:employeur|patronal|patronale|patronales)$/.test(label));
    const bases = parents.filter(({ label }) => label === 'base' || label === 'nombre');
    if (header.some(item => /^(?:part )?(?:salari(?:e|es|al|ale|ales)|employeur|patronal|patronale|patronales)$/.test(normalized(item.text)))) {
      if (employees.length !== 1 || employers.length !== 1 || bases.length !== 1) return null;
      const center = (item: Item) => item.x + item.width / 2;
      const base = center(bases[0].item), employee = center(employees[0].item), employer = center(employers[0].item);
      if (!(base < employee && employee < employer) || Math.max(...[bases[0], employees[0], employers[0]].map(p => p.item.y)) - Math.min(...[bases[0], employees[0], employers[0]].map(p => p.item.y)) > 12) return null;
      const first = Math.min(...[bases[0], employees[0], employers[0]].map(p => p.rowIndex));
      const children: Item[] = [];
      for (let child = first + 1; child < Math.min(at, first + 5); child++) {
        if (rows[child].page !== page || cells(rows[child]).some(numeric)) break;
        children.push(...headerCells(rows[child]));
      }
      const left = (base + employee) / 2, right = (employee + employer) / 2;
      const employeeAmounts = children.filter(item => normalized(item.text) === 'montant' && center(item) > left && center(item) < right);
      const rates = children.filter(item => /^(?:taux|taux ou %|taux salarial)$/.test(normalized(item.text)) && center(item) > left && center(item) < right);
      const employerAmounts = children.filter(item => normalized(item.text) === 'montant' && center(item) > right);
      if (employeeAmounts.length !== 1 || rates.length !== 1 || employerAmounts.length > 1 || center(rates[0]) >= center(employeeAmounts[0])) return null;
      return [{ x: base, role: 'quantity' }, { x: center(rates[0]), role: 'rate' }, { x: center(employeeAmounts[0]), role: 'employee' }, { x: employerAmounts.length ? center(employerAmounts[0]) : employer, role: 'employer' }].sort((a, b) => a.x - b.x) as Column[];
    }
    const columns: Column[] = [];
    for (const item of header) {
      const text = normalized(item.text), x = item.x + item.width / 2;
      if (/^(?:a payer|gains?|montant salarial|montant salarie|montant a payer)$/.test(text)) columns.push({ x, role: 'employee' });
      else if (/^(?:base|nombre|quantite|heures)$/.test(text)) columns.push({ x, role: 'quantity' });
      else if (/^(?:taux|taux ou %|taux salarial|taux patronal)$/.test(text)) columns.push({ x, role: 'rate' });
      else if (/^(?:charges patronales|cotisations patronales|montant patronal|montant employeur)$/.test(text)) columns.push({ x, role: 'employer' });
      else if (/^(?:a deduire|retenues?|montant)$/.test(text)) columns.push({ x, role: 'other' });
    }
    if (columns.filter(c => c.role === 'employee').length === 1 && columns.filter(c => c.role === 'quantity').length === 1 && columns.length >= 3) return columns.sort((a, b) => a.x - b.x);
    // Une nouvelle entête non qualifiée ne doit pas hériter d’une entête antérieure.
    if (columns.length >= 2 && columns.some(c => c.role === 'quantity')) return null;
  }
  return null;
}
function valueInColumn(row: Row, columns: Column[], role: 'employee' | 'quantity', digits: 2 | 4): RhPayslipObservation<number> {
  const index = columns.findIndex(column => column.role === role);
  if (index < 0 || columns.filter(column => column.role === role).length !== 1) return observation('review', 'column-unrecognized', row);
  const column = columns[index];
  const left = index === 0 ? column.x - 65 : (columns[index - 1].x + column.x) / 2;
  const right = index === columns.length - 1 ? column.x + 65 : (column.x + columns[index + 1].x) / 2;
  const values = cells(row).filter(item => item.x + item.width / 2 >= left && item.x + item.width / 2 < right && numeric(item));
  if (values.length !== 1) return observation('review', 'value-ambiguous', row);
  if (/^[\s(−–-]/.test(values[0].text.trim()) && /[−–(-]/.test(values[0].text)) return observation('review', 'signed-or-corrected', row);
  const value = scaled(values[0].text, digits);
  if (value === null) return observation('review', 'value-ambiguous', row);
  if (value < 0) return observation('review', 'signed-or-corrected', row);
  return observation('value', 'explicit-value', row, value);
}
function dateValue(text: string): string | null {
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : /^(\d{2})\/(\d{2})\/(\d{4})$/.test(text) ? text.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, '$3-$2-$1') : '';
  return isIsoDate(iso) ? iso : null;
}
function counterKind(label: string): 'cpN1BalanceDays4' | 'cpNBalanceDays4' | 'rttBalanceDays4' | null {
  return /^(?:conges payes|cp)\s+(?:n\s*[-−–]\s*1|n1|n\s*[-−–]\s*un)\b/.test(label) ? 'cpN1BalanceDays4'
    : /^(?:conges payes|cp)\s+n\b/.test(label) ? 'cpNBalanceDays4'
      : /^(?:rtt|jours? (?:de )?rtt)\b/.test(label) ? 'rttBalanceDays4' : null;
}
function daysBasis(rows: Row[], headerIndex: number, label: string): RhPayslipDayBasis | null {
  const unitText = normalized([...rows.slice(Math.max(0, headerIndex - 1), headerIndex + 1).filter(row => row.page === rows[headerIndex].page).map(plain), label].join(' '));
  if (!/\bjours?\b/.test(unitText) || /\bheures?\b/.test(unitText)) return null;
  const ouvres = /\bjours? ouvres\b/.test(unitText), ouvrables = /\bjours? ouvrables\b/.test(unitText);
  return ouvres && ouvrables ? null : ouvres ? 'jours-ouvres' : ouvrables ? 'jours-ouvrables' : 'jours-non-precises';
}
function periodMismatch(rows: Row[], expectedMonth: string): boolean {
  const monthNames = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
  for (const row of rows) {
    const text = normalized(plain(row));
    if (/\bperiode\s+(?:de\s+paie\s+)?du\b/.test(text)) {
      const dates = text.match(/\b\d{2}\/\d{2}\/\d{4}\b/g) ?? [];
      const end = dates.length === 2 ? dateValue(dates[1]) : null;
      if (end && end.slice(0, 7) !== expectedMonth) return true;
    }
    if (/\bbulletin\b|\bmois de paie\b/.test(text)) {
      const numericMonth = /\b(20\d{2})-(0[1-9]|1[0-2])\b/.exec(text);
      if (numericMonth && `${numericMonth[1]}-${numericMonth[2]}` !== expectedMonth) return true;
      const named = new RegExp(`\\b(${monthNames.join('|')})\\s+(20\\d{2})\\b`).exec(text);
      if (named && `${named[2]}-${String(monthNames.indexOf(named[1]) + 1).padStart(2, '0')}` !== expectedMonth) return true;
    }
  }
  return false;
}

/** Faits imprimés uniquement. Aucune inférence depuis brut, NIR, date d’entrée ou taux. */
export function parseRhPayslipRows(source: Row[], expectedMonth?: string): RhPayslipExtraction {
  if (expectedMonth !== undefined && !isMonth(expectedMonth)) return empty('review', 'invalid-period');
  if (!Array.isArray(source) || !source.length || source.length > 20_000 || source.some(row => !Number.isInteger(row.page) || row.page < 1 || row.page > 20 || !Number.isInteger(row.line) || row.line < 1 || row.line > 20_000 || !Array.isArray(row.items) || row.items.some(item => typeof item.text !== 'string' || item.text.length > 5000 || ![item.x, item.y, item.width, item.height ?? 0].every(Number.isFinite) || item.width < 0)) || new Set(source.map(row => `${row.page}:${row.line}`)).size !== source.length) return empty('review', 'unreadable-text');
  const rows = [...source].sort((a, b) => a.page - b.page || a.line - b.line);
  if (!rows.some(row => plain(row))) return empty('review', 'unreadable-text');
  if (expectedMonth && periodMismatch(rows, expectedMonth)) return empty('review', 'period-mismatch');
  const result = empty();
  const seen = new Set<RhPayslipField>();
  const set = <K extends RhPayslipField>(key: K, value: RhPayslipFields[K]) => {
    result.fields[key] = (seen.has(key) ? observation('review', 'duplicate-field') : value) as RhPayslipFields[K]; seen.add(key);
  };
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index], text = normalized(plain(row));
    const firstNumber = cells(row).find(numeric)?.x;
    const label = normalized(row.items.filter(item => firstNumber === undefined || item.x < firstNumber).map(item => item.text).join(' '));
    const base = /^salaire (?:mensuel )?de base(?: mensuel)?(?:\s|$)/.test(label);
    const overtime = /^heures? supplementaires?(?:\s|$)/.test(label);
    const iccp = /^indemnite(?:s)? compensatrice(?:s)? (?:de )?conges payes(?:\s|$)/.test(label) || /^iccp(?:\s|$)/.test(label);
    const keys: RhPayslipField[] = base ? ['baseSalaryCents'] : overtime ? ['overtimeHours4', 'overtimeGrossCents'] : iccp ? ['iccpGrossCents'] : [];
    if (keys.length) {
      const columns = payrollColumns(rows, index);
      for (const key of keys) set(key, correction(label) || /\b(?:annualise|annuel|cumul|total|nets?|nettes?|fiscal(?:e|es)?|fiscaux|imposables?|exonerations?|plafonds?|deductions?|retenues?)\b/.test(label) ? observation<number>('review', 'signed-or-corrected', row) : columns ? valueInColumn(row, columns, key === 'overtimeHours4' ? 'quantity' : 'employee', key === 'overtimeHours4' ? 4 : 2) : observation<number>('review', 'column-unrecognized', row));
    }
    if (/\bdate (?:d )?anciennete\b|^anciennete\s*[:：]/.test(text)) {
      const dates = plain(row).match(/\b(?:\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})\b/g) ?? [];
      const date = dates.length === 1 ? dateValue(dates[0]) : null;
      set('seniorityDate', correction(text) ? observation('review', 'signed-or-corrected', row) : date ? observation('value', 'explicit-value', row, date) : observation('review', 'date-invalid', row));
    }
    const counter = counterKind(label);
    if (counter && firstNumber !== undefined) {
      let counterValue: RhPayslipObservation<number> = observation('review', 'column-unrecognized', row);
      for (let h = index - 1; h >= 0 && rows[h].page === row.page && index - h <= 5; h--) {
        const headers = headerCells(rows[h]);
        const solde = headers.filter(item => /^(?:solde|solde en jours|solde \(jours\))$/.test(normalized(item.text)));
        const numericColumns = headers.filter(item => /^(?:acquis|pris|solde|solde en jours|solde \(jours\))$/.test(normalized(item.text))).sort((a, b) => a.x - b.x);
        if (!solde.length && !numericColumns.length) continue;
        if (solde.length !== 1 || numericColumns.length < 2) break;
        const dayBasis = daysBasis(rows, h, label);
        if (!dayBasis) { counterValue = observation('review', 'unit-unconfirmed', row); break; }
        const columns: Column[] = numericColumns.map(item => ({ x: item.x + item.width / 2, role: item === solde[0] ? 'employee' : 'other' }));
        counterValue = correction(text) ? observation('review', 'signed-or-corrected', row) : valueInColumn(row, columns, 'employee', 4);
        if (counterValue.status === 'value') counterValue = { ...counterValue, dayBasis };
        break;
      }
      set(counter, counterValue);
    }
    // Seconde orientation PayFit : compteurs en colonnes, Acquis/Pris/Solde en lignes.
    if (/^solde(?: en jours(?: ouvres| ouvrables)?| \(jours(?: ouvres| ouvrables)?\))?$/.test(label)) {
      for (let h = index - 1; h >= 0 && rows[h].page === row.page && index - h <= 5; h--) {
        const header = headerCells(rows[h]);
        const counters = header.flatMap(item => { const key = counterKind(normalized(item.text)); return key ? [{ key, item }] : []; });
        if (counters.length < 2) continue;
        const dayBasis = daysBasis(rows, h, label);
        for (const { key, item } of counters) {
          const columns = counters.map<Column>(c => ({ x: c.item.x + c.item.width / 2, role: c.item === item ? 'employee' : 'other' })).sort((a, b) => a.x - b.x);
          const value = counters.filter(c => c.key === key).length !== 1 ? observation<number>('review', 'value-ambiguous', row)
            : !dayBasis ? observation<number>('review', 'unit-unconfirmed', row)
              : correction(text) ? observation<number>('review', 'signed-or-corrected', row) : valueInColumn(row, columns, 'employee', 4);
          set(key, value.status === 'value' ? { ...value, dayBasis: dayBasis! } : value);
        }
        break;
      }
    }
  }
  return result;
}

/** Le texte et le PDF ne quittent pas le lecteur ; seules les observations fermées sont rendues. */
export function extractRhPayslip(bytes: Uint8Array, expectedMonth?: string): Promise<RhPayslipExtraction> {
  return withRcPayslipRows(bytes, rows => parseRhPayslipRows(rows, expectedMonth), code => empty('review', RH_PAYSLIP_CODES.includes(code as RhPayslipCode) ? code as RhPayslipCode : 'pdf-unreadable'));
}
