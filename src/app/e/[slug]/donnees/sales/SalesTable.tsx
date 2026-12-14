import { MoneyText } from "@/components/Money";
import { formatDate } from "@/lib/dates";
import { formatEuros } from "@/lib/money";
import type { SalesAnomaly, SalesInvoice, SalesProfile } from "@/lib/sales/parser";
import { SALES_FIELD_LABELS, type SalesField } from "@/lib/sales/parser";
import { Empty } from "../ui";

const nd = <span className="nd">n.d.</span>;

// Liste des factures clients telles que lues (aucun retraitement), avec leurs attributs.
export function SalesTable({ invoices, attributes, testid = "sales-invoices", total }: { invoices: SalesInvoice[]; attributes: string[]; testid?: string; total?: number }) {
  if (!invoices.length) return <Empty>Aucune facture.</Empty>;
  return (
    <MoneyText>
      <div className="table-wrap scroll" tabIndex={0} role="region" aria-label="Factures clients">
        <table className="data-table sticky" data-testid={testid}>
          <thead>
            <tr>
              <th scope="col">N° de facture</th><th scope="col">Date</th><th scope="col">Client</th>
              <th scope="col" className="num">HT</th><th scope="col" className="num">TVA</th><th scope="col" className="num">TTC</th>
              {attributes.map((a) => <th scope="col" key={a}>{a}</th>)}
            </tr>
          </thead>
          <tbody>
            {invoices.map((i) => (
              <tr key={`${"source" in i ? String(i.source) : ""}#${i.line}`}>
                <td>{i.number}</td><td>{formatDate(i.date)}</td><td className="wrap">{i.customer}</td>
                <td className="num">{formatEuros(i.htCents)}</td>
                <td className="num">{i.vatCents === null ? nd : formatEuros(i.vatCents)}</td>
                <td className="num">{i.ttcCents === null ? nd : formatEuros(i.ttcCents)}</td>
                {attributes.map((a) => <td key={a}>{i.attributes[a] ?? ""}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total !== undefined && total > invoices.length ? <p className="desc">{invoices.length} facture(s) affichée(s) sur {total} : affine les filtres pour voir les autres.</p> : null}
    </MoneyText>
  );
}

export function SalesProfileLine({ profile }: { profile: SalesProfile }) {
  return (
    <p className="desc" data-testid="sales-profile">
      {profile.sheet ? `Feuille « ${profile.sheet} » · ` : ""}{(Object.entries(profile.columns) as [SalesField, string][]).map(([f, col]) => `${SALES_FIELD_LABELS[f]} : « ${col} »`).join(" · ")}
      {profile.attributes.length ? ` · gardées comme attributs : ${profile.attributes.join(", ")}` : ""}
    </p>
  );
}

export function SalesAnomalies({ anomalies, count }: { anomalies: SalesAnomaly[]; count: number }) {
  if (!count) return <p className="desc" data-testid="sales-anomalies">Aucune facture où HT + TVA ≠ TTC (au centime d&apos;arrondi près).</p>;
  return (
    <>
      <p className="notice" data-testid="sales-anomalies">{count} facture(s) où HT + TVA ≠ TTC : signalées, non corrigées. Le chiffre d&apos;affaires retenu reste le montant HT ; corrige la source si besoin.</p>
      <ul className="desc">{anomalies.map((a) => <li key={a.line}>Ligne {a.line}, facture {a.number} : {a.detail}</li>)}</ul>
      {count > anomalies.length ? <p className="desc">{count - anomalies.length} autre(s) non listée(s).</p> : null}
    </>
  );
}
