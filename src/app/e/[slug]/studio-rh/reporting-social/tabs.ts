export const REPORTING_VUES = [
  { key: "rapport", label: "Rapport de synthèse" },
  { key: "index", label: "Index égalité FH", soon: false },
  { key: "bdese", label: "BDESE", soon: false },
] as const;

export type ReportingVue = (typeof REPORTING_VUES)[number]["key"];
export function resolveReportingVue(value: string): ReportingVue {
  return REPORTING_VUES.some((view) => view.key === value) ? value as ReportingVue : "rapport";
}
