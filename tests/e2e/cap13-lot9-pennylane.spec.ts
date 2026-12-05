import { expect, test } from "@playwright/test";
import { CAPTURES, createWorkspaceAsAdmin, signUp } from "./helpers";

// Cap 13, lot L9 : sans FEC, la lecture Pennylane fictive (profil A, exercice d'octobre 2025 à septembre 2026) alimente
// la trésorerie et les dettes, avec ses contrôles P01 et P02. Aucune donnée réelle.
const run = Date.now().toString(36);

test("Cap 13 lot 9 : trésorerie et dettes lues dans Pennylane quand aucun FEC n’est appliqué", async ({ page }) => {
  test.setTimeout(240_000);
  await signUp(page, { name: "Admin Cap 13 PL", email: `cap13-pl-${run}@test.invalid` });
  const { slug } = await createWorkspaceAsAdmin(page, `Cap 13 Pennylane fictif ${run}`);
  const crisis = `/e/${slug}/studio-restructuring?vue=crisis`;

  await page.goto(crisis);
  await expect(page.getByTestId("crisis-unavailable")).toContainText("aucune lecture Pennylane");

  await page.goto(`/e/${slug}/donnees/pennylane`);
  await page.getByLabel("Clé API Pennylane").fill("fixture-pl-A-1");
  await page.getByRole("button", { name: "Vérifier et enregistrer" }).click();
  await expect(page.getByRole("status")).toContainText("Connexion vérifiée");
  await page.getByLabel("Du mois").fill("2026-01");
  await page.getByLabel("Au mois").fill("2026-09");
  await page.getByRole("button", { name: "Synchroniser" }).click();
  await expect(page.getByTestId("sync-status")).toHaveText("Aperçu à valider", { timeout: 90_000 });
  await expect(page.locator("body")).toContainText("Écritures des comptes de bilan (exercice en cours)");
  await page.getByRole("button", { name: "Appliquer cette lecture" }).click();
  await expect(page.getByTestId("sync-status")).toHaveText("Appliquée (active)");

  await page.goto(crisis);
  await expect(page.locator(".source-badge")).toContainText("Pennylane (API), lecture appliquée le");
  await expect(page.getByTestId("crisis-tiles")).toBeVisible();
  await expect(page.getByTestId("crisis-nature-social").locator("td.num").first().locator("[data-money-cents]")).not.toHaveAttribute("data-money-cents", "0");
  await page.screenshot({ path: `${CAPTURES}/cap13-l9-tresorerie-dettes-pennylane.png`, fullPage: true });

  await page.goto(`/e/${slug}/studio-restructuring?vue=dashboard`);
  await page.screenshot({ path: `${CAPTURES}/cap13-l9-tableau-de-bord-pennylane.png`, fullPage: true });
});
