import { isIsoDate } from "@/lib/dates";
import { endReasonLabel } from "@/lib/dsn/labels";
import { settingValue } from "@/lib/croisee/settings-format";
import type { ComplementTable } from "@/lib/croisee/complements-model";
import { headcountAt, movements, type EventRow } from "@/lib/rh/headcount";
import { loadPayfitInsights, type PayfitInsightContract, type PayfitInsightSnapshot } from "@/lib/rh/payfit-insights";
import type { ContractDraft, PersonDraft } from "@/lib/rh/referential/types";
import type { CroiseeContext } from "./context";

// Libellés de S21.G00.40.002, DSN 2026.1 p.182. Ce champ n'est ni le
// statut catégoriel retraite complémentaire (40.003), ni la PCS-ESE (40.004).
export const PAYFIT_CONVENTIONAL_STATUS_LABELS: Readonly<Record<string, string>> = {
  "01": "Agriculteur salarié de son exploitation",
  "02": "Artisan ou commerçant salarié de son entreprise",
  "03": "Cadre dirigeant",
  "04": "Autres cadres au sens de la convention collective ou du statut",
  "05": "Profession intermédiaire : technicien, contremaître, agent de maîtrise, clergé",
  "06": "Employé administratif d’entreprise, de commerce ou agent de service",
  "07": "Ouvrier qualifié ou non qualifié, y compris ouvrier agricole",
  "08": "Agent de la fonction publique d’État",
  "09": "Agent de la fonction publique hospitalière",
  "10": "Agent de la fonction publique territoriale",
};
const DSN_REFERENCE = "https://www.net-entreprises.fr/media/documentation/dsn-cahier-technique-2026.1.pdf#page=182";
const col = (label: string, kind: "text" | "nombre" = "text") => ({ label, kind });
const unavailable = (id: string, title: string, reason: string, source: string): ComplementTable => ({ id, title, columns: [col("Observation")], rows: [], reason, source, definition: "Aucune donnée de substitution ni valeur nulle supposée." });
const NOT_READ = "Ces champs complémentaires n’étaient pas lus dans cette photographie PayFit. Dans Données › PayFit, utilise « Compléter les données RH » pour les récupérer sans remplacer la paie.";

type Input = {
  snapshot: PayfitInsightSnapshot;
  persons: PersonDraft[];
  currentContracts: ContractDraft[];
  exits: EventRow[];
  allExits: EventRow[];
  referenceDate: string;
  periodLabel: string;
  exitsReason: string | null;
  canEdit: boolean;
  threshold: number | null;
};
type Group = { count: number; persons: Set<string>; unknownPerson: boolean };
const add = (groups: Map<string, Group>, key: string, contract: ContractDraft) => {
  const group = groups.get(key) ?? { count: 0, persons: new Set<string>(), unknownPerson: false };
  group.count++;
  if (contract.personKey) group.persons.add(contract.personKey); else group.unknownPerson = true;
  groups.set(key, group);
};
const size = (group: Group) => group.unknownPerson ? null : group.persons.size;
function protect(table: ComplementTable, groupSizes: (number | null)[], canEdit: boolean, threshold: number | null): ComplementTable {
  if (canEdit) return table;
  const reason = threshold === null ? "Seuil de confidentialité non défini." : groupSizes.some(n => n === null)
    ? "Population des groupes non vérifiable : détail réservé aux éditeurs."
    : groupSizes.some(n => n !== null && n > 0 && n < threshold) ? "Répartition masquée dans son ensemble pour empêcher de déduire un petit groupe depuis le total, un autre mois ou un autre filtre." : null;
  return reason ? { ...table, rows: [], reason, population: null } : table;
}
const matchingContract = (contract: ContractDraft, source: Map<string, PayfitInsightContract>) => contract.contractKey === `payfit:${contract.externalId}` ? source.get(contract.externalId) : undefined;

export function buildCroiseePayfitTables(input: Input): ComplementTable[] {
  const { snapshot, currentContracts, persons, referenceDate, canEdit, threshold } = input;
  const sourceDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(snapshot.readAt));
  const source = `API PayFit · caractéristiques lues le ${sourceDate} · liées à la lecture de paie du référentiel`;
  const peopleByKey = new Map(persons.map(person => [person.personKey, person]));
  const sourcePeople = new Map(snapshot.collaborators.map(person => [person.id, person]));
  const sourceContracts = new Map(snapshot.contracts.map(contract => [contract.contractId, contract]));
  const selectedPersons = new Map<string, PersonDraft>();
  let withoutPerson = 0;
  for (const contract of currentContracts) {
    const person = contract.personKey ? peopleByKey.get(contract.personKey) : undefined;
    if (person) selectedPersons.set(person.personKey, person); else withoutPerson++;
  }
  const selectedSources = currentContracts.map(contract => matchingContract(contract, sourceContracts));
  const currentDefinition = `Population des contrats des natures comptées présents au ${referenceDate}, selon le référentiel RH. Les caractéristiques ont été lues dans PayFit le ${sourceDate} ; elles ne sont pas présentées comme leur valeur historique à la date de population ni pour les mois choisis dans le rapport.`;
  const basics = { source, sourceDate, status: "Observé à la lecture", sensitive: true, population: selectedPersons.size };
  const tables: ComplementTable[] = [];

  const genderCounts = new Map([["female", 0], ["male", 0], ["other", 0], ["unknown", 0]]);
  let gendersRead = 0, genderIssues = 0;
  for (const person of selectedPersons.values()) {
    const item = person.personKey === `payfit:${person.externalId}` ? sourcePeople.get(person.externalId) : undefined;
    const linked = currentContracts.some(contract => contract.personKey === person.personKey && matchingContract(contract, sourceContracts)?.collaboratorId === person.externalId);
    const known = linked && item?.fieldsRead.gender;
    if (known) gendersRead++;
    if (known && item.insightIssues.includes("gender")) genderIssues++;
    const value = known ? item.gender : null;
    genderCounts.set(value ?? "unknown", genderCounts.get(value ?? "unknown")! + 1);
  }
  const genderRows = [["Femmes", genderCounts.get("female")!], ["Hommes", genderCounts.get("male")!], ["Autre valeur déclarée", genderCounts.get("other")!], ["Non renseigné dans la source", genderCounts.get("unknown")!]] as [string, number][];
  const gender = selectedPersons.size && !gendersRead ? unavailable("payfit-sexe", "Femmes et hommes · lecture PayFit", NOT_READ, source) : {
    ...basics, id: "payfit-sexe", title: `Femmes et hommes · population au ${referenceDate}`, columns: [col("Valeur déclarée"), col("Personnes distinctes", "nombre")], rows: [...genderRows, ["Total des personnes rattachées", selectedPersons.size]],
    definition: `${currentDefinition} Répartition des personnes distinctes rattachées aux contrats, selon la valeur déclarée dans PayFit. Aucun sexe n’est déduit d’un nom. ${withoutPerson} contrat(s) sans personne rattachée sont exclus de cette répartition.`,
    reason: genderCounts.get("unknown")! > 0 ? `${genderCounts.get("unknown")} personne(s) sans valeur exploitable${genderIssues ? " ; des valeurs de la source ne respectent pas le format documenté" : ""}.` : undefined,
  } satisfies ComplementTable;
  tables.push(protect(gender, genderRows.map(row => row[1]), canEdit, threshold));

  const categorical = (field: "statutConventionnelDsn" | "idcc", id: string, title: string, definition: string) => {
    const groups = new Map<string, Group>();
    let read = 0;
    currentContracts.forEach((contract, index) => {
      const item = selectedSources[index];
      if (item?.fieldsRead[field]) read++;
      add(groups, item?.[field] ?? "unknown", contract);
    });
    if (currentContracts.length && !read) return unavailable(id, title, NOT_READ, source);
    const label = (code: string) => code === "unknown" ? "Non renseigné dans la source" : field === "idcc" ? `IDCC ${code}` : `${code} · ${PAYFIT_CONVENTIONAL_STATUS_LABELS[code] ?? "Code DSN non interprété"}`;
    const rows = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([code, group]) => [label(code), group.count]);
    const table: ComplementTable = { ...basics, id, title, columns: [col(field === "idcc" ? "Code renseigné" : "Statut conventionnel DSN"), col("Contrats présents", "nombre")], rows: [...rows, ["Total des contrats présents", currentContracts.length]], definition: `${currentDefinition} ${definition}`, reason: groups.has("unknown") ? "Certains contrats ne portent pas de code exploitable ; aucun classement de remplacement." : undefined };
    return protect(table, [...groups.values()].map(size), canEdit, threshold);
  };
  tables.push(categorical("statutConventionnelDsn", "payfit-statut-conventionnel", `Statuts conventionnels PayFit · population au ${referenceDate}`, `Une personne peut avoir plusieurs contrats : les nombres affichés sont des contrats. Code S21.G00.40.002, distinct de la PCS-ESE et du statut de retraite complémentaire. Libellés : ${DSN_REFERENCE}. Le code 03 ne désigne pas tous les cadres.`));
  tables.push(categorical("idcc", "payfit-idcc", `Codes IDCC PayFit · contrats présents au ${referenceDate}`, "Code porté par chaque contrat, présenté à titre documentaire. Aucun intitulé, champ d’application ni règle conventionnelle n’est attribué automatiquement. La déclaration de convention de la bibliothèque reste séparée."));

  const probation = new Map<string, Group>();
  let probationRead = 0;
  currentContracts.forEach((contract, index) => {
    const item = selectedSources[index];
    if (item?.fieldsRead.probationEndDate) probationRead++;
    add(probation, item?.probationEndDate?.slice(0, 7) ?? "unknown", contract);
  });
  if (currentContracts.length && !probationRead) tables.push(unavailable("payfit-essai", "Fins de période d’essai renseignées dans PayFit", NOT_READ, source));
  else tables.push(protect({ ...basics, id: "payfit-essai", title: `Fins d’essai PayFit · contrats présents au ${referenceDate}`, columns: [col("Mois de la date renseignée"), col("Contrats présents", "nombre")], rows: [...probation].sort(([a], [b]) => a.localeCompare(b)).map(([month, group]) => [month === "unknown" ? "Date non renseignée" : month, group.count]), definition: `${currentDefinition} Dates déclarées, regroupées par mois pour les contrats présents ; elles ne prouvent ni un renouvellement, ni une validation ou une rupture d’essai. Une date passée ne confirme pas une échéance historiquement observée.`, reason: probation.has("unknown") ? "Date d’essai absente pour certains contrats ; une absence ne signifie pas que le contrat est encore en période d’essai." : undefined }, [...probation.values()].map(size), canEdit, threshold));

  const exitGroups = new Map<string, Group>(), privacyGroups = new Map<string, Group>();
  let exitFieldsRead = 0;
  for (const row of input.exits) {
    const item = matchingContract(row.contract, sourceContracts);
    if (item?.fieldsRead.motifRuptureDeContratDsn) exitFieldsRead++;
    add(exitGroups, item?.motifRuptureDeContratDsn ?? "unknown", row.contract);
  }
  // Le contrôle utilise tous les mois de la lecture, avant filtre de période :
  // un cumul et un autre mois ne doivent pas révéler une petite cellule masquée.
  for (const row of input.allExits) {
    const item = matchingContract(row.contract, sourceContracts);
    add(privacyGroups, `${row.event.month}|${item?.motifRuptureDeContratDsn ?? "unknown"}`, row.contract);
  }
  if (input.exitsReason) tables.push(unavailable("payfit-motifs-sortie", "Motifs de sortie déclarés dans PayFit", input.exitsReason, source));
  else if (input.exits.length && !exitFieldsRead) tables.push(unavailable("payfit-motifs-sortie", "Motifs de sortie déclarés dans PayFit", NOT_READ, source));
  else tables.push(protect({ ...basics, id: "payfit-motifs-sortie", title: `Motifs de sortie PayFit · ${input.periodLabel}`, columns: [col("Motif déclaré"), col("Sorties datées", "nombre")], rows: [...exitGroups].sort(([a], [b]) => a.localeCompare(b)).map(([code, group]) => [code === "unknown" ? "Motif non renseigné" : endReasonLabel(code), group.count]), definition: `Sorties datées du référentiel Collaborateurs sur ${input.periodLabel}, selon les natures comptées et les règles de Mouvements ; distinct du turnover neutralisé. Motif déclaré par la source pour le contrat exact, sans inférence depuis un montant ou un libellé de bulletin. L’absence de contrat archivé peut rendre une période incomplète.`, reason: input.exits.length === 0 ? "Aucune sortie datée dans le périmètre couvert." : exitGroups.has("unknown") ? "Certaines sorties n’ont pas de motif exploitable ; elles restent dans la catégorie non renseignée." : undefined, population: new Set(input.exits.flatMap(row => row.contract.personKey ? [row.contract.personKey] : [])).size }, [...privacyGroups.values()].map(size), canEdit, threshold));
  return tables;
}

export async function loadCroiseePayfitTables(ctx: CroiseeContext): Promise<ComplementTable[]> {
  if (ctx.chapter.id !== "effectifs") return [];
  const kpi = await ctx.load.kpi(); const data = kpi.collab.data;
  if (!data || kpi.collab.chosen !== "payfit" || data.build.inputs?.source !== "payfit") return [];
  const source = "API PayFit · lecture active de la société sélectionnée";
  if (ctx.service.value !== undefined) return [unavailable("payfit-champs-rh", "Informations complémentaires PayFit", "Ces caractéristiques de la lecture PayFit ne sont pas historisées et leur affectation par service ne peut pas être prouvée. Retire le filtre pour consulter la photographie de la société.", source)];
  const snapshot = await loadPayfitInsights(ctx.workspace.id, data.build.inputs.syncId);
  if (snapshot.kind === "nd") return [unavailable("payfit-champs-rh", "Informations complémentaires PayFit", snapshot.reason, source)];
  const referenceDate = data.build.referenceDate;
  if (!referenceDate || !isIsoDate(referenceDate)) return [unavailable("payfit-champs-rh", "Informations complémentaires PayFit", "Date de référence du référentiel indisponible.", source)];
  const opts = { natures: kpi.collab.natures.codes };
  const present = headcountAt(data, referenceDate, opts);
  if (present.kind !== "exact") return [unavailable("payfit-champs-rh", "Informations complémentaires PayFit", "Population exacte à la date de lecture non disponible ; aucune répartition supposée.", source)];
  const keys = new Set(present.contractKeys);
  const from = ctx.period?.months[0], to = ctx.period?.months.at(-1);
  const selected = from && to ? movements(data, from, to, opts) : null;
  const all = data.build.presenceFrom && data.build.presenceTo ? movements(data, data.build.presenceFrom, data.build.presenceTo, opts) : null;
  return buildCroiseePayfitTables({ snapshot, persons: data.persons, currentContracts: data.contracts.filter(contract => keys.has(contract.contractKey)), exits: selected?.exits.filter(row => row.inScope) ?? [], allExits: all?.exits.filter(row => row.inScope) ?? [], referenceDate, periodLabel: from && to ? `${from} → ${to}` : "la période sélectionnée", exitsReason: !selected ? "Période de sorties non disponible." : selected.notes.length ? "La période comporte des mois dont les mouvements ne sont pas intégralement vérifiables ; aucun total partiel par motif." : null, canEdit: ctx.canEdit, threshold: settingValue(ctx.settings.confidentialite) });
}
