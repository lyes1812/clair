// Libellés français des collections lues, partagés par les écrans Données.
export const COLLECTION_LABELS: Record<string, string> = {
  company: "Société",
  accounts: "Plan comptable",
  collaborators: "Collaborateurs",
  contracts: "Contrats",
  worked_time: "Temps par contrat et par mois",
  absences: "Absences",
  payroll_status: "Statut de paie par mois",
  ledger_lines: "Lignes du journal comptable",
  declarations: "Déclarations",
  people: "Individus déclarés",
  remunerations: "Rémunérations",
  activities: "Activités (temps)",
  bank_accounts: "Comptes bancaires",
  bank_statements: "Relevés",
  bank_movements: "Mouvements bancaires",
  aged_invoices: "Factures de la balance âgée",
  sales_invoices: "Factures clients",
  bs_lines: "Écritures des comptes de bilan (exercice en cours)",
  trial_balance: "Balance générale des comptes de bilan",
  trial_balance_previous: "Balance de l’exercice précédent",
  journals: "Journaux",
  ledger_scope: "Exercice lu (comptes de bilan)",
};

export const PROVIDER_LABELS = { payfit: "PayFit", pennylane: "Pennylane", dsn: "Fichiers DSN", fec: "Fichiers FEC", bank: "Relevés bancaires", aged: "Balance âgée fournisseurs", sales: "Factures clients" } as const;

export const dateTimeFmt = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" });
