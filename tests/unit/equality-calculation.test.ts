import { describe, expect, it } from "vitest";
import { computeEqualityIndex, emptyCalculationInput, equalityNormalizedScore, parseCalculationInput, type EqualityCalculationInput, type EqualityCsp, type EqualityPayGroup } from "@/lib/reporting/equality-calculation";

// Agrégats intégralement fictifs de rémunérations annuelles déjà reconstituées en
// ETP. Références calculées à la main, sans données PayFit ni identité individuelle.
const group = (women = 10, men = 10, womenTotalCents = 45_000_000, menTotalCents = 50_000_000, category = "ouvriers", ageBand: EqualityPayGroup["ageBand"] = "30-39"): EqualityPayGroup => ({ category, ageBand, women, men, womenTotalCents, menTotalCents });
function small(women = 10, men = 10): EqualityCalculationInput {
  const input = emptyCalculationInput("50-250");
  input.preparedDataConfirmed = true; input.population = { women, men };
  input.pay = { grouping: "csp", cseConsulted: null, groups: [group(women, men, women * 4_500_000, men * 5_000_000)], fallbackCspGroups: [] };
  input.raisesSmall = { periodMonths: 12, womenIncreased: 5, menIncreased: 5 };
  input.maternity = { eligibleReturns: 2, increasedReturns: 2 };
  input.topTen = { women: 5, men: 5, selectionReviewed: true };
  return input;
}
function large(): EqualityCalculationInput {
  const input = small(20, 20); input.regime = "over-250";
  input.pay.groups = [group(20, 20, 100_000_000, 100_000_000)];
  input.movementGroups = [{ category: "ouvriers", women: 20, men: 20, womenIncreased: 5, menIncreased: 5, womenPromoted: 4, menPromoted: 4 }];
  return input;
}
const indicator = (input: EqualityCalculationInput, id: string) => computeEqualityIndex(input).indicators.find(row => row.id === id)!;

describe("Index — saisies et complétude", () => {
  it("ne transforme aucun champ manquant en zéro ni en non-calculabilité réglementaire", () => {
    const empty = emptyCalculationInput("50-250"), result = computeEqualityIndex(empty);
    expect(parseCalculationInput(empty)).not.toBeNull();
    expect(result).toMatchObject({ status: "blocked", score: null, points: null, calculableMaximum: null });
    expect(result.indicators.every(row => row.status === "blocked" && row.points === null)).toBe(true);
  });
  it("exige une confirmation explicite des données préparées", () => {
    const input = small(); input.preparedDataConfirmed = false;
    expect(computeEqualityIndex(input).status).toBe("blocked");
  });
  it("une liste de groupes de rémunération absente avec une population connue positive reste bloquée", () => {
    const input = small(); input.pay.groups = [];
    expect(parseCalculationInput(input)).not.toBeNull();
    expect(indicator(input, "pay")).toMatchObject({ status: "blocked", points: null });
    expect(indicator(input, "pay").reason).toContain("toute la population annuelle");
  });
  it("une liste de CSP absente en 251+ ne prouve ni zéro augmentation ni une couverture nulle", () => {
    const input = large(); input.movementGroups = [];
    expect(parseCalculationInput(input)).not.toBeNull();
    expect(indicator(input, "raises")).toMatchObject({ status: "blocked", points: null });
    expect(indicator(input, "promotions")).toMatchObject({ status: "blocked", points: null });
  });
  it("une population de zéro explicitement renseignée permet les motifs N.C. sans imputer une liste manquante", () => {
    const input = emptyCalculationInput("over-250"); input.preparedDataConfirmed = true; input.population = { women: 0, men: 0 }; input.pay.grouping = "csp";
    expect(parseCalculationInput(input)).not.toBeNull();
    for (const id of ["pay", "raises", "promotions"]) expect(indicator(input, id)).toMatchObject({ status: "not-calculable", points: null });
    expect(computeEqualityIndex(input).score).toBeNull();
  });
  it("un sexe inconnu bloque avant les minima de sexe, puis le minimum documenté établit N.C.", () => {
    const input = emptyCalculationInput("50-250"); input.preparedDataConfirmed = true; input.population = { women: 4, men: null };
    input.raisesSmall = { periodMonths: 12, womenIncreased: 0, menIncreased: 0 };
    expect(parseCalculationInput(input)).not.toBeNull();
    expect(indicator(input, "raises")).toMatchObject({ status: "blocked", points: null });
    input.population.men = 10;
    expect(indicator(input, "raises")).toMatchObject({ status: "not-calculable", points: null });
    const over = large(); over.population.women = null;
    expect(indicator(over, "raises")).toMatchObject({ status: "blocked", points: null });
  });
  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN])("refuse un compte invalide %s", value => {
    const input = small(); input.population.women = value;
    expect(parseCalculationInput(input)).toBeNull();
  });
  it("refuse catégories inconnues, doublons, bénéficiaires supérieurs à la population et champs personnels", () => {
    const csp = small(); csp.pay.groups[0].category = "catégorie inconnue"; expect(parseCalculationInput(csp)).toBeNull();
    const dup = small(); dup.pay.groups.push(structuredClone(dup.pay.groups[0])); expect(parseCalculationInput(dup)).toBeNull();
    const raises = small(); raises.raisesSmall.womenIncreased = 11; expect(parseCalculationInput(raises)).toBeNull();
    const promoted = large(); promoted.movementGroups[0].womenPromoted = 21; expect(parseCalculationInput(promoted)).toBeNull();
    const extra = { ...small(), employeeName: "FICTIF NE PAS PERSISTER" }; expect(parseCalculationInput(extra)).toBeNull();
  });
  it("refuse un montant positif pour un groupe explicitement vide", () => {
    const input = small(); input.pay.groups[0].women = 0;
    expect(parseCalculationInput(input)).toBeNull();
  });
  it("n'additionne pas des effectifs dépassant la précision entière", () => {
    const input = small(); input.population = { women: Number.MAX_SAFE_INTEGER, men: 1 };
    expect(parseCalculationInput(input)).toBeNull();
  });
  it("reste JSON sérialisable, y compris les fractions exactes de contrôle", () => {
    const input = small(15, 20); input.raisesSmall = { periodMonths: 24, womenIncreased: 5, menIncreased: 6 };
    expect(() => JSON.stringify(computeEqualityIndex(input))).not.toThrow();
  });
});

describe("Index — écart de rémunération", () => {
  it("applique 10 % bruts moins 5 points de pertinence : 5,0 % et 35/40", () => {
    const result = computeEqualityIndex(small());
    expect(result).toMatchObject({ status: "value", score: 95, points: 95, calculableMaximum: 100 });
    expect(result.indicators[0]).toMatchObject({ status: "value", value: "5.0", points: 35, unit: "%" });
  });
  it("accepte trois femmes et trois hommes exactement", () => {
    const input = small(3, 3); input.raisesSmall = { periodMonths: 12, womenIncreased: 1, menIncreased: 1 }; input.topTen = { women: 3, men: 3, selectionReviewed: true };
    expect(indicator(input, "pay")).toMatchObject({ status: "value", value: "5.0", points: 35 });
  });
  it("un groupe sous trois par sexe ne devient pas un salaire moyen imputé", () => {
    const input = small(); input.pay.groups = [group(2, 10), group(8, 0, 0, 0, "employes")];
    expect(indicator(input, "pay")).toMatchObject({ status: "not-calculable", points: null });
  });
  it("accepte une couverture de 40 % exactement et exclut les groupes plus petits", () => {
    const input = small(7, 8); input.pay.groups = [group(3, 3, 15_000_000, 15_000_000), { ...group(4, 0, 0, 0, "employes"), womenTotalCents: null }, { ...group(0, 5, 0, 0, "cadres"), menTotalCents: null }];
    expect(indicator(input, "pay")).toMatchObject({ status: "value", points: 40 });
    expect(indicator(input, "pay").groups.filter(g => g.included)).toHaveLength(1);
  });
  it("une couverture connue inférieure à 40 % suffit à établir la non-calculabilité sans inventer de montants", () => {
    const input = small(8, 8); input.pay.groups = [{ ...group(3, 3), womenTotalCents: null, menTotalCents: null }, group(5, 0, 0, 0, "employes"), group(0, 5, 0, 0, "cadres")];
    expect(indicator(input, "pay")).toMatchObject({ status: "not-calculable", points: null });
  });
  it("une population non couverte par les agrégats reste bloquée et non N.C.", () => {
    const input = small(); input.pay.groups = [group(5, 5)];
    expect(indicator(input, "pay")).toMatchObject({ status: "blocked", points: null });
  });
  it("borne le seuil de pertinence à zéro dans les deux sens", () => {
    const input = small(); input.pay.groups = [group(10, 10, 51_000_000, 50_000_000)];
    expect(indicator(input, "pay")).toMatchObject({ value: "0.0", points: 40 });
    expect(indicator(input, "pay").groups[0]).toMatchObject({ rawGap: "-2.0", adjustedGap: "0.0" });
  });
  it("arrondit exactement les frontières 5,049999 / 5,050000 après pertinence", () => {
    const lower = small(); lower.pay.groups = [group(10, 10, 89_950_001, 100_000_000)];
    const tie = small(); tie.pay.groups = [group(10, 10, 89_950_000, 100_000_000)];
    expect(indicator(lower, "pay")).toMatchObject({ value: "5.0", points: 35 });
    expect(indicator(tie, "pay")).toMatchObject({ value: "5.1", points: 34 });
  });
  it("pondère les écarts exacts avant tout arrondi de groupe", () => {
    const input = small(); input.pay.groups = [group(3, 3, 2_701_800, 3_000_000), group(7, 7, 6_290_200, 7_000_000, "ouvriers", "40-49")];
    // 30 % × 4,94 + 70 % × 5,14 = 5,08 => 5,1 (et non 5,0).
    expect(indicator(input, "pay")).toMatchObject({ value: "5.1", points: 34 });
  });
  it("garde le signe pour compenser des écarts de groupe opposés", () => {
    const input = small(6, 6); input.pay.groups = [group(3, 3, 2_550_000, 3_000_000), group(3, 3, 3_450_000, 3_000_000, "employes")];
    expect(indicator(input, "pay")).toMatchObject({ value: "0.0", points: 40 });
  });
  it("applique le seuil de 2 % au coefficient choisi après consultation", () => {
    const input = small(); input.pay.grouping = "coefficient"; input.pay.cseConsulted = true; input.pay.groups[0].category = "Niveau A";
    expect(indicator(input, "pay")).toMatchObject({ value: "8.0", points: 31 });
    input.pay.cseConsulted = false; expect(indicator(input, "pay").status).toBe("blocked");
  });
  it("effectue le repli CSP obligatoire si les coefficients n'atteignent pas 40 %", () => {
    const input = small(); input.pay.grouping = "coefficient"; input.pay.cseConsulted = true;
    input.pay.groups = [group(10, 0, 45_000_000, 0, "Niveau A"), group(0, 10, 0, 50_000_000, "Niveau B")];
    expect(indicator(input, "pay").status).toBe("blocked");
    input.pay.fallbackCspGroups = [group()];
    expect(indicator(input, "pay")).toMatchObject({ status: "value", value: "5.0", points: 35 });
    expect(indicator(input, "pay").metrics.find(m => m.key === "fallback-csp")).toBeDefined();
  });
  it("un dénominateur salarial nul ne devient jamais un écart zéro", () => {
    const input = small(); input.pay.groups = [group(10, 10, 45_000_000, 0)];
    expect(indicator(input, "pay")).toMatchObject({ status: "blocked", points: null });
  });
  it("refuse une rémunération annuelle manquante dans un groupe retenu", () => {
    const input = small(); input.pay.groups[0].womenTotalCents = null;
    expect(indicator(input, "pay").status).toBe("blocked");
  });
});

describe("Index — augmentations 50 à 250", () => {
  it("retient le meilleur des deux barèmes, pourcentage et nombre équivalent", () => {
    const input = small(15, 20); input.pay.groups[0] = group(15, 20, 75_000_000, 100_000_000);
    input.raisesSmall = { periodMonths: 24, womenIncreased: 5, menIncreased: 6 };
    expect(indicator(input, "raises")).toMatchObject({ value: "3.3", points: 35, catchUpApplied: false });
    expect(indicator(input, "raises").metrics.find(m => m.key === "equivalent-count")?.value).toBe("0.5");
  });
  it("le seuil de cinq par sexe est distinct de l'effectif d'assujettissement", () => {
    const input = small(4, 10); input.raisesSmall.womenIncreased = 2; input.topTen.women = 4; input.topTen.men = 6;
    expect(indicator(input, "raises").status).toBe("not-calculable");
  });
  it.each([12, 24, 36] as const)("garde les dénominateurs annuels sur une fenêtre de %s mois", periodMonths => {
    const input = small(); input.raisesSmall = { periodMonths, womenIncreased: 2, menIncreased: 2 };
    expect(indicator(input, "raises")).toMatchObject({ status: "value", points: 35 });
    expect(indicator(input, "raises").metrics.find(m => m.key === "period")?.value).toBe(periodMonths);
  });
  it("aucun bénéficiaire connu produit N.C. ; un bénéficiaire manquant produit bloqué", () => {
    const input = small(); input.raisesSmall.womenIncreased = 0; input.raisesSmall.menIncreased = 0;
    expect(indicator(input, "raises").status).toBe("not-calculable");
    input.raisesSmall.menIncreased = null; expect(indicator(input, "raises").status).toBe("blocked");
  });
  it("accorde le rattrapage uniquement si les augmentations favorisent le sexe moins rémunéré", () => {
    const input = small(100, 100); input.raisesSmall = { periodMonths: 12, womenIncreased: 30, menIncreased: 0 };
    expect(indicator(input, "raises")).toMatchObject({ points: 35, catchUpApplied: true });
    input.raisesSmall.womenIncreased = 0; input.raisesSmall.menIncreased = 30;
    expect(indicator(input, "raises")).toMatchObject({ points: 0, catchUpApplied: false });
  });
  it("ne valide pas un barème réduit si le rattrapage dépend encore d'une donnée manquante", () => {
    const input = small(100, 100); input.pay.groups[0].womenTotalCents = null; input.raisesSmall = { periodMonths: 12, womenIncreased: 30, menIncreased: 0 };
    expect(indicator(input, "raises")).toMatchObject({ status: "blocked", points: null });
    input.raisesSmall.womenIncreased = 10; input.raisesSmall.menIncreased = 10;
    expect(indicator(input, "raises")).toMatchObject({ status: "value", points: 35 });
  });
});

describe("Index — augmentations hors promotions et promotions 251+", () => {
  it("calcule les cinq indicateurs distincts d'un cas égalitaire", () => {
    expect(computeEqualityIndex(large())).toMatchObject({ status: "value", score: 100, points: 100, calculableMaximum: 100 });
    expect(computeEqualityIndex(large()).indicators.map(i => [i.id, i.points])).toEqual([["pay", 40], ["raises", 20], ["promotions", 15], ["maternity", 15], ["top-ten", 10]]);
  });
  it("retient une CSP à dix par sexe exactement et une couverture de 40 %", () => {
    const input = large(); input.population = { women: 25, men: 25 }; input.pay.groups = [group(25, 25, 125_000_000, 125_000_000)];
    input.movementGroups = [{ category: "ouvriers", women: 10, men: 10, womenIncreased: 1, menIncreased: 1, womenPromoted: 1, menPromoted: 1 }, { category: "employes", women: 15, men: 0, womenIncreased: 0, menIncreased: 0, womenPromoted: 0, menPromoted: 0 }, { category: "cadres", women: 0, men: 15, womenIncreased: 0, menIncreased: 0, womenPromoted: 0, menPromoted: 0 }];
    expect(indicator(input, "raises")).toMatchObject({ status: "value", points: 20 });
    expect(indicator(input, "promotions")).toMatchObject({ status: "value", points: 15 });
    input.population = { women: 26, men: 26 }; input.movementGroups[1].women = 16; input.movementGroups[2].men = 16;
    expect(indicator(input, "raises").status).toBe("not-calculable");
  });
  it("un événement dans une CSP écartée interdit le faux N.C. 'aucun événement'", () => {
    const input = large(); input.population = { women: 25, men: 25 }; input.pay.groups = [group(25, 25, 125_000_000, 125_000_000)];
    input.movementGroups = [{ category: "ouvriers", women: 20, men: 20, womenIncreased: 0, menIncreased: 0, womenPromoted: 0, menPromoted: 0 }, { category: "employes", women: 5, men: 5, womenIncreased: 1, menIncreased: 0, womenPromoted: 0, menPromoted: 1 }];
    expect(indicator(input, "raises")).toMatchObject({ status: "value", value: "0.0", points: 20 });
    expect(indicator(input, "promotions")).toMatchObject({ status: "value", value: "0.0", points: 15 });
  });
  it("zéro événement documenté partout établit N.C. ; un inconnu ne vaut pas zéro", () => {
    const input = large(); input.movementGroups[0].womenIncreased = 0; input.movementGroups[0].menIncreased = 0;
    expect(indicator(input, "raises").status).toBe("not-calculable");
    input.movementGroups[0].menIncreased = null;
    expect(indicator(input, "raises").status).toBe("blocked");
  });
  it("arrondit 2,05 points de pourcentage avant le barème", () => {
    const input = large(); input.population = { women: 2000, men: 2000 }; input.pay.groups = [group(2000, 2000, 1000000000, 1000000000)];
    input.movementGroups = [{ category: "ouvriers", women: 2000, men: 2000, womenIncreased: 0, menIncreased: 41, womenPromoted: 0, menPromoted: 41 }];
    expect(indicator(input, "raises")).toMatchObject({ value: "2.1", points: 10 });
    expect(indicator(input, "promotions")).toMatchObject({ value: "2.1", points: 10 });
  });
  it("neutralise les deux écarts uniquement en faveur du sexe le moins payé", () => {
    const input = large(); input.pay.groups[0].womenTotalCents = 90_000_000;
    input.movementGroups[0].womenIncreased = 10; input.movementGroups[0].menIncreased = 0;
    input.movementGroups[0].womenPromoted = 10; input.movementGroups[0].menPromoted = 0;
    expect(indicator(input, "raises")).toMatchObject({ points: 20, catchUpApplied: true });
    expect(indicator(input, "promotions")).toMatchObject({ points: 15, catchUpApplied: true });
  });
});

describe("Index — maternité, top 10 et normalisation", () => {
  it("9999 retours augmentés sur 10000 donnent zéro point, même proche de 100 %", () => {
    const input = small(); input.maternity = { eligibleReturns: 10000, increasedReturns: 9999 };
    expect(indicator(input, "maternity")).toMatchObject({ status: "value", value: "9999/10000", points: 0 });
  });
  it("les retours maternité ne sont pas plafonnés aux femmes éligibles des autres indicateurs", () => {
    const input = small(); input.maternity = { eligibleReturns: 11, increasedReturns: 11 };
    expect(parseCalculationInput(input)).not.toBeNull(); expect(indicator(input, "maternity").points).toBe(15);
  });
  it("zéro retour éligible produit N.C. et normalise 85 points calculables sur 100", () => {
    const input = small(); input.pay.groups[0].womenTotalCents = 50_000_000; input.maternity = { eligibleReturns: 0, increasedReturns: null };
    expect(computeEqualityIndex(input)).toMatchObject({ status: "value", points: 85, calculableMaximum: 85, score: 100 });
  });
  it.each([[0, 10, 0], [1, 9, 0], [2, 8, 5], [3, 7, 5], [4, 6, 10], [5, 5, 10], [6, 4, 10], [10, 0, 0]])("barème top 10 F=%s H=%s => %s", (women, men, points) => {
    const input = small(); input.topTen = { women, men, selectionReviewed: true };
    expect(indicator(input, "top-ten")).toMatchObject({ status: "value", points });
  });
  it("ne choisit pas lui-même un ex aequo ni un top incomplet", () => {
    const input = small(); input.topTen.selectionReviewed = false; expect(indicator(input, "top-ten").status).toBe("blocked");
    input.topTen = { women: 4, men: 5, selectionReviewed: true }; expect(indicator(input, "top-ten").status).toBe("blocked");
  });
  it("un maximum calculable inférieur à 75 reste sans note globale", () => {
    const input = small(); input.raisesSmall = { periodMonths: 12, womenIncreased: 0, menIncreased: 0 };
    expect(computeEqualityIndex(input)).toMatchObject({ status: "not-calculable", calculableMaximum: 65, score: null });
    expect(equalityNormalizedScore(60, 74)).toBeNull(); expect(equalityNormalizedScore(60, 75)).toBe(80);
  });
  it("arrondit la note globale à l'entier le plus proche, demi supérieur", () => {
    expect(equalityNormalizedScore(62, 80)).toBe(78); // 77,5 => 78
    expect(equalityNormalizedScore(61, 80)).toBe(76); // 76,25 => 76
    expect(equalityNormalizedScore(0, 100)).toBe(0);
  });
});
