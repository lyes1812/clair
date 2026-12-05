"use client";
import { useActionState, useState } from "react";
import type { CounterKey, CounterUnitRule, CounterUnitsDocument } from "@/lib/payroll/counter-unit-settings";
import { saveCounterUnit, revokeCounterUnit } from "./counter-unit-actions";
import { Feedback } from "./Feedback";

const counters: [CounterKey, string][] = [["cpN", "CP N"], ["cpN1", "CP N−1"], ["rtt", "RTT"]];
const units = { "jours-ouvres": "Jours ouvrés", "jours-ouvrables": "Jours ouvrables", hours: "Heures" };
type Props = { slug: string; companyId: string; companyName: string; document: CounterUnitsDocument; disabled: boolean };
function Revoke({ rule, ...props }: Props & { rule: CounterUnitRule }) {
  const [state, action, pending] = useActionState(revokeCounterUnit.bind(null, props.slug, props.companyId, props.document.revision, rule.id), undefined);
  return <form action={action}><Feedback state={state} /><button className="btn small" type="submit" disabled={props.disabled || pending}>{pending ? "Retrait…" : "Retirer la confirmation"}</button></form>;
}
function CounterForm({ counter, label, ...props }: Props & { counter: CounterKey; label: string }) {
  const [editing, setEditing] = useState<string>();
  const rules = props.document.rules.filter(rule => rule.active && rule.counter === counter).sort((a, b) => a.from.localeCompare(b.from));
  const selected = rules.find(rule => rule.id === editing);
  const [state, action, pending] = useActionState(saveCounterUnit.bind(null, props.slug, props.companyId, props.document.revision, counter, selected?.id), undefined);
  return <section className="pm-card" data-testid={`counter-unit-${counter}`}>
    <h4>{label}</h4>
    {rules.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Période des bulletins</th><th>Unité confirmée</th><th>Confirmation</th>{!props.disabled && <th>Actions</th>}</tr></thead><tbody>{rules.map(rule => <tr key={rule.id}><td>{rule.from} → {rule.to}</td><td>{units[rule.unit]}</td><td>{new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris" }).format(new Date(rule.confirmedAt))}</td>{!props.disabled && <td><button className="btn small" type="button" onClick={() => setEditing(rule.id)}>Modifier</button><Revoke {...props} rule={rule} /></td>}</tr>)}</tbody></table></div> : <p className="desc">Unité non confirmée.</p>}
    {!props.disabled && <form action={action} className="form" key={`${selected?.id ?? "new"}-${props.document.revision}`} data-testid={`counter-unit-form-${counter}`}>
      <Feedback state={state} testid={`counter-unit-saved-${counter}`} />
      <fieldset disabled={pending} className="form">
        <legend className="label">{selected ? "Modifier la confirmation" : "Confirmer une période"}</legend>
        <div className="inline-form dn-fields">
          <div className="field-row"><label htmlFor={`counter-unit-${counter}-unit`}>Unité</label><select className="input" id={`counter-unit-${counter}-unit`} name="unit" defaultValue={selected?.unit ?? ""} required><option value="">Choisir une unité</option>{Object.entries(units).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></div>
          <div className="field-row"><label htmlFor={`counter-unit-${counter}-from`}>Du mois</label><input className="input" id={`counter-unit-${counter}-from`} name="from" type="month" defaultValue={selected?.from ?? ""} required /></div>
          <div className="field-row"><label htmlFor={`counter-unit-${counter}-to`}>Au mois</label><input className="input" id={`counter-unit-${counter}-to`} name="to" type="month" defaultValue={selected?.to ?? ""} required /></div>
        </div>
        <label><input type="checkbox" name="confirmed" required /> Je confirme cette unité et cette période pour {label} de {props.companyName}.</label>
        <div className="actions"><button className="btn primary" type="submit">{pending ? "Enregistrement…" : "Confirmer l’unité"}</button>{selected && <button className="btn" type="button" onClick={() => setEditing(undefined)}>Nouvelle période</button>}</div>
      </fieldset>
    </form>}
  </section>;
}
export function CounterUnitForm(props: Props) {
  const history = props.document.rules.filter(rule => !rule.active);
  return <div className="form" data-testid="counter-unit-settings">
    <p className="desc">Les périodes portent sur les mois des bulletins. Aucun total n’est converti entre jours et heures. Une unité imprimée contradictoire déclenche une vigilance.</p>
    {counters.map(([counter, label]) => <CounterForm {...props} key={`${counter}-${props.document.revision}`} counter={counter} label={label} />)}
    {history.length > 0 && <details><summary>Historique des confirmations retirées</summary><ul>{history.map(rule => <li key={rule.id}>{counters.find(([key]) => key === rule.counter)?.[1]} · {rule.from} → {rule.to} · {units[rule.unit]} · confirmée le {new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris" }).format(new Date(rule.confirmedAt))}</li>)}</ul></details>}
  </div>;
}
