import { expect, test } from "@playwright/test";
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
});
