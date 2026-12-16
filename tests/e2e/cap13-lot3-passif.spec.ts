import { expect, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { fixtureIban } from "../../src/lib/bank/fixture";
import { agedCsv } from "../../src/lib/aged/fixture";
import { COMPANY_FEC_FILENAME, companyFecBytes } from "../../src/lib/fec/fixture-company";
import { CAPTURES, createWorkspaceAsAdmin, signUp } from "./helpers";

// Cap 13, lot L3 : passif par créance. Cas de référence écrit à la main (même calcul que tests/unit/claims.test.ts) :
//   FEC fictif au 31/10/2026 : dettes 54 000,00 € dont fournisseurs 401 4 000,00 € ; balance âgée fictive 4 450,00 €.
//   Passif = 54 000,00 − 4 000,00 + 4 450,00 = 54 450,00 €. Virement du 05/11 « AC-1 » 700,00 € : facture Œuvre payée
//   depuis, retirée du passif exigible (53 750,00 €). Échu : Alpha 3 000,00 €. Contrôle balance ↔ 401 : écart 450,00 €.
const run = Date.now().toString(36);
const slow = { timeout: 60_000 };
const IBAN = fixtureIban();
const camt = `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><GrpHdr><MsgId>F</MsgId></GrpHdr><Stmt><Id>S11</Id><FrToDt><FrDtTm>2026-11-01T00:00:00</FrDtTm><ToDtTm>2026-11-05T23:59:59</ToDtTm></FrToDt><Acct><Id><IBAN>${IBAN}</IBAN></Id><Ccy>EUR</Ccy></Acct><Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">15000.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-01</Dt></Dt></Bal><Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">14300.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-05</Dt></Dt></Bal><Ntry><Amt Ccy="EUR">700.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-11-05</Dt></BookgDt><NtryDtls><TxDtls><RmtInf><Ustrd>VIR SEPA FOURNISSEUR FICTIF OEUVRE AC-1</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>`;

async function apply(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: "Appliquer cette lecture" }).click();
  await expect(page.getByTestId("sync-active")).toBeVisible(slow);
}
const cents = (page: import("@playwright/test").Page, testid: string) => page.locator(`[data-testid="${testid}"] [data-money-cents]`).first();

test("Cap 13 lot L3 : passif par créance, rapprochement balance âgée ↔ FEC ↔ banque, rang et échéance par créance", async ({ page }) => {
  test.setTimeout(300_000);
  await signUp(page, { name: "Admin Cap 13 passif", email: `cap13p-${run}@test.invalid` });
  const { slug } = await createWorkspaceAsAdmin(page, `Cap 13 passif fictif ${run}`);

  await page.goto(`/e/${slug}/donnees/fec`);
  await page.getByLabel(/Fichiers FEC/).setInputFiles([{ name: COMPANY_FEC_FILENAME, mimeType: "text/plain", buffer: Buffer.from(companyFecBytes()) }]);
  await page.getByRole("button", { name: "Déposer et prévisualiser" }).click();
  await expect(page).toHaveURL(/\/donnees\/synchro\//, slow);
  await apply(page);

  await page.goto(`/e/${slug}/donnees/bank`);
  await page.locator("#bank-files").setInputFiles({ name: "releve-novembre.xml", mimeType: "application/xml", buffer: Buffer.from(camt) });
  await page.getByRole("button", { name: "Déposer et prévisualiser" }).click();
  await expect(page).toHaveURL(/\/donnees\/synchro\//, slow);
  await apply(page);

  // Sans balance âgée : fournisseurs lus dans le FEC, une créance par auxiliaire.
  const crisis = `/e/${slug}/studio-restructuring?vue=crisis&date=2026-10-31`;
  await page.goto(crisis);
  await expect(page.getByTestId("claims-aged-none")).toBeVisible(slow);
  await expect(cents(page, "claims-tile-passif")).toHaveAttribute("data-money-cents", "5400000");

  // Dépôt de la balance âgée (CSV), aperçu avec tranches recalculées, application.
  await page.goto(`/e/${slug}/donnees/aged`);
  await page.locator("#aged-files").setInputFiles({ name: "balance-agee.csv", mimeType: "text/csv", buffer: Buffer.from(agedCsv()) });
  await page.locator("#aged-date").fill("2026-10-31");
  await page.getByRole("button", { name: "Déposer et prévisualiser" }).click();
  await expect(page).toHaveURL(/\/donnees\/synchro\//, slow);
  await expect(page.getByTestId("aged-profile")).toContainText("Fournisseur");
  await expect(page.getByTestId("aged-preview-aging")).toContainText(/4\s450/);
  await page.screenshot({ path: `${CAPTURES}/cap13-l3-apercu.png`, fullPage: true });
  await apply(page);

  await page.goto(crisis);
  await expect(page.getByTestId("claims-aged-used")).toContainText("4 factures", slow);
  await expect(cents(page, "claims-tile-passif")).toHaveAttribute("data-money-cents", "5445000");
  await expect(cents(page, "claims-tile-exigible")).toHaveAttribute("data-money-cents", "5375000");
  await expect(cents(page, "claims-tile-echu")).toHaveAttribute("data-money-cents", "300000");
  await expect(page.getByTestId("claims-reconciliation")).toContainText("54 450,00");
  await expect(page.getByTestId("claims-control")).toHaveAttribute("data-strong", "true");
  await expect(page.getByTestId("claims-control")).toContainText("450,00");
  const table = page.getByTestId("claims-table");
  await expect(table.locator('tr[data-exigibility="payee"]')).toContainText("AC-1");
  await expect(table.locator('tr[data-exigibility="payee"]')).toContainText("payée le 05/11/2026");
  await expect(table.locator("tr", { hasText: "Emprunt bancaire" })).toHaveAttribute("data-exigibility", "nd");

  // Échéance et rang saisis pour l'emprunt : il sort en semaine 6 (semaine 1 = semaine de l'arrêté, du 26/10 au 01/11), classé « sûreté ».
  const loan = table.locator("tr", { hasText: "Emprunt bancaire" });
  await loan.locator('input[type="date"]').fill("2026-11-30");
  await loan.locator("select").selectOption("surete");
  await page.getByRole("button", { name: "Enregistrer rangs et échéances" }).click();
  await expect(page.getByTestId("claims-form")).toContainText("Rangs et échéances des créances enregistrés", slow);
  await page.goto(crisis);
  await expect(page.getByTestId("claims-table").locator("tr", { hasText: "Emprunt bancaire" })).toHaveAttribute("data-exigibility", "semaine");
  await expect(cents(page, "claims-schedule-s6")).toHaveAttribute("data-money-cents", "4900000");
  await expect(cents(page, "claims-schedule-s5")).toHaveAttribute("data-money-cents", "45000");
  await expect(page.getByTestId("claims-by-rank")).toContainText("Garanti par une sûreté");
  await page.getByTestId("crisis-claims").screenshot({ path: `${CAPTURES}/cap13-l3-passif.png` });

  // Autre date d'arrêté : la balance n'est pas utilisée et l'écran propose sa date.
  await page.goto(`/e/${slug}/studio-restructuring?vue=crisis&date=2026-10-30`);
  await expect(page.getByTestId("claims-aged-other-date")).toContainText("31/10/2026", slow);

  // Lot L5 : le passif alimente le plan de base. Cas de référence écrit à la main : départ au 05/11/2026 sur les relevés
  // (14 300,00 €), semaine 1 du 02/11 au 08/11. Créances à échoir : Delta 450,00 le 24/11 (S4), emprunt 49 000,00 le 30/11
  // (S5), Gamma 300,00 le 20/12 (S7). Alpha (3 000,00, échue) reste gelée. Delta corrigée à 400,00, Gamma retirée :
  // S4 13 900,00, S5 −35 100,00, rupture en semaine 5. Scénario : moratoire de 100 % sur l'emprunt, repris en 2 mensualités
  // de 24 500,00 dès le 15/01/2027 (S11) : S5 13 900,00, S11 −10 600,00, 24 500,00 reportés après la semaine 13.
  const cash = `/e/${slug}/studio-restructuring?vue=cash&date=2026-10-31`;
  await page.goto(cash);
  await expect(page.getByTestId("cash-tile-rupture")).toContainText("Aucune", slow);
  await expect(page.getByTestId("cash-source-nd-clients")).toContainText("05/11/2026");
  await page.getByTestId("cash-source-toggle-creances").getByRole("button", { name: "Ajouter au plan" }).click();
  await expect(page.getByTestId("cash-source-creances")).toContainText("dans le plan de base", slow);
  await expect(page.getByTestId("cash-source-creances")).toContainText(/Arriéré échu au 31\/10\/2026 : 3\s000,00/);
  const weekly = (week: number) => page.locator(`[data-testid="cash-weeks-table"] tfoot td[data-week="${week}"] [data-money-cents]`);
  await expect(weekly(4)).toHaveAttribute("data-money-cents", "1385000");
  await expect(weekly(5)).toHaveAttribute("data-money-cents", "-3515000");
  await expect(page.getByTestId("cash-tile-rupture")).toContainText("Semaine 5");

  const lines = page.getByTestId("cash-generated-creances");
  const delta = lines.locator("tr", { hasText: "FD-77" });
  await delta.locator('input[name="amount"]').fill("400");
  await delta.getByRole("button", { name: /^Corriger/ }).click();
  await expect(weekly(4)).toHaveAttribute("data-money-cents", "1390000", slow);
  await expect(lines.locator("tr", { hasText: "FD-77" })).toContainText("corrigé");
  await lines.locator("tr", { hasText: "AC-3" }).getByRole("button", { name: /^Retirer/ }).click();
  await expect(lines.locator("tr", { hasText: "AC-3" })).toContainText("retirée", slow);
  await expect(page.getByTestId("cash-ignored")).toContainText("ligne calculée retirée par l’utilisateur");
  await expect(weekly(7)).toHaveAttribute("data-money-cents", "-3510000");
  await page.getByTestId("cash-generated").screenshot({ path: `${CAPTURES}/cap13-l5-lignes.png` });

  await page.getByTestId("cash-scenario-form").locator("#cash-scenario-name").fill("Moratoire fictif");
  await page.getByTestId("cash-scenario-form").getByRole("button", { name: "Créer le scénario" }).click();
  await expect(page).toHaveURL(/scenario=[0-9a-f-]{36}/, slow);
  await page.getByTestId("cash-measure-moratoire").locator("summary").click();
  const mora = page.getByTestId("cash-measure-moratoire-form");
  await mora.locator("#cash-mora-target").selectOption("liste");
  await mora.locator("#cash-mora-percent").fill("100");
  await mora.locator("#cash-mora-count").fill("2");
  await mora.locator("#cash-mora-frequency").selectOption("monthly");
  await mora.locator("#cash-mora-first").fill("2027-01-15");
  await mora.getByTestId("cash-mora-claims").locator("label", { hasText: "Emprunt" }).locator("input").check();
  await mora.getByRole("button", { name: "Ajouter le moratoire" }).click();
  await expect(page.getByTestId("cash-measures-table")).toContainText("Moratoire · 100 % gelé de 1 créance", slow);
  const scenario = (week: number) => page.locator(`[data-testid="cash-comparison-table"] tr[data-row="scenario"] td[data-week="${week}"] [data-money-cents]`);
  await expect(scenario(5)).toHaveAttribute("data-money-cents", "1390000");
  await expect(scenario(11)).toHaveAttribute("data-money-cents", "-1060000");
  await expect(page.locator('[data-testid="cash-scenario-beyond"] [data-money-cents]').first()).toHaveAttribute("data-money-cents", "2450000");
  await page.getByTestId("cash-scenario").screenshot({ path: `${CAPTURES}/cap13-l5-moratoire.png` });

  // Lot L6 : tableau de bord, mêmes chiffres que la vue Trésorerie et que l'écran du scénario.
  await page.goto(`/e/${slug}/studio-restructuring?vue=dashboard&date=2026-10-31`);
  await expect(page.getByTestId("restructuring-tabs")).toContainText("Cap 13 · Tableau de bord", slow);
  await expect(page.getByTestId("dashboard-tile-rupture")).toContainText("Semaine 5");
  await expect(cents(page, "dashboard-tile-low")).toHaveAttribute("data-money-cents", "-3510000");
  await expect(cents(page, "dashboard-tile-echu")).toHaveAttribute("data-money-cents", "300000");
  await expect(page.getByTestId("dashboard-tile-ratio")).toContainText(/\d,\d\d/);
  const scen = page.getByTestId("dashboard-scenarios-table").locator("tr", { hasText: "Moratoire fictif" });
  await expect(scen.locator('[data-cell="rupture"]')).toContainText("Semaine 11");
  await expect(scen.locator('[data-cell="beyond"] [data-money-cents]')).toHaveAttribute("data-money-cents", "2450000");
  await expect(page.getByTestId("dashboard-creditors-table").locator('tr[data-rank="1"]')).toContainText("Emprunt bancaire");
  await expect(page.getByTestId("dashboard-alerts")).toContainText("Balance âgée");
  await page.screenshot({ path: `${CAPTURES}/cap13-l6-tableau-de-bord.png`, fullPage: true });
  // Lot L7a : dossier Excel versionné (v1, puis v2 aux mêmes données), puis dossier PDF (v3), mêmes chiffres au centime.
  const xlsxHref = await page.getByTestId("cap13-export-xlsx").getAttribute("href");
  const pdfHref = await page.getByTestId("cap13-export-pdf").getAttribute("href");
  const workbook = async (expected: string) => {
    const response = await page.request.get(xlsxHref!);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-disposition"]).toContain(`-v${expected}.xlsx`);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(new Uint8Array(await response.body()) as unknown as ExcelJS.Buffer);
    return wb;
  };
  const rowOf = (wb: ExcelJS.Workbook, sheet: string, first: string) => { let found: ExcelJS.Row | undefined; wb.getWorksheet(sheet)!.eachRow((r) => { if (r.getCell(1).value === first) found = r; }); return found!; };
  const v1 = await workbook("1");
  for (const name of ["Passif par rang et échéance", "Créances", "Flux bancaires catégorisés", "Contrôles", "Hypothèses"]) expect(v1.getWorksheet(name)).toBeDefined();
  expect(rowOf(v1, "Synthèse", "Point bas du plan de base").getCell(2).value).toBe(-35100);
  expect(rowOf(v1, "Passif par rang et échéance", "Total du passif exigible").getCell(3).value).toBe(3000);
  expect(rowOf(v1, "Filtres", "Mention").getCell(2).value).toBe("Document préparatoire, confidentiel");
  const fingerprint = String(rowOf(v1, "Filtres", "Empreinte des données (SHA-256)").getCell(2).value);
  expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
  const v2 = await workbook("2");
  expect(rowOf(v2, "Filtres", "Version").getCell(2).value).toBe("v2 (mêmes données que la v1)");
  const total = rowOf(v2, "Passif par rang et échéance", "Total du passif exigible").getCell(19).value as number;
  expect(total).toBe(53750);
  await page.goto(pdfHref!);
  await expect(page.getByTestId("dossier-version")).toHaveText("v3 (mêmes données que la v1)", slow);
  await expect(page.getByTestId("dossier-fingerprint")).toHaveText(fingerprint);
  await expect(page.getByTestId("dossier-mark")).toHaveText("Document préparatoire, confidentiel");
  const flat = async (l: import("@playwright/test").Locator) => (await l.innerText()).replace(/\s/g, " ");
  expect(await flat(page.getByTestId("dossier-synthese").locator('tr[data-row="Point bas du plan de base"] td').nth(1))).toBe("-35 100,00 €");
  expect(await flat(page.getByTestId("dossier-annexe-2").locator('tr[data-row="Total du passif exigible"] td').last())).toBe(`${total.toLocaleString("fr-FR", { minimumFractionDigits: 2 }).replace(/\s/g, " ")} €`);
  await page.screenshot({ path: `${CAPTURES}/cap13-l7-dossier.png`, fullPage: true });
  await page.emulateMedia({ media: "print" });
  await page.pdf({ path: `${CAPTURES}/cap13-l7-dossier.pdf`, format: "A4", printBackground: true, preferCSSPageSize: true });
  await page.goto(`/e/${slug}/membres`);
  await expect(page.getByTestId("event-list")).toContainText("Édition du dossier de crise Cap 13");
  // Lot L7b : procédure visée, note rédigée par le modèle (faux serveur Mistral local, E2E_MISTRAL_STUB=1), pièces à joindre.
  await page.goto(`/e/${slug}/studio-restructuring?vue=dashboard&date=2026-10-31`);
  const dossier = page.getByTestId("dashboard-dossier");
  await dossier.locator("#dossier-procedure-select").selectOption("conciliation");
  await page.getByTestId("dossier-procedure").getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByTestId("dossier-pieces").locator('tr[data-piece="creances"]')).toHaveAttribute("data-status", "produite", slow);
  await page.getByTestId("dossier-pieces").locator('select[name="piece-siren"]').selectOption("fournie");
  await page.getByTestId("dossier-pieces-form").getByRole("button", { name: "Enregistrer les pièces" }).click();
  await expect(page.getByTestId("dossier-pieces").locator('tr[data-piece="siren"]')).toHaveAttribute("data-status", "fournie", slow);
  await expect(page.getByTestId("dossier-pieces").locator('select[name="piece-siren"]')).toHaveValue("fournie");
  await expect(dossier.locator("#dossier-procedure-select")).toHaveValue("conciliation");
  if (process.env.E2E_MISTRAL_STUB) {
    await page.getByTestId("dossier-note-synthese-draft").getByRole("button", { name: "Rédiger avec l’IA" }).click();
    const note = page.getByTestId("dossier-note-synthese");
    await expect(note).toContainText("Rédigée par Mistral (mistral-stub)", slow);
    expect((await note.locator(".dossier-note-text").innerText()).replace(/\s/g, " ")).toContain("point bas à -35 100,00 € en semaine 5");
    expect((await note.locator(".dossier-note-text").innerText()).replace(/\s/g, " ")).toContain("échu s’élève à 3 000,00 €");
    await dossier.screenshot({ path: `${CAPTURES}/cap13-l7b-notes.png` });
    await page.goto(pdfHref!);
    await expect(page.getByTestId("dossier-notes")).toContainText("Le passif exigible échu", slow);
    expect((await page.getByTestId("dossier-notes").innerText()).replace(/\s/g, " ")).toContain("3 000,00 €");
    await expect(page.getByTestId("dossier-pieces").locator('tr[data-row="1°"]')).toContainText("Fournie");
    await expect(page.getByTestId("dossier-pieces").locator('tr[data-row="2°"]')).toContainText("Produite par Clair");
    await page.screenshot({ path: `${CAPTURES}/cap13-l7b-dossier.png`, fullPage: true });
    await page.emulateMedia({ media: "print" });
    await page.pdf({ path: `${CAPTURES}/cap13-l7b-dossier.pdf`, format: "A4", printBackground: true, preferCSSPageSize: true });
    await page.emulateMedia({ media: "screen" });
    await page.goto(`/e/${slug}/membres`);
    await expect(page.getByTestId("event-list")).toContainText("Appel au modèle d’IA");
  }
});
