import type { Contributors } from "@/lib/sales/contributors";
import type { RateLine, Runoff } from "@/lib/sales/insights";
import type { SourceResolution } from "@/lib/sources";
import type { RevenueComparison, RevenueReport, SalesRules } from "@/lib/sales/revenue";
import type { SalesAnomaly } from "@/lib/sales/parser";
import type { ActivityFilter, PilotDashboard } from "@/lib/sales/pilot";
import type { FinanceActuals, FinanceFormState, FinanceMapping, FinancePlan, FinanceProjectionMonth } from "./types";

export const FINANCE_VIEWS = [
  { id: "overview", label: "Vue d’ensemble" },
  { id: "revenue", label: "Chiffre d’affaires" },
  { id: "pnl", label: "Compte de résultat" },
  { id: "mapping", label: "Modèle" },
  { id: "plans", label: "Budget et prévision" },
  { id: "variance", label: "Écarts" },
] as const;
export type FinanceViewId = typeof FINANCE_VIEWS[number]["id"];
export type FinanceAction = (previous: FinanceFormState, form: FormData) => Promise<FinanceFormState>;
// Onglet Chiffre d'affaires : chargé seulement quand il est affiché.
export type FinanceRevenue = {
  ledger: { filename: string; appliedAt: string | null; invoiceCount: number; firstDate: string | null; lastDate: string | null; anomalies: SalesAnomaly[]; anomalyCount: number;
    /** Fichiers en vigueur (un par période). */
    files?: { filename: string; invoiceCount: number; firstDate: string | null; lastDate: string | null }[] } | null;
  /** Comparaison avec les mêmes mois de l'année précédente (null : aucune facture en vigueur). */
  comparison?: RevenueComparison | null;
  /** Dernier mois couvert par les factures quand la période choisie va au-delà (la vue s'y arrête) ; null sinon. */
  cutAfter?: string | null;
  report: RevenueReport | null;
  rules: { value: SalesRules; updatedAt: string } | null;
  columns: string[];
  values: Record<string, string[]>;
  /** Taux de commission par ligne comptée dans le volume (null : pas de colonne de volume). */
  rates?: RateLine[] | null;
  /** Portefeuille en remboursement (null : non paramétré). */
  runoff?: Runoff | null;
  /** Tableau de bord de pilotage (six cartes, quatre graphiques) ; null : aucune facture. */
  pilot?: PilotDashboard | null;
  /** Top contributeurs par catégorie, N contre N-1 ; null : aucune facture ou réglages du tableau de bord absents. */
  contributors?: Contributors | null;
  /** Le tableau de bord montre les factures fictives de démonstration (aucun fichier en vigueur dans l'espace). */
  demo?: boolean;
  activity?: ActivityFilter;
  /** Sous-onglet affiché : tableau de bord de pilotage, analyses détaillées ou synthèse condensée (direction). */
  tab?: "pilotage" | "analyses" | "synthese";
  /** Synthèse : partie affichée (vue exécutive par défaut) et affichage de la saisonnalité (empilé par activité ou N / N-1 / budget). */
  synthesisPart?: "executive" | "clients" | "portefeuille";
  seasonMode?: "empile" | "comparatif";
  /** Comparaison des graphiques de la Synthèse : année précédente, budget, ou les deux. */
  compareMode?: "n1" | "budget" | "tous";
  /** Top 10 : tableaux ou Pareto et treemap ; catégorie du Pareto. */
  topView?: "tableaux" | "pareto";
  paretoCat?: "credit" | "dons";
  /** Années présentes dans les factures, année de comparaison retenue, budget des Réglages retenu ou non. */
  salesYears?: number[];
  compareYear?: number;
  rulesBudget?: boolean;
};
export type FinanceViewProps = {
  slug: string;
  workspaceName: string;
  year: number;
  years: number[];
  from: string;
  to: string;
  view: FinanceViewId;
  months: string[];
  actuals: FinanceActuals;
  previous: FinanceActuals;
  selectedPlan: FinancePlan | null;
  projection: FinanceProjectionMonth[] | null;
  selectedBudget: FinancePlan | null;
  budgetMonths: FinanceProjectionMonth[] | null;
  plans: FinancePlan[];
  mappings: FinanceMapping[];
  revision: number;
  source: SourceResolution;
  /** Onglet Chiffre d'affaires : page des réglages (correspondances) au lieu du tableau de bord. */
  revenueSettings?: boolean;
  sourceNotice: string;
  rhOptions: { id: string; name: string; firstMonth: string; lastMonth: string }[];
  canEdit: boolean;
  canAdmin: boolean;
  savePlan: FinanceAction;
  duplicatePlan: FinanceAction;
  saveMappings: FinanceAction;
  saveSalesRules: FinanceAction;
  revenue: FinanceRevenue | null;
};
