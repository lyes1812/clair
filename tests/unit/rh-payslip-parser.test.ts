import { describe, expect, it } from 'vitest';
import { extractRhPayslip, parseRhPayslipRows, RH_PAYSLIP_FIELDS, RH_PAYSLIP_PARSER_VERSION } from '@/lib/payroll/rh-payslip-parser';
import type { RcPayslipTextItem, RcPayslipTextRow } from '@/lib/payroll/rc-payslip-parser';

const item = (text: string, x: number, width = 40, y = 500): RcPayslipTextItem => ({ text, x, y, width, height: 10 });
const row = (line: number, items: RcPayslipTextItem[], page = 1): RcPayslipTextRow => ({ page, line, items });
const header = (page = 1) => row(1, [item('Libellé', 20), item('Base', 280), item('Taux', 350), item('À payer', 420, 50), item('Charges patronales', 520, 65)], page);
const payrollRow = (label: string, amount: string, line = 2, quantity = '151,67', page = 1) => row(line, [item(label, 20, 220), item(quantity, 280), item('19,7800', 350), item(amount, 420, 50), item('999,99', 520)], page);
const groupedHeader = () => [
  row(1, [item('DÉSIGNATION', 20, 150), item('BASE', 280), item('PART SALARIÉ', 380, 60), item('PART EMPLOYEUR', 525, 70)]),
  row(2, [item('TAUX OU %', 360, 50), item('MONTANT', 450, 50), item('MONTANT', 535, 50)]),
];
const groupedRow = (label: string, amount: string, line = 3, quantity = '151,67') => row(line, [item(label, 20, 220), item(quantity, 280), item('19,7800', 360, 50), item(amount, 450, 50), item('999,99', 535, 50)]);
const counterHeader = (line = 1, unit = 'jours ouvrés') => row(line, [item(`Compteurs en ${unit}`, 20, 180), item('Acquis', 280), item('Pris', 350), item('Solde', 420, 50)]);
const counter = (label: string, value: string, line = 2) => row(line, [item(label, 20, 180), item('25,00', 280), item('18,00', 350), item(value, 420, 50)]);

function fictionalPdf(): Uint8Array {
  const text = (label: string, x: number, y: number) => `BT /F1 9 Tf 1 0 0 1 ${x} ${y} Tm (${label}) Tj ET\n`;
  const content = text('BULLETIN FICTIF - 2026-11', 20, 760)
    + text('DESIGNATION', 20, 720) + text('BASE', 280, 720) + text('PART SALARIE', 380, 720) + text('PART EMPLOYEUR', 525, 720)
    + text('TAUX OU %', 360, 700) + text('MONTANT', 450, 700) + text('MONTANT', 535, 700)
    + text('Salaire de base', 20, 680) + text('151,67', 280, 680) + text('19,7800', 360, 680) + text('3000,00', 450, 680) + text('999,99', 535, 680)
    + text('Date anciennete : 15/01/2022', 20, 650)
    + text('Compteurs en jours ouvres', 20, 610) + text('Acquis', 280, 610) + text('Pris', 350, 610) + text('Solde', 420, 610)
    + text('CP N', 20, 590) + text('25,00', 280, 590) + text('18,00', 350, 590) + text('7,00', 420, 590);
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 650 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${content.length} >>\nstream\n${content}endstream`];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('') + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

describe('Compléments RH des bulletins — données entièrement fictives', () => {
  it('lit le salaire de base affiché dans la colonne salariale, sans reprendre base, taux ni cotisations', () => {
    const parsed = parseRhPayslipRows([header(), payrollRow('Salaire de base', '3 000,00')]);
    expect(parsed.fields.baseSalaryCents).toEqual({ status: 'value', code: 'explicit-value', value: 300000, page: 1, line: 2 });
    expect(parsed.parserVersion).toBe(RH_PAYSLIP_PARSER_VERSION);
    expect(parsed.fields.overtimeHours4.status).toBe('missing');
  });
  it('vérifie le montant et la quantité sur une entête PayFit à deux niveaux', () => {
    const parsed = parseRhPayslipRows([...groupedHeader(), groupedRow('Heures supplémentaires 25%', '123,45', 3, '4,5000')]);
    expect(parsed.fields.overtimeHours4).toMatchObject({ status: 'value', value: 45000, page: 1, line: 3 });
    expect(parsed.fields.overtimeGrossCents).toMatchObject({ status: 'value', value: 12345 });
  });
  it('reconnaît les parents décalés verticalement et une sous-entête retardée', () => {
    const rows = [
      row(1, [item('PART SALARIÉ', 340, 60, 620)]),
      row(2, [item('DÉSIGNATION', 30, 120, 612), item('BASE', 245, 50, 612), item('PART EMPLOYEUR', 480, 90, 612)]),
      row(3, [item('NOTE FICTIVE', 30, 80, 608)]),
      row(4, [item('TAUX OU %', 325, 50, 604), item('MONTANT', 400, 50, 604)]),
      row(5, [item('Salaire de base', 25, 180, 580), item('151,67', 245, 40, 580), item('19,78', 325, 40, 580), item('3000,00', 410, 40, 580)]),
    ];
    expect(parseRhPayslipRows(rows).fields.baseSalaryCents).toMatchObject({ status: 'value', value: 300000 });
  });
  it('lit ICCP uniquement depuis une ligne explicite et sa colonne salariale', () => {
    const parsed = parseRhPayslipRows([header(), payrollRow('Indemnité compensatrice de congés payés', '750,12')]);
    expect(parsed.fields.iccpGrossCents).toMatchObject({ status: 'value', value: 75012 });
    expect(parsed.fields.baseSalaryCents.status).toBe('missing');
  });
  it('distingue CP N, CP N−1 et RTT, et lit le solde imprimé sans faire acquis moins pris', () => {
    const parsed = parseRhPayslipRows([counterHeader(), counter('CP N', '6,25'), counter('CP N-1', '3,5000', 3), counter('RTT', '1,2500', 4)]);
    expect(parsed.fields.cpNBalanceDays4).toMatchObject({ status: 'value', value: 62500, dayBasis: 'jours-ouvres' });
    expect(parsed.fields.cpN1BalanceDays4).toMatchObject({ status: 'value', value: 35000, dayBasis: 'jours-ouvres' });
    expect(parsed.fields.rttBalanceDays4).toMatchObject({ status: 'value', value: 12500, dayBasis: 'jours-ouvres' });
  });
  it('préserve la convention jours ouvrables ou non précisée sans conversion', () => {
    expect(parseRhPayslipRows([counterHeader(1, 'jours ouvrables'), counter('CP N', '7,00')]).fields.cpNBalanceDays4).toMatchObject({ value: 70000, dayBasis: 'jours-ouvrables' });
    expect(parseRhPayslipRows([counterHeader(1, 'jours'), counter('RTT', '7,00')]).fields.rttBalanceDays4).toMatchObject({ value: 70000, dayBasis: 'jours-non-precises' });
  });
  it('lit l’autre orientation des compteurs : colonnes CP/RTT et seule ligne Solde', () => {
    const source = [
      row(1, [item('Compteurs en jours ouvrables', 20, 200)]),
      row(2, [item('CP N-1', 280, 50), item('CP N', 380, 50), item('RTT', 480, 50)]),
      row(3, [item('Acquis', 20), item('25,00', 280), item('12,50', 380), item('3,00', 480)]),
      row(4, [item('Pris', 20), item('18,00', 280), item('10,00', 380), item('1,00', 480)]),
      row(5, [item('Solde', 20), item('6,25', 280), item('2,75', 380), item('1,50', 480)]),
    ];
    const parsed = parseRhPayslipRows(source);
    expect(parsed.fields.cpN1BalanceDays4).toMatchObject({ status: 'value', value: 62500, dayBasis: 'jours-ouvrables', line: 5 });
    expect(parsed.fields.cpNBalanceDays4).toMatchObject({ status: 'value', value: 27500, dayBasis: 'jours-ouvrables', line: 5 });
    expect(parsed.fields.rttBalanceDays4).toMatchObject({ status: 'value', value: 15000, dayBasis: 'jours-ouvrables', line: 5 });
    expect(parseRhPayslipRows(source.slice(0, 4)).fields.cpNBalanceDays4.status).toBe('missing');
  });
  it('refuse l’autre orientation si unité absente, colonnes répétées ou deux soldes', () => {
    const title = row(1, [item('Compteurs', 20)]);
    const h = row(2, [item('CP N-1', 280, 50), item('CP N', 380, 50), item('RTT', 480, 50)]);
    const s = row(3, [item('Solde', 20), item('6,25', 280), item('2,75', 380), item('1,50', 480)]);
    expect(parseRhPayslipRows([title, h, s]).fields.cpNBalanceDays4).toMatchObject({ status: 'review', code: 'unit-unconfirmed', value: null });
    const days = row(1, [item('Compteurs en jours', 20, 180)]);
    expect(parseRhPayslipRows([days, h, s, { ...s, line: 4 }]).fields.cpNBalanceDays4).toMatchObject({ status: 'review', code: 'duplicate-field', value: null });
    const repeated = row(2, [item('CP N', 280, 50), item('CP N', 380, 50), item('RTT', 480, 50)]);
    expect(parseRhPayslipRows([days, repeated, s]).fields.cpNBalanceDays4.status).toBe('review');
  });
  it('refuse un solde sans unité ou imprimé en heures', () => {
    for (const unit of ['', 'heures']) {
      expect(parseRhPayslipRows([counterHeader(1, unit), counter('RTT', '7,00')]).fields.rttBalanceDays4).toMatchObject({ status: 'review', code: 'unit-unconfirmed', value: null });
    }
  });
  it('ne reconstitue pas de solde à partir de seuls acquis et pris', () => {
    const h = row(1, [item('Compteurs en jours', 20, 180), item('Acquis', 280), item('Pris', 350)]);
    expect(parseRhPayslipRows([h, counter('CP N', '7,00')]).fields.cpNBalanceDays4).toMatchObject({ status: 'review', code: 'column-unrecognized', value: null });
  });
  it('exige une date explicitement qualifiée ancienneté, pas entrée ni NIR', () => {
    const parsed = parseRhPayslipRows([row(1, [item('Date entrée : 10/03/2024', 20, 250)]), row(2, [item('NIR FICTIF_NON_UTILISE', 20, 250)]), row(3, [item("Date d’ancienneté : 15/01/2022", 20, 250)])]);
    expect(parsed.fields.seniorityDate).toEqual({ status: 'value', code: 'explicit-value', value: '2022-01-15', page: 1, line: 3 });
    expect(JSON.stringify(parsed)).not.toMatch(/NIR|entree|10\/03\/2024/);
  });
  it('une date impossible ou ambiguë reste à vérifier', () => {
    for (const text of ['Date ancienneté : 31/02/2022', 'Date ancienneté : 01/01/2022 et 01/01/2023']) {
      expect(parseRhPayslipRows([row(1, [item(text, 20, 350)])]).fields.seniorityDate).toMatchObject({ status: 'review', code: 'date-invalid', value: null });
    }
  });
  it('conserve les compteurs imprimés sans unité, sans les transformer en jours', () => {
    const parsed = parseRhPayslipRows([counterHeader(1, ''), counter('CP N', '6,25'), counter('CP N-1', '3,50', 3), counter('RTT', '1,25', 4)]);
    expect(parsed.counters?.cpN).toMatchObject({ status: 'value', value4: 62500, unit: 'unknown', code: 'explicit-value' });
    expect(parsed.counters?.cpN1).toMatchObject({ status: 'value', value4: 35000, unit: 'unknown' });
    expect(parsed.counters?.rtt).toMatchObject({ status: 'value', value4: 12500, unit: 'unknown' });
    expect(parsed.fields.cpNBalanceDays4).toMatchObject({ status: 'review', value: null, code: 'unit-unconfirmed' });
    expect(parsed.counters?.cpN).not.toHaveProperty('dayBasis');
  });
  it('conserve une unité heures imprimée sans conversion implicite', () => {
    const parsed = parseRhPayslipRows([counterHeader(1, 'heures'), counter('RTT', '3,7500')]);
    expect(parsed.counters?.rtt).toMatchObject({ status: 'value', value4: 37500, unit: 'hours' });
    expect(parsed.fields.rttBalanceDays4).toMatchObject({ status: 'review', value: null, code: 'unit-unconfirmed' });
  });
  it('autorise un solde explicitement négatif, sans autoriser un salaire négatif', () => {
    const parsed = parseRhPayslipRows([counterHeader(), counter('CP N', '-1,5000')]);
    expect(parsed.counters?.cpN).toMatchObject({ status: 'value', value4: -15000, unit: 'days', dayBasis: 'jours-ouvres' });
    expect(parsed.fields.cpNBalanceDays4).toMatchObject({ status: 'value', value: -15000 });
    expect(parseRhPayslipRows([header(), payrollRow('Salaire de base', '-100,00')]).fields.baseSalaryCents.status).toBe('review');
  });
  it('borne les colonnes externes CP pour exclure une autre colonne numérique inconnue', () => {
    const source = [
      row(1, [item('Congés', 375, 60)]),
      row(2, [item('AUTRE COMPTEUR FICTIF', 405, 20), item('CP N-1', 460, 20), item('CP N', 500, 20), item('RTT', 540, 20)]),
      row(3, [item('Solde', 375, 30), item('99,00', 420, 20), item('4,25', 460, 20), item('2,50', 500, 20), item('1,75', 540, 20)]),
    ];
    const parsed = parseRhPayslipRows(source);
    expect(parsed.counters?.cpN1).toMatchObject({ status: 'value', value4: 42500, unit: 'unknown' });
    expect(parsed.counters?.cpN).toMatchObject({ status: 'value', value4: 25000, unit: 'unknown' });
    expect(parsed.counters?.rtt).toMatchObject({ status: 'value', value4: 17500, unit: 'unknown' });
    expect(JSON.stringify(parsed)).not.toContain('990000');
  });
  it('un résumé Restant non reconnu ne crée pas de doublon avec la table Solde d’une autre page', () => {
    const parsed = parseRhPayslipRows([
      row(1, [item('Pris', 280), item('Acquis', 350), item('Restant', 420)]), counter('CP N', '99,00'),
      row(1, [item('CP N-1', 460, 20), item('CP N', 500, 20), item('RTT', 540, 20)], 3),
      row(2, [item('Solde', 375, 30), item('4,25', 460, 20), item('2,50', 500, 20), item('1,75', 540, 20)], 3),
    ]);
    expect(parsed.counters?.cpN).toMatchObject({ status: 'value', value4: 25000, unit: 'unknown', page: 3 });
    expect(parsed.fields.cpNBalanceDays4).toMatchObject({ status: 'review', code: 'unit-unconfirmed', value: null });
  });
  it('ne prend pas l’unité jours d’un bloc voisin éloigné du tableau des compteurs', () => {
    const parsed = parseRhPayslipRows([
      row(1, [item('Résumé en jours ouvrés', 20, 160), item('Congés', 375, 60)]),
      row(2, [item('CP N-1', 460, 20), item('CP N', 500, 20), item('RTT', 540, 20)]),
      row(3, [item('Solde', 375, 30), item('4,25', 460, 20), item('2,50', 500, 20), item('1,75', 540, 20)]),
    ]);
    expect(parsed.counters?.cpN).toMatchObject({ status: 'value', unit: 'unknown', value4: 25000 });
    expect(parsed.fields.cpNBalanceDays4).toMatchObject({ status: 'review', code: 'unit-unconfirmed', value: null });
  });
  it('ne reconnaît jamais CP N-2 comme CP N', () => {
    const parsed = parseRhPayslipRows([counterHeader(), counter('CP N-2', '9,00')]);
    expect(parsed.counters?.cpN.status).toBe('missing');
    expect(parsed.counters?.cpN1.status).toBe('missing');
    expect(parsed.fields.cpNBalanceDays4.status).toBe('missing');
  });
  it('recompose CP / N- / 1 avant de rechercher la première valeur numérique', () => {
    const label = row(2, [item('CP', 20, 12), item('N-', 35, 10), item('1', 48, 5), item('25,00', 280), item('18,00', 350), item('6,25', 420, 50)]);
    const parsed = parseRhPayslipRows([counterHeader(), label]);
    expect(parsed.counters?.cpN1).toMatchObject({ status: 'value', value4: 62500 });
    expect(parsed.counters?.cpN.status).toBe('missing');
  });
  it('lit une durée d’ancienneté imprimée et laisse ses composantes absentes nulles', () => {
    for (const [text, expected] of [
      ['Ancienneté : 3 ans 2 mois 5 jours', { years: 3, months: 2, days: 5 }],
      ['Ancienneté : 4 ans', { years: 4, months: null, days: null }],
      ['Ancienneté : 7 mois', { years: null, months: 7, days: null }],
      ['Ancienneté : 0 an, 0 mois et 0 jour', { years: 0, months: 0, days: 0 }],
    ] as const) {
      const parsed = parseRhPayslipRows([row(1, [item(text, 20, 300)])]);
      expect(parsed.seniorityDuration).toMatchObject({ status: 'value', code: 'explicit-value', ...expected });
      expect(parsed.fields.seniorityDate).toMatchObject({ status: 'missing', code: 'not-present', value: null });
    }
  });
  it('isole la cellule de durée et ignore le nombre sans rapport situé à droite', () => {
    const parsed = parseRhPayslipRows([row(1, [item('ANCIENNETÉ', 220, 40), item('3 ans 2 mois', 325, 50), item('151,67', 535, 40)])]);
    expect(parsed.seniorityDuration).toMatchObject({ status: 'value', years: 3, months: 2, days: null });
    expect(JSON.stringify(parsed)).not.toContain('151,67');
  });
  it('une date d’entrée adjacente ne devient jamais une date d’ancienneté', () => {
    for (const items of [
      [item('Ancienneté : 3 ans Date entrée : 10/03/2024', 20, 400)],
      [item('ANCIENNETÉ', 220, 40), item('3 ans 2 mois', 325, 50), item('Date entrée', 400, 60), item('10/03/2024', 470, 60)],
    ]) {
      const parsed = parseRhPayslipRows([row(1, items)]);
      expect(parsed.seniorityDuration).toMatchObject({ status: 'value', years: 3 });
      expect(parsed.fields.seniorityDate.status).toBe('missing');
    }
  });
  it('déduplique le même en-tête d’ancienneté répété sur plusieurs pages, mais bloque les conflits', () => {
    const first = row(1, [item('ANCIENNETÉ', 220, 40), item('3 ans 2 mois', 325, 50)]);
    expect(parseRhPayslipRows([first, { ...first, page: 2 }, { ...first, page: 3 }]).seniorityDuration).toMatchObject({ status: 'value', years: 3, months: 2 });
    expect(parseRhPayslipRows([first, row(1, [item('ANCIENNETÉ', 220, 40), item('4 ans 2 mois', 325, 50)], 2)]).seniorityDuration).toMatchObject({ status: 'review', code: 'duplicate-field', years: null, months: null, days: null });
    expect(parseRhPayslipRows([first, { ...first, line: 2 }]).seniorityDuration?.status).toBe('review');
    expect(parseRhPayslipRows([row(1, [item('Ancienneté : 2 ans', 20, 130), item('Ancienneté : 3 ans', 300, 130)])]).seniorityDuration).toMatchObject({ status: 'review', code: 'duplicate-field', years: null });
  });
  it('refuse une durée malformée, négative, future, excessive ou une composante répétée', () => {
    for (const text of ['Ancienneté : -2 ans', 'Ancienneté future : 2 ans', 'Ancienneté : 81 ans', 'Ancienneté : 2 ans 12 mois', 'Ancienneté : 32 jours', 'Ancienneté : 2 ans 3 ans', 'Ancienneté : 1,5 an', 'Ancienneté : 2 ans 40']) {
      expect(parseRhPayslipRows([row(1, [item(text, 20, 350)])]).seniorityDuration).toMatchObject({ status: 'review', years: null, months: null, days: null });
    }
    expect(parseRhPayslipRows([row(1, [item('Date ancienneté : 01/01/2099', 20, 300)])], '2026-11').fields.seniorityDate.status).toBe('review');
  });
  it('rend les nouvelles observations manquantes ou indisponibles explicitement, sans aucun zéro implicite', async () => {
    const missing = parseRhPayslipRows([row(1, [item('AUCUNE DONNÉE FICTIVE', 20, 300)])]);
    expect(missing.counters?.cpN).toMatchObject({ status: 'missing', code: 'not-present', value4: null, unit: 'unknown' });
    expect(missing.seniorityDuration).toMatchObject({ status: 'missing', code: 'not-present', years: null, months: null, days: null });
    const invalid = await extractRhPayslip(new Uint8Array());
    expect(invalid.counters?.cpN).toMatchObject({ status: 'review', value4: null });
    expect(invalid.seniorityDuration).toMatchObject({ status: 'review', years: null, months: null, days: null });
  });
  it('aucune ligne explicite signifie missing, zéro imprimé signifie zéro vérifié', () => {
    const missing = parseRhPayslipRows([header(), payrollRow('Salaire brut', '3000,00')]);
    expect(RH_PAYSLIP_FIELDS.every(field => missing.fields[field].status === 'missing' && missing.fields[field].value === null)).toBe(true);
    expect(parseRhPayslipRows([header(), payrollRow('Salaire de base', '0,00')]).fields.baseSalaryCents).toMatchObject({ status: 'value', value: 0 });
  });
  it('n’utilise ni une base ni un montant employeur comme montant salarié manquant', () => {
    const source = payrollRow('Salaire de base', '3000,00');
    source.items = source.items.filter(i => i.x !== 420);
    expect(parseRhPayslipRows([header(), source]).fields.baseSalaryCents).toMatchObject({ status: 'review', code: 'value-ambiguous', value: null });
  });
  it('refuse l’entête absente, incomplète ou non qualifiée', () => {
    const unqualified = row(1, [item('Base', 280), item('Taux', 350), item('Montant', 420), item('Montant', 520)]);
    const invalidGroup = groupedHeader(); invalidGroup[0].items = invalidGroup[0].items.filter(i => i.text !== 'PART EMPLOYEUR');
    for (const rows of [[payrollRow('Salaire de base', '3000,00')], [unqualified, payrollRow('Salaire de base', '3000,00')], [...invalidGroup, groupedRow('Salaire de base', '3000,00')]]) {
      expect(parseRhPayslipRows(rows).fields.baseSalaryCents).toMatchObject({ status: 'review', code: 'column-unrecognized', value: null });
    }
  });
  it('n’assemble jamais une entête et une ligne de pages différentes', () => {
    expect(parseRhPayslipRows([header(), payrollRow('Salaire de base', '3000,00', 2, '151,67', 2)]).fields.baseSalaryCents).toMatchObject({ status: 'review', code: 'column-unrecognized' });
  });
  it('une table fiscale ou sociale après TOTAL BRUT ne récupère pas l’entête de rémunération', () => {
    for (const boundary of ['TOTAL BRUT', 'Salaire brut', 'Net fiscal', 'Cotisations et contributions sociales']) {
      const source = [header(), row(2, [item(boundary, 20, 220), item('3000,00', 420, 50)]), payrollRow('Heures supplémentaires exonérées', '100,00', 3, '4,00')];
      const parsed = parseRhPayslipRows(source);
      expect(parsed.fields.overtimeHours4).toMatchObject({ status: 'review', code: 'column-unrecognized', value: null });
      expect(parsed.fields.overtimeGrossCents).toMatchObject({ status: 'review', code: 'column-unrecognized', value: null });
      source[2] = payrollRow('Salaire de base', '3000,00', 3);
      expect(parseRhPayslipRows(source).fields.baseSalaryCents.status).toBe('review');
    }
  });
  it('une mention nette, fiscale ou d’exonération n’est jamais du brut HS', () => {
    for (const label of ['Heures supplémentaires nettes', 'Heures supplémentaires exonération fiscale', 'Heures supplémentaires plafond annuel', 'Heures supplémentaires imposables']) {
      const parsed = parseRhPayslipRows([header(), payrollRow(label, '100,00', 2, '4,00')]);
      expect(parsed.fields.overtimeGrossCents).toMatchObject({ status: 'review', code: 'signed-or-corrected', value: null });
      expect(parsed.fields.overtimeHours4.status).toBe('review');
    }
  });
  it('deux valeurs dans la colonne vérifiée ou une valeur trop précise restent ambiguës', () => {
    const r = payrollRow('Salaire de base', '3000,00'); r.items.push(item('100,00', 450, 20));
    expect(parseRhPayslipRows([header(), r]).fields.baseSalaryCents).toMatchObject({ status: 'review', code: 'value-ambiguous', value: null });
    expect(parseRhPayslipRows([header(), payrollRow('Salaire de base', '3000,1234')]).fields.baseSalaryCents.status).toBe('review');
  });
  it('refuse les doublons, plusieurs taux HS et corrections sans aucun total partiel', () => {
    expect(parseRhPayslipRows([header(), payrollRow('Salaire de base', '3000,00'), payrollRow('Salaire de base', '3000,00', 3)]).fields.baseSalaryCents).toMatchObject({ status: 'review', code: 'duplicate-field', value: null });
    const hs = parseRhPayslipRows([header(), payrollRow('Heures supplémentaires 25%', '100,00'), payrollRow('Heures supplémentaires 50%', '200,00', 3)]);
    expect(hs.fields.overtimeGrossCents).toMatchObject({ status: 'review', code: 'duplicate-field', value: null });
    expect(hs.fields.overtimeHours4.status).toBe('review');
    expect(parseRhPayslipRows([header(), payrollRow('Salaire de base rappel', '100,00')]).fields.baseSalaryCents).toMatchObject({ status: 'review', code: 'signed-or-corrected' });
  });
  it('les montants négatifs et soldes signés ne sont pas appliqués automatiquement', () => {
    expect(parseRhPayslipRows([header(), payrollRow('Salaire de base', '-100,00')]).fields.baseSalaryCents).toMatchObject({ status: 'review', code: 'signed-or-corrected', value: null });
    expect(parseRhPayslipRows([counterHeader(), counter('CP N', '(1,00)')]).fields.cpNBalanceDays4).toMatchObject({ status: 'review', value: null });
  });
  it('refuse une période PDF explicitement divergente mais accepte son absence', () => {
    for (const text of ['Période du 01/10/2026 au 31/10/2026', 'Bulletin de paie octobre 2026', 'BULLETIN FICTIF - 2026-10']) {
      const parsed = parseRhPayslipRows([row(1, [item(text, 20, 300)]), { ...header(), line: 2 }, payrollRow('Salaire de base', '3000,00', 3)], '2026-11');
      expect(RH_PAYSLIP_FIELDS.every(field => parsed.fields[field].status === 'review' && parsed.fields[field].code === 'period-mismatch')).toBe(true);
    }
    expect(parseRhPayslipRows([header(), payrollRow('Salaire de base', '3000,00')], '2026-11').fields.baseSalaryCents.status).toBe('value');
  });
  it('rejette les lignes malformées et métadonnées dupliquées, sans propager leur contenu', () => {
    for (const rows of [[], [null] as unknown as RcPayslipTextRow[], [row(1, [null] as unknown as RcPayslipTextItem[])], [row(1, [item('SECRET FICTIF', NaN)])], [header(), header()]]) {
      const parsed = parseRhPayslipRows(rows);
      expect(RH_PAYSLIP_FIELDS.every(field => parsed.fields[field].code === 'unreadable-text')).toBe(true);
      expect(JSON.stringify(parsed)).not.toMatch(/SECRET/);
    }
  });
  it('lit un vrai PDF fictif en mémoire sans restituer le document, nom ou libellé libre', async () => {
    const result = await extractRhPayslip(fictionalPdf(), '2026-11');
    expect(result.fields.baseSalaryCents).toMatchObject({ status: 'value', value: 300000 });
    expect(result.fields.cpNBalanceDays4).toMatchObject({ status: 'value', value: 70000, dayBasis: 'jours-ouvres' });
    expect(result.fields.seniorityDate).toMatchObject({ status: 'value', value: '2022-01-15' });
    expect(JSON.stringify(result)).not.toMatch(/BULLETIN|Salaire|MONTANT|pdfBytes|fullText|employeeName/);
  });
  it('faux PDF et PDF sans texte restent review, jamais des zéros', async () => {
    for (const bytes of [new Uint8Array(), new TextEncoder().encode('SECRET FICTIF'), new TextEncoder().encode('%PDF-1.7\nFICTIF')]) {
      const result = await extractRhPayslip(bytes);
      expect(RH_PAYSLIP_FIELDS.every(field => result.fields[field].status === 'review' && result.fields[field].value === null)).toBe(true);
    }
  });
});
