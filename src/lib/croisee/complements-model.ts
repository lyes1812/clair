import type { Hypothesis, Projection } from "@/lib/budget/types";
import type { ExportCell, ColumnKind, SheetSpec } from "@/lib/export/xlsx";
import { complementDefinition, exactDecimal, type ComplementEntry } from "./complements";

export type ComplementTable = { id: string; title: string; columns: { label: string; kind: ColumnKind }[]; rows: ExportCell[][]; rowKinds?: (ColumnKind | undefined)[]; source: string; sourceDate?: string; status?: string; definition: string; reason?: string; sensitive?: boolean; population?: number | null };
export const safeSum = (values: number[]): number | null => {
  if (!values.every(Number.isSafeInteger)) return null;
  const v = values.reduce((a, b) => a + BigInt(b), 0n);
  return v > BigInt(Number.MAX_SAFE_INTEGER) || v < BigInt(Number.MIN_SAFE_INTEGER) ? null : Number(v);
};
const nd = (reason: string): ExportCell => ({ nd: reason });
export function projectionRows(proj: Projection, months: string[], service: string | null | undefined): ExportCell[][] {
  return months.map(month => {
    const p = proj.kind === "value" ? proj.months.find(m => m.month === month) : null;
    if (!p || p.kind === "nd") return [month, nd("Mois absent ou non calculable dans le scénario retenu."), nd("Projection non disponible."), nd("Projection non disponible.")];
    if (service === undefined) return [month, p.cost, p.etp4 ?? nd(p.etpNd ?? "ETP non disponible."), p.headcount];
    const people = Object.values(p.people ?? {}).filter(x => x.service === service);
    const costs = p.contributions.filter(x => x.service === service).map(x => x.cost);
    const amount = safeSum(costs);
    const etp = people.every(x => x.etp4 !== null) ? safeSum(people.map(x => x.etp4!)) : null;
    // Sans composition individuelle, même une projection totale valide ne prouve
    // pas un effectif nul sur le service choisi.
    const compositionKnown = p.people !== undefined;
    return [month, compositionKnown && amount !== null ? amount : nd("Composition ou coût du service non disponible."), compositionKnown && etp !== null ? etp : nd("Composition ou ETP du service non disponible."), compositionKnown ? people.length : nd("Composition du service non disponible.")];
  });
}

// Formules déjà définies dans le glossaire de Clair. L'indice est une lecture
// de la grille globale, à effectif et salaire de référence constants. Les taux
// sont composés exactement ; aucun salaire fictif ou taux de repli n'est créé.
export function globalRaiseEffects(hypotheses: Hypothesis[], year: number): { rows: ExportCell[][]; reason?: string } {
  const all = hypotheses.filter((h): h is Extract<Hypothesis, { kind: "augmentation" }> => h.kind === "augmentation" && h.from.startsWith(`${year}-`));
  if (!all.length) return { rows: [], reason: "Aucune grille d’augmentation renseignée pour cette année dans le scénario retenu." };
  if (all.some(h => h.scope.kind !== "global")) return { rows: [], reason: "La grille contient des hausses ciblées : aucun taux global uniforme ni effet à effectif constant n’est supposé." };
  if (new Set(all.map(h => h.from)).size !== all.length) return { rows: [], reason: "Plusieurs hausses globales au même mois : la grille doit être rapprochée dans le scénario." };
  if (!all.every(h => Number.isSafeInteger(h.rateBps) && h.rateBps > -10_000)) return { rows: [], reason: "Taux global invalide." };
  const byMonth = new Map(all.map(h => [h.from, h.rateBps]));
  const denominator = 10_000n ** BigInt(all.length);
  let numerator = denominator;
  let sum = 0n;
  const rows: ExportCell[][] = [];
  for (let m = 1; m <= 12; m++) {
    const month = `${year}-${String(m).padStart(2, "0")}`;
    const rate = byMonth.get(month);
    if (rate !== undefined) numerator = numerator * BigInt(10_000 + rate) / 10_000n;
    sum += numerator;
    rows.push([month, { exact: Number(numerator - denominator) / Number(denominator) }]);
  }
  if (sum <= 0n || !Number.isFinite(Number(sum)) || !Number.isFinite(Number(denominator))) return { rows: [], reason: "Grille hors précision exploitable." };
  rows.push(["Effet masse N", { exact: Number(sum - 12n * denominator) / Number(12n * denominator) }]);
  rows.push(["Effet niveau N", { exact: Number(numerator - denominator) / Number(denominator) }]);
  rows.push(["Effet report N+1", { exact: Number(12n * numerator - sum) / Number(sum) }]);
  return { rows };
}

export function visibleComplementTable(table: ComplementTable, canEdit: boolean, threshold: number | null): ComplementTable {
  if (!table.sensitive || canEdit) return table;
  const reason = threshold === null ? "Seuil de confidentialité non défini." : table.population === null || table.population === undefined ? "Population de ce détail non vérifiable : lecture réservée aux éditeurs." : table.population < threshold ? "Population sous le seuil de confidentialité." : null;
  return reason ? { ...table, rows: [], reason } : table;
}
export function complementSheets(entries: ComplementEntry[], tables: ComplementTable[], canEdit: boolean, threshold: number | null, fullDocumentVisibility: ReadonlyMap<string, string | null>): SheetSpec[] {
  const sheets: SheetSpec[] = [];
  if (entries.length) sheets.push({ name: "Compléments documentés", columns: [
    { header: "Indicateur", key: "metric", kind: "text" }, { header: "Libellé", key: "label", kind: "text" }, { header: "De", key: "from", kind: "text" }, { header: "À", key: "to", kind: "text" }, { header: "Service", key: "service", kind: "text" }, { header: "Valeur déclarée", key: "value", kind: "nombre" }, { header: "Unité", key: "unit", kind: "text" }, { header: "Statut", key: "status", kind: "text" }, { header: "Définition", key: "definition", kind: "text" }, { header: "Source", key: "source", kind: "text" }, { header: "Date source", key: "date", kind: "date" },
  ], rows: entries.map(e => {
    const reason = fullDocumentVisibility.has(e.id) ? fullDocumentVisibility.get(e.id) : "Contrôle de visibilité indisponible pour cette ligne.";
    // Même la présence de la source, du libellé et du commentaire peut identifier
    // une personne : le masquage s'applique à la ligne entière.
    if (reason) return [complementDefinition(e.metric)!.label, nd(reason), e.scope.from, e.scope.to, e.scope.service, nd(reason), e.unit, e.status === "draft" ? "Brouillon" : "Documenté", nd(reason), nd(reason), nd(reason)];
    const value = e.value === null ? nd("Valeur non renseignée.") : e.unit === "texte" ? e.value : e.unit === "eur" ? exactDecimal(e.value, 100) ?? nd("Centimes non représentables.") : e.unit === "nombre" ? exactDecimal(e.value, 1) ?? nd("Entier non représentable.") : { exact: Number(e.value) / (e.unit === "pourcent" ? 100 : 1) };
    return [complementDefinition(e.metric)!.label, e.label, e.scope.from, e.scope.to, e.scope.service, value, e.unit, e.status === "draft" ? "Brouillon" : "Documenté", e.definition, e.source, e.sourceDate];
  }), rowKinds: entries.map(e => e.unit === "texte" ? undefined : e.unit === "eur" ? "eur" : e.unit === "nombre" ? "nombre" : e.unit === "pourcent" ? "pourcent" : "etp"), note: "Données déclarées, distinctes des calculs et des sources automatiques de Clair. Aucune valeur n’est ajoutée à la masse salariale ou au scénario. Les valeurs décimales en années, jours et heures utilisent le format décimal de Clair ; leur unité figure dans la colonne Unité." });
  tables.forEach((raw, index) => {
    const t = visibleComplementTable(raw, canEdit, threshold);
    const rows = t.rows.length ? t.rows : [[nd(t.reason ?? "Aucune donnée identifiée."), ...t.columns.slice(1).map(() => nd(t.reason ?? "Aucune donnée identifiée."))]];
    sheets.push({ name: `Complément auto ${index + 1}`, columns: [...t.columns.map((c, i) => ({ header: c.label, key: `c${i}`, kind: c.kind })), { header: "Source", key: "source", kind: "text" }, { header: "Date de référence", key: "date", kind: "date" }, { header: "Statut", key: "status", kind: "text" }, { header: "Définition et unités", key: "definition", kind: "text" }], rows: rows.map(row => [...row, t.source, t.sourceDate ?? nd("Date de référence détaillée dans la source."), t.reason ? "Partiel / non disponible" : t.status ?? "Calculé à partir de la source", `${t.definition} Unités : ${t.columns.map(c => `${c.label} (${c.kind})`).join(" ; ")}.`]), rowKinds: t.rows.length ? t.rowKinds : undefined, note: `${t.title}. Source : ${t.source}. ${t.definition}${t.reason ? ` ${t.reason}` : ""}` });
  });
  return sheets;
}
