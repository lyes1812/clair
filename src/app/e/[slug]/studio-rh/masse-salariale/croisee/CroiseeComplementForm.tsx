"use client";
import { useActionState } from "react";
import { COMPLEMENT_CSV_HEADER, COMPLEMENT_UNIT_LABELS, type ComplementDefinition, type ComplementEntry, type ComplementScope } from "@/lib/croisee/complements";
import { saveCroiseeComplement } from "./CroiseeComplement-actions";

type Props = { slug: string; company: string; chapter: string; scope: ComplementScope; revision: number; definition: ComplementDefinition; entry?: ComplementEntry };
export function CroiseeComplementForm(p: Props) {
  const [state, action, pending] = useActionState(saveCroiseeComplement.bind(null, p.slug, p.company, p.chapter, p.scope, p.revision, p.entry?.id ?? null), undefined);
  const e = p.entry;
  return <form action={action} className="cx-complement-form" data-testid={`cx-complement-form-${e?.id ?? p.definition.id}`}>
    <input type="hidden" name="metric" value={p.definition.id} />
    <div className="cx-complement-fields">
      <label>Libellé / catégorie<input name="label" required maxLength={120} defaultValue={e?.label ?? (p.definition.id === "commentaire" ? `Commentaire ${p.scope.to}` : "")} placeholder="Libellé agrégé, sans nom de salarié" /></label>
      <label className={p.definition.id === "commentaire" ? "cx-complement-wide" : ""}>Valeur{p.definition.id === "commentaire" ? <textarea name="value" rows={4} maxLength={1600} defaultValue={e?.value ?? ""} /> : <input name="value" inputMode="decimal" maxLength={20} defaultValue={e?.value ?? ""} placeholder="Vide = non renseigné" />}</label>
      <label>Unité<select name="unit" defaultValue={e?.unit ?? p.definition.units[0]}>{p.definition.units.map(u => <option key={u} value={u}>{COMPLEMENT_UNIT_LABELS[u]}</option>)}</select></label>
      <label className="cx-complement-wide">Définition et convention<textarea name="definition" required rows={2} maxLength={1200} defaultValue={e?.definition ?? p.definition.definition} /></label>
      <label>Référence de la source<input name="source" maxLength={240} defaultValue={e?.source ?? ""} placeholder="Document, onglet ou système de référence" /></label>
      <label>Date de la source<input type="date" name="sourceDate" defaultValue={e?.sourceDate ?? ""} /></label>
      {p.definition.sensitive && <label>Population de cette ligne (personnes distinctes)<input type="number" name="population" min={0} step={1} defaultValue={e?.population ?? ""} placeholder="Population du sous-groupe, pas de l’étude entière" /></label>}
      <label>Statut<select name="status" defaultValue={e?.status ?? "draft"}><option value="draft">Brouillon</option><option value="documented">Documenté</option></select></label>
    </div>
    <div className="cx-complement-actions"><button className="btn btn-primary" type="submit" name="operation" value="save" disabled={pending}>{pending ? "Enregistrement…" : e ? "Enregistrer les modifications" : "Ajouter le complément"}</button>{e && <button className="btn" type="submit" name="operation" value="remove" formNoValidate disabled={pending}>Retirer</button>}</div>
    {state?.error && <p role="alert" className="form-error">{state.error}</p>}{state?.ok && <p role="status">{state.ok}</p>}
  </form>;
}
export function CroiseeComplementImport({ slug, company, chapter, scope, revision }: Omit<Props, "definition" | "entry">) {
  const [state, action, pending] = useActionState(saveCroiseeComplement.bind(null, slug, company, chapter, scope, revision, null), undefined);
  return <details className="cx-complement-import"><summary>Importer des compléments CSV</summary><form action={action}>
    <p className="tile-foot">Les lignes sont ajoutées au dossier de la société affichée, sans remplacement. Utilise les codes d’indicateur affichés ci-dessus, le point décimal et les statuts draft ou documented. 200 lignes maximum.</p>
    <p className="tile-foot">Société : <code>{company}</code> · période : <code>{scope.from}</code> → <code>{scope.to}</code> · service : <code>{scope.service}</code></p>
    <label>CSV (séparateur point-virgule)<textarea name="csv" required rows={6} maxLength={200_000} placeholder={COMPLEMENT_CSV_HEADER} /></label>
    <p className="tile-foot"><code>{COMPLEMENT_CSV_HEADER}</code></p><button className="btn" name="operation" value="csv" disabled={pending}>{pending ? "Import…" : "Importer"}</button>
    {state?.error && <p role="alert">{state.error}</p>}{state?.ok && <p role="status">{state.ok}</p>}
  </form></details>;
}
