"use client";
import { useActionState, useState } from "react";
import { savePyramidBirths } from "./pyramid-actions";
export type PyramidEditPerson = { key: string; label: string; birthDate: string; sourceLabel: string };
export function PyramidForms({ slug, companyId, buildId, revision, people, templateHref }: { slug: string; companyId: string; buildId: string; revision: number; people: PyramidEditPerson[]; templateHref: string }) {
  const [single, saveSingle, pending] = useActionState(savePyramidBirths.bind(null, slug, companyId, buildId, revision), undefined);
  const [imported, saveCsv, importing] = useActionState(savePyramidBirths.bind(null, slug, companyId, buildId, revision), undefined);
  const [selected, select] = useState(people[0]?.key ?? "");
  const person = people.find(p => p.key === selected);
  return <details className="panel pyramid-complements" data-testid="pyramid-complements"><summary>Compléter les dates de naissance</summary>
    <p className="desc">Compléments déclarés, propres à cette société et à la source RH retenue. Aucune date n’est déduite d’un prénom ou d’un identifiant.</p>
    <form action={saveSingle} className="pyramid-edit-form" aria-label="Date de naissance complémentaire">
      <div className="field-row"><label htmlFor="pyramid-person">Collaborateur</label><select className="select" id="pyramid-person" name="personKey" value={selected} onChange={e => select(e.target.value)}>{people.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}</select></div>
      <div className="field-row"><label htmlFor="pyramid-birth">Date de naissance</label><input className="input" key={`birth-${selected}-${person?.birthDate}`} id="pyramid-birth" name="birthDate" type="date" required defaultValue={person?.birthDate ?? ""} /></div>
      <div className="field-row"><label htmlFor="pyramid-birth-source">Référence de la source</label><input className="input" key={`source-${selected}-${person?.sourceLabel}`} id="pyramid-birth-source" name="sourceLabel" required maxLength={180} placeholder="Ex. dossier RH vérifié" defaultValue={person?.sourceLabel ?? ""} /></div>
      <button className="btn" disabled={pending || !people.length} type="submit" name="operation" value="single">{pending ? "Enregistrement…" : "Enregistrer la date"}</button>
      <button className="btn" type="submit" name="operation" value="remove" formNoValidate disabled={pending || !person?.birthDate} onClick={event => { if (!window.confirm("Retirer cette date complémentaire ? L’âge restera n.d. jusqu’à une nouvelle saisie.")) event.preventDefault(); }}>Retirer cette date</button>
      {single?.error && <p className="error" role="alert">{single.error}</p>}{single?.ok && <p role="status">{single.ok}</p>}
    </form>
    <details className="pyramid-csv"><summary>Importer plusieurs dates</summary><p><a href={templateHref}>Télécharger le modèle CSV de cette société</a></p>
      <p className="desc">Renseigne la date et sa source, puis colle le CSV ci-dessous. Les lignes laissées vides sont ignorées ; les dates renseignées remplacent uniquement celles des personnes désignées. La colonne « collaborateur » sert de repère, pas de clé de rapprochement.</p>
      <form action={saveCsv} className="pyramid-edit-form" aria-label="Import des dates de naissance"><input type="hidden" name="operation" value="csv" />
        <div className="field-row pyramid-wide"><label htmlFor="pyramid-csv">CSV complété</label><textarea className="input" id="pyramid-csv" name="csv" rows={7} required maxLength={1000000} spellCheck={false} /></div>
        <button className="btn" disabled={importing} type="submit">{importing ? "Import…" : "Importer les dates renseignées"}</button>
        {imported?.error && <p className="error" role="alert">{imported.error}</p>}{imported?.ok && <p role="status">{imported.ok}</p>}
      </form>
    </details>
  </details>;
}
