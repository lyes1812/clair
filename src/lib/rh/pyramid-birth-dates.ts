import { applicableBirthDates } from "./demography-store";
import { loadPayfitInsights, payfitInsightBirthDates } from "./payfit-insights";
import type { DemographySettings } from "./pyramid";
import type { PersonDraft, RhBuildInputs, RhSource } from "./referential/types";

export function mergeBirthDates(automatic: ReadonlyMap<string, string>, declared: ReadonlyMap<string, string>) {
  const dates = new Map(automatic);
  let conflicts = 0;
  for (const [key, date] of declared) {
    if (automatic.has(key) && automatic.get(key) !== date) conflicts++;
    dates.set(key, date);
  }
  return { dates, conflicts };
}

// Aucun complément n’est écrit ni remplacé par la lecture API. Une correction
// documentaire rattachée à l’identité de source garde la priorité.
export async function loadPyramidBirthDates(input: { workspaceId: string; source: RhSource; inputs?: RhBuildInputs; persons: PersonDraft[]; settings: DemographySettings }) {
  const declared = applicableBirthDates(input.settings.entries, input.source, input.persons);
  let automatic = new Map<string, string>();
  let readAt: string | null = null;
  let notice: string | null = null;
  if (input.source === "payfit" && input.inputs?.source === "payfit") {
    try {
      const snapshot = await loadPayfitInsights(input.workspaceId, input.inputs.syncId);
      if (snapshot.kind === "value") {
        automatic = payfitInsightBirthDates(snapshot, input.persons);
        readAt = snapshot.readAt;
      } else notice = snapshot.reason;
    } catch {
      notice = "Lecture complémentaire PayFit indisponible ou illisible. Seules les dates documentées dans Clair sont utilisées ; aucune ancienne photographie API n’est substituée.";
    }
  }
  const merged = mergeBirthDates(automatic, declared);
  const sourceLabel = input.source === "payfit"
    ? `Dates de naissance de la lecture PayFit appliquée${readAt ? ` du ${readAt.slice(0, 10)}` : ""}, complétées par les déclarations de Clair. Les corrections documentées conservent la priorité ; aucune date n’est déduite d’un NIR ou d’un prénom.`
    : "Dates de naissance déclarées dans Clair pour la société et la source DSN retenues ; aucune date n’est déduite d’un identifiant.";
  return { ...merged, readAt, sourceLabel, notice, automaticCount: automatic.size, declaredCount: declared.size };
}
