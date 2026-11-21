import { isIsoDate } from "@/lib/connectors/months";
import { headcountAt, type HeadcountOpts } from "./headcount";
import type { RhBuildData, RhSource } from "./referential/types";

export type PyramidMode = "age" | "tenure";
export type PyramidBand = { key: string; label: string; count: number | null };
export type PyramidModel = {
  kind: "value" | "partial" | "nd"; mode: PyramidMode; date: string; reason: string | null;
  unit: "personnes" | "contrats"; population: number | null; classified: number; missing: number;
  withoutPerson: number; lowerBound: boolean; bands: PyramidBand[]; notices: string[];
};
export type DemographyEntry = { source: RhSource; personKey: string; identity: string; birthDate: string; sourceLabel: string };
export type DemographySettings = { revision: number; entries: DemographyEntry[] };
export class DemographyError extends Error { constructor(message: string) { super(message); this.name = "DemographyError"; } }
export const DEMOGRAPHY_KEY = "rh.demography.v1";
export const DEMOGRAPHY_MAX = 10000;
export const PERSON_KEY = /^(payfit|dsn):[A-Za-z0-9_-]{1,128}$/;
export const emptyDemography = (): DemographySettings => ({ revision: 0, entries: [] });

// Années révolues à une date explicite ; une naissance le 29 février change
// d'année au 1er mars lorsque l'année observée n'est pas bissextile.
export function completedYears(from: string, date: string): number | null {
  if (!isIsoDate(from) || !isIsoDate(date) || from > date) return null;
  return Number(date.slice(0, 4)) - Number(from.slice(0, 4)) - Number(date.slice(5) < from.slice(5));
}
function bandDefinitions(mode: PyramidMode, width: 5 | 10) {
  if (mode === "tenure") return [
    { from: 0, to: 1, key: "0", label: "Moins de 1 an" },
    { from: 1, to: 3, key: "1", label: "1 à 2 ans" },
    { from: 3, to: 5, key: "3", label: "3 à 4 ans" },
    { from: 5, to: 10, key: "5", label: "5 à 9 ans" },
    { from: 10, to: Infinity, key: "10", label: "10 ans et plus" },
  ];
  return [...Array.from({ length: 100 / width }, (_, i) => ({ from: i * width, to: (i + 1) * width, key: String(i * width), label: `${i * width} à ${(i + 1) * width - 1} ans` })), { from: 100, to: Infinity, key: "100", label: "100 ans et plus" }];
}
export function pyramidUnavailable(mode: PyramidMode, date: string, reason: string): PyramidModel {
  return { kind: "nd", mode, date, reason, unit: mode === "age" ? "personnes" : "contrats", population: null, classified: 0, missing: 0, withoutPerson: 0, lowerBound: false, bands: [], notices: [] };
}

// Les dates complémentaires ont déjà été rattachées à la source et à la société
// par le chargeur serveur. Aucune identité ni date individuelle ne sort du modèle.
export function pyramidOf(data: RhBuildData, date: string, opts: HeadcountOpts, mode: PyramidMode, births: ReadonlyMap<string, string>, width: 5 | 10 = 5): PyramidModel {
  if (!isIsoDate(date)) return pyramidUnavailable(mode, date, "Date de référence invalide.");
  const hc = headcountAt(data, date, opts);
  if (hc.kind === "nd") return pyramidUnavailable(mode, date, hc.nd.reason);
  const keys = new Set(hc.contractKeys);
  const contracts = data.contracts.filter(c => keys.has(c.contractKey));
  const definitions = bandDefinitions(mode, width);
  const counts = definitions.map(() => 0);
  const persons = [...new Set(contracts.flatMap(c => c.personKey ? [c.personKey] : []))];
  const values = mode === "age" ? persons.map(key => completedYears(births.get(key) ?? "", date)) : contracts.map(c => completedYears(c.startDate ?? "", date));
  let missing = 0, classified = 0;
  for (const value of values) {
    if (value === null) { missing++; continue; }
    const ix = definitions.findIndex(b => value >= b.from && value < b.to);
    if (ix < 0) { missing++; continue; }
    counts[ix]++; classified++;
  }
  const withoutPerson = mode === "age" ? contracts.filter(c => !c.personKey).length : 0;
  const lowerBound = hc.kind === "lower_bound";
  const population = values.length;
  const notices = [...hc.qualifiers];
  if (withoutPerson) notices.push(`${withoutPerson} contrat(s) présent(s) sans personne rattachée : impossible de déterminer le nombre de personnes ni leur âge.`);
  if (hc.outOfScope.unpositioned) notices.push(`${hc.outOfScope.unpositioned} contrat(s) sans date de début, hors population positionnable.`);
  const partial = missing > 0 || withoutPerson > 0 || lowerBound || hc.outOfScope.unpositioned > 0;
  const reason = missing ? `${missing} ${mode === "age" ? "personne(s) sans date de naissance exploitable" : "contrat(s) sans date de début exploitable"}.` : lowerBound ? "Population en borne basse dans la source retenue." : withoutPerson ? "Des contrats présents ne sont pas rattachés à une personne." : hc.outOfScope.unpositioned > 0 ? "Des contrats sans date de début ne peuvent pas être positionnés dans la population présente." : null;
  return { kind: partial ? "partial" : "value", mode, date, reason, unit: mode === "age" ? "personnes" : "contrats", population, classified, missing, withoutPerson, lowerBound, bands: definitions.map((b, i) => ({ key: b.key, label: b.label, count: classified === 0 && population > 0 ? null : counts[i] })), notices };
}

export function parseDemography(value: unknown): DemographySettings | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<DemographySettings>;
  if (!Number.isSafeInteger(v.revision) || v.revision! < 0 || !Array.isArray(v.entries) || v.entries.length > DEMOGRAPHY_MAX) return null;
  const seen = new Set<string>();
  for (const e of v.entries) {
    if (!e || !["payfit", "dsn"].includes(e.source) || typeof e.personKey !== "string" || !PERSON_KEY.test(e.personKey) || !e.personKey.startsWith(`${e.source}:`) || typeof e.identity !== "string" || !/^[a-f0-9]{64}$/.test(e.identity) || !isIsoDate(e.birthDate) || typeof e.sourceLabel !== "string" || !e.sourceLabel.trim() || e.sourceLabel.length > 180 || seen.has(`${e.source}:${e.personKey}`)) return null;
    seen.add(`${e.source}:${e.personKey}`);
  }
  return { revision: v.revision!, entries: v.entries };
}

// CSV volontairement borné : séparateur de l'en-tête, guillemets doubles RFC4180,
// cellules multilignes admises ; l'identifiant société empêche une réutilisation
// accidentelle d'un fichier de A dans B, même avec les mêmes clés PayFit.
export function demographyCsv(text: string, companyId: string): { personKey: string; birthDate: string; sourceLabel: string }[] {
  if (text.length > 1_000_000) throw new DemographyError("CSV trop volumineux (1 Mo au plus).");
  const input = text.replace(/^\uFEFF/, "");
  const separator = input.slice(0, input.indexOf("\n") < 0 ? undefined : input.indexOf("\n")).includes(";") ? ";" : ",";
  const rows: string[][] = []; let row: string[] = [], cell = "", quoted = false, closed = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else cell += char;
      continue;
    }
    if (closed && char !== separator && char !== "\r" && char !== "\n") throw new DemographyError("CSV invalide après un guillemet fermé.");
    if (char === '"') { if (cell) throw new DemographyError("CSV invalide : guillemet dans une cellule non délimitée."); quoted = true; }
    else if (char === separator) { row.push(cell); cell = ""; closed = false; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[i + 1] === "\n") i++;
      row.push(cell); if (row.some(v => v.trim())) rows.push(row); row = []; cell = ""; closed = false;
    } else cell += char;
    if (rows.length > DEMOGRAPHY_MAX + 1) throw new DemographyError("10 000 lignes au plus par import.");
  }
  if (quoted) throw new DemographyError("CSV invalide : guillemet non fermé.");
  row.push(cell); if (row.some(v => v.trim())) rows.push(row);
  if (rows.length > DEMOGRAPHY_MAX + 1) throw new DemographyError("10 000 lignes au plus par import.");
  const header = rows[0]?.map(v => v.trim()).join(";");
  const columns = header === "societe;personKey;dateNaissance;source;collaborateur" ? 5 : header === "societe;personKey;dateNaissance;source" ? 4 : 0;
  if (!columns) throw new DemographyError("En-tête attendu : societe;personKey;dateNaissance;source (collaborateur facultatif).");
  const seen = new Set<string>();
  return rows.slice(1).flatMap((r, i) => {
    if (r.length !== columns || r[0].trim().toLowerCase() !== companyId.toLowerCase()) throw new DemographyError(`Ligne ${i + 2} : société différente ou colonnes invalides.`);
    const personKey = r[1].trim(), birthDate = r[2].trim(), sourceLabel = r[3].trim();
    if (!birthDate && !sourceLabel) return [];
    if (!PERSON_KEY.test(personKey) || !isIsoDate(birthDate) || !sourceLabel || sourceLabel.length > 180 || seen.has(personKey)) throw new DemographyError(`Ligne ${i + 2} : clé, date, source ou doublon invalide.`);
    seen.add(personKey); return [{ personKey, birthDate, sourceLabel }];
  });
}
