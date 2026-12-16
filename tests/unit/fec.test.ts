import { describe, expect, it } from "vitest";
import { fixtureFecBytes, fixtureFecFilename, fixtureFecText } from "@/lib/fec/fixture";
import { FecError, parseFec, parseFecFilename } from "@/lib/fec/parser";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("lecture d'un FEC fictif (profil A, exercice clos le 30/09/2025)", () => {
  const r = parseFec(fixtureFecBytes({ exerciseEnd: "2025-09" }));

  it("reconnaît l'en-tête, le séparateur et la période", () => {
    expect(r.delimiter).toBe("tab");
    expect(r.amountFormat).toBe("debit-credit");
    expect(r.encoding).toBe("utf-8");
    expect(r.firstDate).toBe("2024-10-31");
    expect(r.lastDate).toBe("2025-09-30");
    expect(r.journals.map((j) => j.code)).toEqual(["BQ", "PAI"]);
  });

  it("cas de référence : 641100 en octobre 2024 = 13 840,00 € (somme des bruts fictifs), fichier équilibré", () => {
    const oct = r.lines.filter((l) => l.entryDate.startsWith("2024-10") && l.accountId === "641100");
    expect(oct.reduce((s, l) => s + l.debitCents, 0)).toBe(1384000);
    expect(r.balanced).toBe(true);
    expect(r.totalDebitCents).toBe(r.totalCreditCents);
    expect(r.unbalancedEntries).toBe(0);
  });

  it("nom de fichier normalisé : SIREN et clôture déduits", () => {
    expect(fixtureFecFilename({ exerciseEnd: "2025-09" })).toBe("000000000FEC20250930.txt");
    expect(parseFecFilename("000000000FEC20250930.txt")).toEqual({ siren: "000000000", closingDate: "2025-09-30" });
    expect(parseFecFilename("export-compta.txt")).toBeNull();
    expect(parseFecFilename("123456789FEC20250231.txt")).toBeNull();
  });

  it("même contenu en « | » et en Montant/Sens : mêmes montants", () => {
    const pipe = parseFec(fixtureFecBytes({ exerciseEnd: "2025-09", delimiter: "pipe" }));
    const sens = parseFec(fixtureFecBytes({ exerciseEnd: "2025-09", amountFormat: "montant-sens" }));
    expect(pipe.delimiter).toBe("pipe");
    expect(sens.amountFormat).toBe("montant-sens");
    for (const other of [pipe, sens]) {
      expect(other.totalDebitCents).toBe(r.totalDebitCents);
      expect(other.lines.map((l) => [l.accountId, l.debitCents, l.creditCents])).toEqual(r.lines.map((l) => [l.accountId, l.debitCents, l.creditCents]));
    }
  });

  it("BOM UTF-8 et ISO-8859-15 acceptés avec avertissement", () => {
    const bom = parseFec(fixtureFecBytes({ exerciseEnd: "2025-09", bom: true }));
    expect(bom.warnings.join(" ")).toContain("BOM");
    const latin = parseFec(Uint8Array.from([...fixtureFecText({ exerciseEnd: "2025-09" }).replace("Salaires 2024-10", "Salaires décalés 2024-10")].map((c) => c.charCodeAt(0) & 0xff)));
    expect(latin.encoding).toBe("iso-8859-15");
    expect(latin.lines.some((l) => l.label === "Salaires décalés 2024-10")).toBe(true);
  });
});

describe("contrôles FEC", () => {
  const base = fixtureFecText({ exerciseEnd: "2025-09", delimiter: "pipe" });
  const lines = base.split("\r\n");
  const rebuild = (fn: (rows: string[]) => string[]) => bytes(fn([...lines]).join("\r\n"));

  it("en-tête absent ou désordonné : refus", () => {
    expect(() => parseFec(bytes("Compte|Libelle\n1|2\n"))).toThrow(FecError);
    expect(() => parseFec(rebuild((r) => [r[0].replace("EcritureNum|EcritureDate", "EcritureDate|EcritureNum"), ...r.slice(1)]))).toThrow(/En-tête/);
  });
  it("débit et crédit tous deux renseignés : refus avec le numéro de ligne", () => {
    expect(() => parseFec(rebuild((r) => { r[1] = r[1].replace("|0,00|", "|1,00|").replace(/\|0,00\|/, "|1,00|"); return r; }))).toThrow(/Ligne 2/);
  });
  it("date invalide : refus", () => {
    expect(() => parseFec(rebuild((r) => { r[1] = r[1].replace(/\|20241031\|/, "|20241331|"); return r; }))).toThrow(/date invalide/);
  });
  it("montant avec trois décimales : refus ; point décimal : avertissement", () => {
    expect(() => parseFec(rebuild((r) => { r[1] = r[1].replace(/\|(\d+),(\d\d)\|/, "|$1,$2" + "5|"); return r; }))).toThrow(/montant invalide/);
    const dot = parseFec(rebuild((r) => { r[1] = r[1].replace(/\|(\d+),(\d\d)\|/, "|$1.$2|"); return r; }));
    expect(dot.warnings.join(" ")).toContain("Séparateur décimal");
  });
  it("écriture non équilibrée : lue et chiffrée par le lecteur (le refus relève des contrôles F03 et F04)", () => {
    const r = parseFec(rebuild((r) => { r[1] = r[1].replace(/\|(\d+),(\d\d)\|0,00\|/, (_, a, b) => `|${Number(a) + 1},${b}|0,00|`); return r; }));
    expect(r.balanced).toBe(false);
    expect(r.unbalancedEntries).toBe(1);
    expect(r.unbalancedSample).toEqual([{ journal: "PAI", number: "1", gapCents: 100 }]);
  });
  it("compte sans trois chiffres initiaux : refus", () => {
    expect(() => parseFec(rebuild((r) => { r[1] = r[1].replace("|641100|", "|6A1100|"); return r; }))).toThrow(/CompteNum/);
  });
  it("montants négatifs acceptés en centimes exacts", () => {
    const r = parseFec(bytes(`${lines[0]}\r\nOD|Divers|1|20250101|641100|Salaires|||P1|20250101|Régul|-12,34|0,00|||20250101||\r\nOD|Divers|1|20250101|421000|Personnel|||P1|20250101|Régul|0,00|-12,34|||20250101||\r\n`));
    expect(r.lines[0].debitCents).toBe(-1234);
    expect(r.balanced).toBe(true);
  });
});

describe("lettrage et tiers lus tels quels (Cap 13)", () => {
  const header = "JournalCode\tJournalLib\tEcritureNum\tEcritureDate\tCompteNum\tCompteLib\tCompAuxNum\tCompAuxLib\tPieceRef\tPieceDate\tEcritureLib\tDebit\tCredit\tEcritureLet\tDateLet\tValidDate\tMontantdevise\tIdevise";
  const row = (num: string, account: string, aux: string, auxLib: string, debit: string, credit: string, let_: string, dateLet: string) =>
    ["AC", "Achats", num, "20260115", account, "Compte fictif", aux, auxLib, "P1", "20260110", "Facture fictive", debit, credit, let_, dateLet, "20260116", "", ""].join("\t");
  it("EcritureLet, DateLet et CompAuxLib sont conservés ; un champ vide reste null", () => {
    const r = parseFec(bytes([header,
      row("1", "607000", "", "", "100,00", "0,00", "", ""),
      row("1", "401000", "F001", "Fournisseur fictif", "0,00", "100,00", "AA", "20260220"),
    ].join("\n")));
    expect(r.lines.map((l) => [l.auxiliaryAccount, l.auxiliaryLabel, l.lettering, l.letteringDate])).toEqual([
      [null, null, null, null],
      ["F001", "Fournisseur fictif", "AA", "2026-02-20"],
    ]);
  });
  it("ValidDate vide (export Pennylane) : ligne lue, date de validation n.d. et signalée", () => {
    const noValid = (r: string) => r.split("\t").map((c, i) => (i === 15 ? "" : c)).join("\t");
    const r = parseFec(bytes([header,
      noValid(row("1", "607000", "", "", "100,00", "0,00", "", "")),
      noValid(row("1", "401000", "F001", "Fournisseur fictif", "0,00", "100,00", "", "")),
    ].join("\n")));
    expect(r.lines.map((l) => l.validationDate)).toEqual([null, null]);
    expect(r.rejectedRows).toEqual([]);
    expect(r.balanced).toBe(true);
    expect(r.warnings).toContain("ValidDate vide sur toutes les lignes (la norme l'exige) : date de validation n.d.");
  });
  it("ValidDate renseignée mais illisible : refus", () => {
    const bad = row("1", "607000", "", "", "100,00", "0,00", "", "").replace("\t20260116\t", "\t2026-01-16\t");
    expect(() => parseFec(bytes([header, bad].join("\n")))).toThrow(/date invalide/);
  });
  it("une DateLet illisible est refusée", () => {
    expect(() => parseFec(bytes([header, row("1", "401000", "F001", "Fournisseur fictif", "0,00", "100,00", "AA", "2026-02-20")].join("\n")))).toThrow(FecError);
  });
});
