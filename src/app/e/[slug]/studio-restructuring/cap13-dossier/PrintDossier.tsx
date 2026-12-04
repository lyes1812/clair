"use client";

import { Printer } from "lucide-react";

/** Le PDF est enregistré par le navigateur (Imprimer → Enregistrer au format PDF) : aucun moteur PDF côté serveur. */
export function PrintDossier() {
  return <button className="btn primary dossier-screen-only" type="button" onClick={() => window.print()} data-testid="dossier-print"><Printer size={15} aria-hidden="true" />Imprimer / Enregistrer en PDF</button>;
}
