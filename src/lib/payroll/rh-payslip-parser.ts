import { isIsoDate, isMonth } from '@/lib/connectors/months';
import { withRcPayslipRows, type RcPayslipTextItem, type RcPayslipTextRow } from './rc-payslip-parser';
import type { CounterObservation, PrintedCounters, SeniorityDurationObservation } from './rh-payslip-supplements';

export const RH_PAYSLIP_PARSER_VERSION = 'payfit-rh-coordinate-v2';
export const RH_PAYSLIP_FIELDS = ['baseSalaryCents', 'overtimeHours4', 'overtimeGrossCents', 'iccpGrossCents', 'cpNBalanceDays4', 'cpN1BalanceDays4', 'rttBalanceDays4', 'seniorityDate'] as const;
export type RhPayslipField = typeof RH_PAYSLIP_FIELDS[number];
export const RH_PAYSLIP_CODES = ['explicit-value', 'not-present', 'unreadable-text', 'invalid-pdf', 'pdf-unreadable', 'page-limit', 'text-limit', 'column-unrecognized', 'value-ambiguous', 'signed-or-corrected', 'duplicate-field', 'unit-unconfirmed', 'date-invalid', 'unsafe-value', 'period-mismatch', 'invalid-period', 'multiple-payslips', 'pdf-unavailable', 'pdf-content-changed', 'pdf-invalid-response', 'pdf-not-found', 'pdf-timeout'] as const;
export type RhPayslipCode = typeof RH_PAYSLIP_CODES[number];
export type RhPayslipDayBasis = 'jours-ouvres' | 'jours-ouvrables' | 'jours-non-precises';
export type RhPayslipObservation<T extends number | string = number | string> = { status: 'value' | 'missing' | 'review'; value: T | null; code: RhPayslipCode; page: number | null; line: number | null; dayBasis?: RhPayslipDayBasis };
export type RhPayslipFields = { [K in RhPayslipField]: RhPayslipObservation<K extends 'seniorityDate' ? string : number> };
export type RhPayslipExtraction = { parserVersion: string; fields: RhPayslipFields; counters?: PrintedCounters; seniorityDuration?: SeniorityDurationObservation };
type Row = RcPayslipTextRow;
type Item = RcPayslipTextItem;
type Column = { x: number; role: 'quantity' | 'employee' | 'employer' | 'rate' | 'other' };
const normalized = (text: string) => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, ' ').replace(/\s+/g, ' ').trim();
const plain = (row: Row) => row.items.map(item => item.text).join(' ').replace(/\s+/g, ' ').trim();
const observation = <T extends number | string>(status: RhPayslipObservation<T>['status'], code: RhPayslipCode, row?: Row, value: T | null = null): RhPayslipObservation<T> => ({ status, code, value, page: row?.page ?? null, line: row?.line ?? null });
function empty(status: 'missing' | 'review' = 'missing', code: RhPayslipCode = 'not-present'): RhPayslipExtraction {
  return { parserVersion: RH_PAYSLIP_PARSER_VERSION, fields: Object.fromEntries(RH_PAYSLIP_FIELDS.map(field => [field, observation(status, code)])) as RhPayslipFields,
    counters: { cpN: counterObservation(status, code), cpN1: counterObservation(status, code), rtt: counterObservation(status, code) },
    seniorityDuration: durationObservation(status, code) };
}
function counterObservation(status: CounterObservation['status'], code: RhPayslipCode, row?: Row): CounterObservation { return { status, code, page: row?.page ?? null, line: row?.line ?? null, value4: null, unit: 'unknown' }; }
function durationObservation(status: SeniorityDurationObservation['status'], code: RhPayslipCode, row?: Row): SeniorityDurationObservation { return { status, code, page: row?.page ?? null, line: row?.line ?? null, years: null, months: null, days: null }; }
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
  for (const item of counterLabelCells(row)) {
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
/** « CP », « N- », « 1 » est une étiquette : le 1 n'est pas une valeur du compteur. */
function counterLabelCells(row: Row): Item[] {
  const sorted = [...row.items].sort((a, b) => a.x - b.x), result: Item[] = [];
  for (let index = 0; index < sorted.length; index++) {
    const item = sorted[index], next = sorted[index + 1], after = sorted[index + 2];
    const gap = (a: Item, b: Item) => b.x - a.x - a.width;
    if (/^(?:cp|conges payes)\s+n\s*[-−–]$/.test(normalized(item.text)) && next?.text.trim() === '1' && gap(item, next) >= -1 && gap(item, next) <= 12) {
      result.push({ ...item, text: `${item.text}1`, width: next.x + next.width - item.x }); index++;
    } else if (/^(?:cp|conges payes)$/.test(normalized(item.text)) && next && /^n\s*[-−–]$/i.test(next.text.trim()) && after?.text.trim() === '1' && gap(item, next) >= -1 && gap(item, next) <= 12 && gap(next, after) >= -1 && gap(next, after) <= 12) {
      result.push({ ...item, text: `${item.text} N-1`, width: after.x + after.width - item.x }); index += 2;
    } else result.push({ ...item });
  }
  return result;
}
function headerCells(row: Row): Item[] {
  const result: Item[] = [];
  for (const item of counterLabelCells(row)) {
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
function valueInColumn(row: Row, columns: Column[], role: 'employee' | 'quantity', digits: 2 | 4, signedStock = false): RhPayslipObservation<number> {
  const index = columns.findIndex(column => column.role === role);
  if (index < 0 || columns.filter(column => column.role === role).length !== 1) return observation('review', 'column-unrecognized', row);
  const column = columns[index];
  // Les compteurs peuvent avoir une autre colonne non reconnue à gauche. La
  // demi-distance au voisin borne aussi les colonnes externes du tableau.
  const left = index === 0 ? column.x - (signedStock && columns.length > 1 ? (columns[1].x - column.x) / 2 : 65) : (columns[index - 1].x + column.x) / 2;
  const right = index === columns.length - 1 ? column.x + (signedStock && columns.length > 1 ? (column.x - columns[index - 1].x) / 2 : 65) : (column.x + columns[index + 1].x) / 2;
  const values = cells(row).filter(item => item.x + item.width / 2 >= left && item.x + item.width / 2 < right && numeric(item));
  if (values.length !== 1) return observation('review', 'value-ambiguous', row);
  if (!signedStock && /^[\s(−–-]/.test(values[0].text.trim()) && /[−–(-]/.test(values[0].text)) return observation('review', 'signed-or-corrected', row);
  const value = scaled(values[0].text, digits);
  if (value === null) return observation('review', 'value-ambiguous', row);
  if (value < 0 && !signedStock) return observation('review', 'signed-or-corrected', row);
  return observation('value', 'explicit-value', row, value);
}
function dateValue(text: string): string | null {
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : /^(\d{2})\/(\d{2})\/(\d{4})$/.test(text) ? text.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, '$3-$2-$1') : '';
  return isIsoDate(iso) ? iso : null;
}
function counterKind(label: string): 'cpN1BalanceDays4' | 'cpNBalanceDays4' | 'rttBalanceDays4' | null {
  return /^(?:conges payes|cp)\s+(?:n\s*[-−–]\s*1|n1|n\s*[-−–]\s*un)\b/.test(label) ? 'cpN1BalanceDays4'
    : /^(?:conges payes|cp)\s+n\b(?!\s*[-−–]|\s*\d)/.test(label) ? 'cpNBalanceDays4'
      : /^(?:rtt|jours? (?:de )?rtt)\b/.test(label) ? 'rttBalanceDays4' : null;
}
function counterUnit(rows: Row[], headerIndex: number, label: string, region: { left: number; right: number }): Pick<CounterObservation, 'unit' | 'dayBasis'> | null {
  // Une mention « jours » dans un bloc voisin ne définit pas ce compteur.
  const localRows = rows.slice(Math.max(0, headerIndex - 1), headerIndex + 1).filter(row => row.page === rows[headerIndex].page);
  const unitText = normalized([...localRows.flatMap(row => row.items.filter(item => item.x + item.width / 2 >= region.left && item.x + item.width / 2 <= region.right).map(item => item.text)), label].join(' '));
  const days = /\bjours?\b/.test(unitText), hours = /\bheures?\b/.test(unitText);
  if (days && hours) return null;
  if (!days) return { unit: hours ? 'hours' : 'unknown' };
  const ouvres = /\bjours? ouvres\b/.test(unitText), ouvrables = /\bjours? ouvrables\b/.test(unitText);
  return ouvres && ouvrables ? null : { unit: 'days', dayBasis: ouvres ? 'jours-ouvres' : ouvrables ? 'jours-ouvrables' : 'jours-non-precises' };
}
function printedCounter(value: RhPayslipObservation<number>, unit: ReturnType<typeof counterUnit>): CounterObservation {
  return value.status === 'value' && unit ? { status: 'value', code: value.code, value4: value.value, page: value.page, line: value.line, ...unit }
    : { ...counterObservation('review', unit ? value.code : 'unit-unconfirmed'), page: value.page, line: value.line };
}
function dayCounter(value: CounterObservation): RhPayslipObservation<number> {
  return value.status === 'value' && value.unit === 'days' ? { status: 'value', code: value.code, value: value.value4, page: value.page, line: value.line, dayBasis: value.dayBasis }
    : { status: 'review', code: value.status === 'value' ? 'unit-unconfirmed' : value.code, value: null, page: value.page, line: value.line };
}
function seniorityValue(row: Row): { text: string; explicitDate: boolean; ambiguous?: boolean } | null {
  const items = [...row.items].sort((a, b) => a.x - b.x);
  if (items.filter(item => /^(?:date\s+(?:d\s+)?anciennete|anciennete)\b/.test(normalized(item.text))).length > 1) return { text: '', explicitDate: false, ambiguous: true };
  for (let index = 0; index < items.length; index++) {
    const text = normalized(items[index].text);
    const match = /^(date\s+(?:d\s+)?anciennete|anciennete)\s*[:：]?\s*(.*)$/.exec(text);
    if (!match) continue;
    let value = match[2];
    // Dans une même cellule, un autre intitulé marque la fin du champ.
    value = value.split(/\b(?:date (?:d )?(?:entree|sortie|naissance)|entree|sortie|naissance|matricule|emploi|qualification)\b/, 1)[0].trim();
    if (!value) {
      const next = items[index + 1];
      if (next && next.x >= items[index].x + items[index].width - 1 && next.x - items[index].x - items[index].width <= 180
        && !/^(?:date|entree|sortie|naissance|matricule|emploi|qualification)\b/.test(normalized(next.text))) {
        value = normalized(next.text);
        let last = next;
        for (let n = index + 2; n < items.length && items[n].x - last.x - last.width <= 12; n++) {
          if (!/^(?:\d+|ans?|annees?|mois|jours?|et|[,;])$/.test(normalized(items[n].text))) break;
          value += ` ${normalized(items[n].text)}`; last = items[n];
        }
      }
    }
    return { text: value, explicitDate: match[1].startsWith('date') };
  }
  return null;
}
function printedSeniority(text: string, row: Row): SeniorityDurationObservation {
  const unavailable = (code: RhPayslipCode) => durationObservation('review', code, row);
  if (correction(text) || /[−–-]\s*\d|\b(?:future?|dans)\b/.test(text)) return unavailable('signed-or-corrected');
  const parts: { years: number | null; months: number | null; days: number | null } = { years: null, months: null, days: null };
  const pattern = /\b(\d+)\s*(ans?|annees?|mois|jours?)\b/g;
  const matches = [...text.matchAll(pattern)];
  if (!matches.length || text.replace(pattern, '').replace(/\bet\b/g, '').replace(/[\s,:;]/g, '')) return unavailable('value-ambiguous');
  for (const match of matches) {
    const key = /^(?:an|annee)/.test(match[2]) ? 'years' : match[2] === 'mois' ? 'months' : 'days';
    const value = Number(match[1]);
    if (parts[key] !== null || !Number.isSafeInteger(value) || value > (key === 'years' ? 80 : key === 'months' ? 11 : 31)) return unavailable('value-ambiguous');
    parts[key] = value;
  }
  return { ...durationObservation('value', 'explicit-value', row), ...parts };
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
  if (!Array.isArray(source) || !source.length || source.length > 20_000 || source.some(row => !row || typeof row !== 'object' || !Number.isInteger(row.page) || row.page < 1 || row.page > 20 || !Number.isInteger(row.line) || row.line < 1 || row.line > 20_000 || !Array.isArray(row.items) || row.items.some(item => !item || typeof item !== 'object' || typeof item.text !== 'string' || item.text.length > 5000 || ![item.x, item.y, item.width, item.height ?? 0].every(Number.isFinite) || item.width < 0)) || new Set(source.map(row => `${row.page}:${row.line}`)).size !== source.length) return empty('review', 'unreadable-text');
  const rows = [...source].sort((a, b) => a.page - b.page || a.line - b.line);
  if (!rows.some(row => plain(row))) return empty('review', 'unreadable-text');
  if (expectedMonth && periodMismatch(rows, expectedMonth)) return empty('review', 'period-mismatch');
  const result = empty();
  const seen = new Set<RhPayslipField>();
  const seenCounters = new Set<keyof PrintedCounters>();
  const setCounter = (key: 'cpN1BalanceDays4' | 'cpNBalanceDays4' | 'rttBalanceDays4', value: CounterObservation) => {
    const rawKey = key === 'cpN1BalanceDays4' ? 'cpN1' : key === 'cpNBalanceDays4' ? 'cpN' : 'rtt';
    result.counters![rawKey] = seenCounters.has(rawKey) ? counterObservation('review', 'duplicate-field') : value;
    seenCounters.add(rawKey);
    set(key, dayCounter(result.counters![rawKey]));
  };
  let seenDuration = false;
  const setDuration = (value: SeniorityDurationObservation) => {
    const previous = result.seniorityDuration!;
    const repeatedHeader = seenDuration && previous.status === 'value' && value.status === 'value' && previous.page !== value.page
      && previous.years === value.years && previous.months === value.months && previous.days === value.days;
    if (!repeatedHeader) result.seniorityDuration = seenDuration ? durationObservation('review', 'duplicate-field') : value;
    seenDuration = true;
  };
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
    const seniority = seniorityValue(row);
    if (seniority) {
      if (seniority.ambiguous) {
        set('seniorityDate', observation('review', 'duplicate-field', row));
        setDuration(durationObservation('review', 'duplicate-field', row));
        continue;
      }
      const dates = seniority.text.match(/\b(?:\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})\b/g) ?? [];
      const date = dates.length === 1 && seniority.text === dates[0] ? dateValue(dates[0]) : null;
      if (date || seniority.explicitDate || dates.length) {
        set('seniorityDate', correction(seniority.text) ? observation('review', 'signed-or-corrected', row)
          : date && (!expectedMonth || date.slice(0, 7) <= expectedMonth) ? observation('value', 'explicit-value', row, date) : observation('review', 'date-invalid', row));
      } else setDuration(printedSeniority(seniority.text, row));
    }
    const counter = counterKind(label);
    if (counter && firstNumber !== undefined) {
      let counterValue: CounterObservation = counterObservation('review', 'column-unrecognized', row);
      let hasBalanceHeader = false;
      for (let h = index - 1; h >= 0 && rows[h].page === row.page && index - h <= 5; h--) {
        const headers = headerCells(rows[h]);
        const solde = headers.filter(item => /^(?:solde|solde en jours|solde \(jours\))$/.test(normalized(item.text)));
        const numericColumns = headers.filter(item => /^(?:acquis|pris|solde|solde en jours|solde \(jours\))$/.test(normalized(item.text))).sort((a, b) => a.x - b.x);
        if (!solde.length && !numericColumns.length) continue;
        hasBalanceHeader = solde.length > 0 && numericColumns.length >= 2;
        if (solde.length !== 1 || numericColumns.length < 2) break;
        const columns: Column[] = numericColumns.map(item => ({ x: item.x + item.width / 2, role: item === solde[0] ? 'employee' : 'other' }));
        const unit = counterUnit(rows, h, label, { left: Math.min(...row.items.filter(item => firstNumber === undefined || item.x < firstNumber).map(item => item.x)), right: Math.max(...numericColumns.map(item => item.x + item.width)) });
        counterValue = printedCounter(correction(text) ? observation('review', 'signed-or-corrected', row) : valueInColumn(row, columns, 'employee', 4, true), unit);
        break;
      }
      if (hasBalanceHeader) setCounter(counter, counterValue);
      else {
        // Une table « Restant » ou un simple résumé n'est pas la table Solde.
        // Sa géométrie non reconnue ne crée pas de doublon avec un solde sourcé.
        const rawKey = counter === 'cpN1BalanceDays4' ? 'cpN1' : counter === 'cpNBalanceDays4' ? 'cpN' : 'rtt';
        if (!seenCounters.has(rawKey)) {
          result.counters![rawKey] = counterValue;
          result.fields[counter] = dayCounter(counterValue);
        }
      }
    }
    // Seconde orientation PayFit : compteurs en colonnes, Acquis/Pris/Solde en lignes.
    if (/^solde(?: en jours(?: ouvres| ouvrables)?| \(jours(?: ouvres| ouvrables)?\))?$/.test(label)) {
      for (let h = index - 1; h >= 0 && rows[h].page === row.page && index - h <= 5; h--) {
        const header = headerCells(rows[h]);
        const counters = header.flatMap(item => { const key = counterKind(normalized(item.text)); return key ? [{ key, item }] : []; });
        if (counters.length < 2) continue;
        const unit = counterUnit(rows, h, label, { left: Math.min(...row.items.filter(item => firstNumber === undefined || item.x < firstNumber).map(item => item.x)), right: Math.max(...counters.map(c => c.item.x + c.item.width)) });
        for (const { key, item } of counters) {
          const columns = counters.map<Column>(c => ({ x: c.item.x + c.item.width / 2, role: c.item === item ? 'employee' : 'other' })).sort((a, b) => a.x - b.x);
          const value = counters.filter(c => c.key === key).length !== 1 ? observation<number>('review', 'value-ambiguous', row)
            : correction(text) ? observation<number>('review', 'signed-or-corrected', row) : valueInColumn(row, columns, 'employee', 4, true);
          setCounter(key, printedCounter(value, unit));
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
