import { isMonth } from "@/lib/connectors/months";
import { formatDate, monthsBetween } from "@/lib/dates";
import { contractNatureLabel, endReasonLabel } from "@/lib/dsn/labels";
import type { MonthlyRow, AnnualRow } from "@/lib/rh/headcount";
import type { ContractDraft, RhBuildData } from "@/lib/rh/referential/types";
import { fmtNumber, MONTH_FLAG_LABELS, personLabel, timeUnitLabel, type CollabContext } from "@/lib/rh/view";
import { defaultMonth, matchesQuery } from "@/lib/viz/collaborateurs";
export type CollabSearch = Record<string, string | string[] | undefined>;
export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
export const STATES = { present: "Présents en fin de mois", entres: "Entrés dans le mois", sortis: "Sortis dans le mois", hors: "Hors effectif / non déclarés" } as const;
export function endText(c: ContractDraft): string {
  if (c.endDate) return `${formatDate(c.endDate)} ${c.endReason ? endReasonLabel(c.endReason) : `motif : n.d. — ${c.fieldsNd.endReason?.reason ?? "non renseigné"}`}`;
  if (c.endStatus === "none_cdi") return "sans terme (CDI)";
  return `n.d. — ${c.fieldsNd.endDate?.reason ?? (c.endStatus === "unpositioned" ? "contrat non positionnable" : "fin non renseignée")}`;
}

export function monthlyRowCells(r: MonthlyRow, source: "payfit" | "dsn"): (string | number | null | undefined)[] {
  const m = r.month;
  const c = r.contract;
  const p = r.person;
  const isPayfit = source === "payfit";
  const nd = (reason: string | undefined, fallback: string) => `n.d. — ${reason ?? fallback}`;
  const time = (v: number | null, key: "paidTime" | "workedTime") =>
    v !== null ? (v === 0 ? (key === "paidTime" ? "0 — sous contrat, aucun temps payé" : "0") : `${fmtNumber(v)} ${timeUnitLabel(m.timeUnit, source)}`) : nd(m.fieldsNd[key]?.reason, "absent");
  const quota = isPayfit
    ? c.fteAtRead !== null ? `${fmtNumber(c.fteAtRead)} ETP (à la lecture)` : nd(c.fieldsNd.fteAtRead?.reason, "non renseigné")
    : m.contractQuota !== null || m.referenceQuota !== null ? `${m.contractQuota === null ? "n.d." : fmtNumber(m.contractQuota)} / ${m.referenceQuota === null ? "n.d." : fmtNumber(m.referenceQuota)} ${timeUnitLabel(m.quotaUnit, "dsn")} (${m.month})` : nd(m.fieldsNd.contractQuota?.reason, "non déclaré");
  return [
    p ? (personLabel(p) ?? nd(p.fieldsNd.familyName?.reason, "nom absent")) : nd(c.fieldsNd.personKey?.reason, "contrat sans collaborateur"),
    p?.externalId,
    p ? (p.employeeNumber ?? nd(p.fieldsNd.employeeNumber?.reason, "valeur absente")) : null,
    c.externalId,
    m.establishmentId,
    c.nature === null ? "nature : n.d." : `${contractNatureLabel(c.nature)} ${c.nature}`,
    c.startDate ? `${formatDate(c.startDate)} ${c.startDate}` : nd(c.fieldsNd.startDate?.reason, "date absente"),
    c.endDate ? `${c.endDate} ${endText(c)}` : endText(c),
    r.state.label,
    quota,
    `${time(m.paidTime, "paidTime")} / ${time(m.workedTime, "workedTime")}`,
    isPayfit ? (c.statusSource ?? "n.d.") : m.paymentCount === null ? "n.d." : m.paymentCount === 0 ? "0 — aucun versement" : String(m.paymentCount),
    m.flags.map((f) => MONTH_FLAG_LABELS[f] ?? f).join(" "),
  ];
}

type Presence = AnnualRow["presentJan1"];
export const presenceText = (p: Presence) => (p.state === "present" ? "oui" : p.state === "absent" ? "non" : `n.d. — ${p.nd.reason}`);
const dates = (list: { date: string }[]) => list.map((e) => `${formatDate(e.date)} ${e.date}`).join(" ");

// Texte de chaque colonne d'une ligne (sans balisage, mêmes mots que l'écran) : la recherche porte sur toutes les colonnes affichées, n.d. compris.
export const ndName = (p: AnnualRow["person"]) => `n.d. — ${p.fieldsNd.familyName?.reason ?? "nom absent"}`;
const ndMatricule = (p: AnnualRow["person"]) => `n.d. — ${p.fieldsNd.employeeNumber?.reason ?? "valeur absente"}`;
export function annualRowCells(r: AnnualRow): (string | number | null | undefined)[] {
  return [
    personLabel(r.person) ?? ndName(r.person),
    r.person.externalId,
    r.person.employeeNumber ?? ndMatricule(r.person),
    r.contracts.map((c) => `${c.externalId} ${c.nature === null ? "nature : n.d." : `${contractNatureLabel(c.nature)} ${c.nature}`}`).join(" "),
    presenceText(r.presentJan1),
    presenceText(r.presentDec31),
    r.entries.length ? dates(r.entries) : "—",
    r.exits.length ? dates(r.exits) : "—",
    `${r.monthsPresent} sur ${r.monthsCovered} couverts`,
    r.establishments.join(" "),
  ];
}



export function monthlyFilters(ctx: CollabContext, sp: CollabSearch) {
  const d = ctx.data!; const b = d.build;
  const coverageMonths = [...new Set(d.coverage.map(c => c.month))].sort();
  const months = b.presenceFrom && b.presenceTo ? monthsBetween(b.presenceFrom, b.presenceTo) : coverageMonths;
  const requested = one(sp.mois);
  return { months, month: isMonth(requested) ? requested : defaultMonth(months, b.referenceDate, b.presenceTo ?? coverageMonths.at(-1) ?? null),
    etab: ctx.establishments.some(e => e.id === one(sp.etab)) ? one(sp.etab) : "",
    nature: /^\d{2}$/.test(one(sp.nature)) ? one(sp.nature) : "",
    etat: one(sp.etat) in STATES ? one(sp.etat) as keyof typeof STATES : "",
    q: one(sp.q).trim().slice(0, 80) };
}
export function filterMonthlyRows(rows: MonthlyRow[], source: "payfit" | "dsn", f: { nature: string; etat: string; q: string }) {
  return rows.filter(r => {
    if (f.nature && r.contract.nature !== f.nature) return false;
    if (f.etat === "present" && !["present", "entered", "exited", "entered_exited"].includes(r.state.code)) return false;
    if (f.etat === "entres" && !["entered", "entered_exited"].includes(r.state.code)) return false;
    if (f.etat === "sortis" && !["exited", "entered_exited"].includes(r.state.code)) return false;
    if (f.etat === "hors" && ["present", "entered", "exited", "entered_exited"].includes(r.state.code)) return false;
    return matchesQuery(monthlyRowCells(r, source), f.q);
  });
}
export function annualFilters(ctx: CollabContext, sp: CollabSearch) {
 const d = ctx.data!; const years = [...new Set(d.coverage.map(c => Number(c.month.slice(0,4))))].sort();
 const requested = Number(one(sp.annee));
 return { years, year: years.includes(requested) ? requested : d.build.presenceTo ? Number(d.build.presenceTo.slice(0,4)) : years.at(-1),
 etab: ctx.establishments.some(e => e.id === one(sp.etab)) ? one(sp.etab) : "", nature: /^\d{2}$/.test(one(sp.nature)) ? one(sp.nature) : "", q: one(sp.q).trim().slice(0,80) };
}
export function filterAnnualRows(rows: AnnualRow[], f: { nature: string; q: string }) {
 return rows.filter(r => (!f.nature || r.contracts.some(c => c.nature === f.nature)) && matchesQuery(annualRowCells(r), f.q));
}
export const directoryEnd = (c: ContractDraft) => c.endDate ? formatDate(c.endDate) : c.endStatus === "none_cdi" ? "sans terme (CDI)" : "fin n.d.";
export function directoryRows(d: RhBuildData, q: string) {
 const byPerson = new Map<string, ContractDraft[]>();
 for (const c of d.contracts) { const k = c.personKey ?? `sans-personne:${c.contractKey}`; byPerson.set(k, [...(byPerson.get(k) ?? []),c]); }
 const persons = new Map(d.persons.map(p => [p.personKey,p]));
 return [...byPerson].map(([key,contracts]) => { const p=persons.get(key); return {key,p,contracts,label:(p?personLabel(p):null)??contracts[0]?.externalId??key}; })
 .filter(r => matchesQuery([r.label,r.p ? r.p.employeeNumber ?? `n.d. — ${r.p.fieldsNd.employeeNumber?.reason ?? "valeur absente"}` : null,r.p?.externalId,
 ...r.contracts.map(c => `${c.externalId} ${c.nature ? `${contractNatureLabel(c.nature)} ${c.nature}` : "nature n.d."} ${c.startDate ? formatDate(c.startDate) : "n.d."} ${c.startDate??""} ${directoryEnd(c)} ${c.endDate??""}`)], q))
 .sort((a,b)=>a.label.localeCompare(b.label));
}
