import type { GlossaryEntry } from "./types";

// Définitions de l'onglet Studio Finance › Chiffre d'affaires (factures clients déposées dans Données).
export const VENTES_TERMS = {
  caFacture: "ca-facture",
  ligneActivite: "ca-ligne-activite",
  volume: "ca-volume-affaires",
  export: "ca-france-export",
  rapprochement: "ca-rapprochement-comptable",
  tauxCommission: "ca-taux-commission",
  extinction: "ca-extinction-portefeuille",
  comparaison: "ca-comparaison-n-1",
  caParClient: "ca-moyen-par-client",
  miseEnService: "ca-mise-en-service",
  ecartBudget: "ca-ecart-budget",
  debloque: "ca-financement-debloque",
  tauxEffectif: "ca-taux-commission-effectif",
  commissionsPotentielles: "ca-commissions-potentielles",
  previsionIdentifiee: "ca-prevision-dossiers-identifies",
  categorieRevenu: "ca-categorie-revenu",
} as const;

const FAMILY = "Chiffre d'affaires" as const;

export const GLOSSARY_VENTES: GlossaryEntry[] = [
  {
    id: VENTES_TERMS.caFacture,
    term: "Chiffre d'affaires facturé",
    family: FAMILY,
    formula: "CA facturé d'un mois = somme des montants HT des factures datées de ce mois (avoirs négatifs compris)",
    definition: [
      "Montant hors taxes des factures clients du fichier en vigueur, rattaché au mois de la date de facture. Ce n'est pas le chiffre d'affaires comptable : il ne tient compte ni des factures à établir, ni des produits constatés d'avance, ni des écritures de clôture.",
      "TVA et TTC sont les montants du fichier ; s'ils manquent, ils restent n.d.",
    ].join("\n\n"),
    see: [VENTES_TERMS.rapprochement],
  },
  {
    id: VENTES_TERMS.ligneActivite,
    term: "Ligne d'activité (correspondance des factures)",
    family: FAMILY,
    definition: [
      "Correspondance saisie par un administrateur : une ligne d'activité porte un libellé et une à trois conditions « colonne du fichier = valeur ». Les lignes sont lues dans l'ordre ; la première dont toutes les conditions sont vraies classe la facture.",
      "Aucune correspondance par défaut : sans correspondance enregistrée, la ventilation est n.d. Une facture qu'aucune ligne ne classe apparaît à part, « Sans ligne d'activité », et n'est jamais rangée ailleurs.",
    ].join("\n\n"),
  },
  {
    id: VENTES_TERMS.volume,
    term: "Volume d'affaires",
    family: FAMILY,
    formula: "Volume d'un mois = somme de la colonne choisie sur les factures des lignes d'activité comptées dans le volume",
    definition: [
      "Montant porté par une colonne du fichier choisie par un administrateur (par exemple les fonds collectés), additionné sur les seules lignes d'activité cochées « dans le volume ». Les autres lignes sont affichées à part, hors volume, pour ne pas compter deux fois le même flux (une collecte puis ses remboursements).",
      "Une cellule vide ou illisible sur une ligne comptée rend le mois n.d., avec le nombre de factures concernées.",
    ].join("\n\n"),
  },
  {
    id: VENTES_TERMS.export,
    term: "France et export",
    family: FAMILY,
    definition: "Répartition du chiffre d'affaires facturé selon une colonne du fichier choisie par un administrateur (le pays de la facture). Les valeurs listées comme « France » (par exemple FR et les départements d'outre-mer) forment la France ; toute autre valeur renseignée est l'export ; une cellule vide est « Pays non renseigné ».",
  },
  {
    id: VENTES_TERMS.rapprochement,
    term: "Rapprochement avec la comptabilité",
    family: FAMILY,
    formula: "Écart = CA facturé − ligne Chiffre d'affaires du compte de résultat (comptes affectés au chiffre d'affaires dans le Modèle)",
    definition: "Comparaison mois par mois du chiffre d'affaires facturé et du chiffre d'affaires comptable de la source retenue (Pennylane ou FEC). Rien n'est fusionné : un écart signale une facture à établir, un décalage de date, un avoir ou une écriture de clôture, à expliquer dans la source.",
  },
  {
    id: VENTES_TERMS.miseEnService,
    term: "Dossier mis en service",
    family: FAMILY,
    formula: "Dossiers mis en service du mois = factures du mois classées dans une ligne d'activité comptée dans le volume d'affaires",
    definition: "Un dossier mis en ligne donne lieu à une facture de collecte (par exemple frais de services d'un prêt ou commission d'un don) : chaque facture d'une ligne marquée « dans le volume » compte pour un dossier. Les lignes retenues sont celles des correspondances de l'espace. La comparaison prend les mêmes mois de l'année précédente ; un mois qu'aucun fichier ne couvre est n.d.",
    see: [VENTES_TERMS.volume],
  },
  {
    id: VENTES_TERMS.caParClient,
    term: "CA moyen par client",
    family: FAMILY,
    formula: "CA moyen par client = CA HT facturé de la période ÷ nombre de clients distincts facturés sur la période",
    definition: "Montant HT moyen facturé à chaque client sur la période (l'équivalent d'un ARPU). Un client est reconnu par son nom dans le fichier de factures. La courbe mensuelle divise le CA de chaque mois par les clients facturés ce mois-là. n.d. sans client ou si le CA est n.d.",
    see: [VENTES_TERMS.caFacture],
  },
  {
    id: VENTES_TERMS.comparaison,
    term: "Comparaison avec l'année précédente (N / N-1)",
    family: FAMILY,
    formula: "Écart = CA HT N − CA HT N-1 sur les mêmes mois ; écart % = écart ÷ CA HT N-1",
    definition: [
      "Les mois affichés de l'année N et les mêmes mois de l'année N-1, lus dans les fichiers de factures en vigueur avec les mêmes correspondances (lignes d'activité, volume). Par défaut, la période va de janvier au dernier mois facturé de N : c'est un cumul à date, comparable d'une année à l'autre. L'année N-1 complète est donnée pour mémoire.",
      "Un mois qu'aucun fichier en vigueur ne couvre est n.d., jamais zéro ; tout cumul qui le contient est n.d. L'écart % est n.d. si N-1 est nul, négatif ou n.d.",
    ].join("\n\n"),
    see: [VENTES_TERMS.caFacture, VENTES_TERMS.ligneActivite],
  },
  {
    id: VENTES_TERMS.tauxCommission,
    term: "Taux de commission",
    family: FAMILY,
    formula: "Taux = CA HT facturé ÷ volume d'affaires, sur les factures d'une ligne comptée dans le volume",
    definition: [
      "Part du montant collecté que la plateforme facture en frais. Le taux d'un mois et le taux de la période sont pondérés : somme des frais ÷ somme des volumes. La médiane et les quartiles décrivent la répartition des taux facture par facture.",
      "Une facture dont le volume est vide, illisible, nul ou négatif est exclue du taux et comptée sous le graphique.",
    ].join("\n\n"),
    see: [VENTES_TERMS.volume],
  },
  {
    id: VENTES_TERMS.extinction,
    term: "Encours et extinction du portefeuille",
    family: FAMILY,
    formula: "Frais attendus d'un projet = dernier frais facturé × échéances restantes, au rythme observé entre ses échéances",
    definition: [
      "Encours du mois : somme du capital restant dû porté par les factures d'échéance du mois.",
      "Extinction : frais que le portefeuille actuel facturera si aucun nouveau projet n'entre. Pour chaque projet, l'échéance « rang / total » de sa dernière facture donne les échéances restantes ; le rythme (mensuel, trimestriel…) est l'écart observé entre ses deux dernières échéances. Le montant retenu est le dernier frais facturé, sans indexation.",
      "Ne sont pas projetés, et sont comptés à part : les projets terminés, ceux dont une échéance attendue n'a pas été facturée (retard, arrêt ou remboursement anticipé), ceux dont le rythme ne peut pas être lu (une seule échéance dans le fichier) et ceux dont l'échéance est illisible.",
    ].join("\n\n"),
  },
  {
    id: VENTES_TERMS.ecartBudget,
    term: "Écart au budget de CA",
    family: FAMILY,
    formula: "Écart = CA facturé HT − budget de CA, sur les mêmes mois ; écart % = CA ÷ budget − 1",
    definition: "Budget : de préférence le budget de CA par catégorie saisi dans les Réglages du chiffre d'affaires (douze mois par catégorie budgétée) ; sous un filtre d'activité, seules les catégories de cette activité sont retenues (Crédit = frais de services + frais de gestion). À défaut, la ligne Chiffre d'affaires du budget choisi dans les filtres, sur toutes les activités seulement. Sans budget, l'écart est n.d. : aucun budget n'est supposé.",
    see: [VENTES_TERMS.caFacture],
  },
  {
    id: VENTES_TERMS.debloque,
    term: "Financement débloqué",
    family: FAMILY,
    formula: "Débloqué = somme des volumes des factures de collecte ; net versé au porteur = volume − frais TTC de la même facture",
    definition: [
      "Calculé seulement si les réglages indiquent que les factures des lignes comptées dans le volume (frais de services, dons) sont émises au déblocage des fonds : la date de facture est alors la date de déblocage. Sinon, n.d.",
      "Un transfert de fonds n'est pas du chiffre d'affaires : seul le montant HT des frais l'est. La répartition entre FCT1, FCT2 et les autres investisseurs demande l'export des financeurs ; tant qu'il manque, elle est n.d.",
    ].join("\n\n"),
    see: [VENTES_TERMS.volume, VENTES_TERMS.tauxEffectif],
  },
  {
    id: VENTES_TERMS.tauxEffectif,
    term: "Taux de commission effectif",
    family: FAMILY,
    formula: "Taux effectif d'une activité = somme des frais HT ÷ somme des volumes des mêmes factures",
    definition: "Pondéré par les volumes, ce n'est pas une moyenne des taux par projet. Une facture dont le volume est vide, illisible, nul ou négatif est exclue du numérateur comme du dénominateur, et comptée. Volume nul sur la période : « Non calculable ». L'activité (dons, crédit) de chaque ligne se règle dans les réglages du chiffre d'affaires.",
    see: [VENTES_TERMS.tauxCommission],
  },
  {
    id: VENTES_TERMS.commissionsPotentielles,
    term: "Commissions potentielles en attente de conditions",
    family: FAMILY,
    formula: "Somme, sur les dossiers dont les conditions suspensives restent à lever, des commissions prévues par leurs conditions tarifaires, hors revenus déjà facturés",
    definition: "Un potentiel, pas un revenu acquis. Demande l'export des dossiers (statut des conditions, conditions tarifaires) : tant qu'il n'est pas chargé, la carte est n.d.",
  },
  {
    id: VENTES_TERMS.previsionIdentifiee,
    term: "Prévision sur dossiers identifiés",
    family: FAMILY,
    formula: "Prévision d'un mois = frais de gestion attendus des projets en remboursement (dernier frais facturé × échéances restantes, au rythme observé)",
    definition: [
      "Aucun projet futur, aucune date et aucune probabilité ne sont inventés. Aujourd'hui, seuls les frais de gestion déjà échéancés sont projetés ; les collectes en attente de déblocage le seront avec l'export des dossiers.",
      "Potentiel non daté : frais restant à facturer des projets dont le rythme d'échéance n'est pas lisible (une seule échéance dans les fichiers).",
    ].join("\n\n"),
    see: [VENTES_TERMS.extinction],
  },
  {
    id: VENTES_TERMS.categorieRevenu,
    term: "Catégorie de revenu",
    family: FAMILY,
    formula: "CA d'une catégorie = CA HT des lignes d'activité rattachées à cette catégorie ; la somme des catégories est égale au CA total",
    definition: "Dons, Crédit, Gestion, Partenariats, Divers, Transactions : chaque ligne d'activité est rattachée à une catégorie dans les réglages. Une ligne non rattachée, ou une facture qu'aucune ligne ne classe, reste « Non ventilé » : rien n'est réparti par défaut. La catégorie (nature du revenu) est distincte de l'activité (dons, crédit) qui sert de filtre.",
    see: [VENTES_TERMS.ligneActivite],
  },
];
