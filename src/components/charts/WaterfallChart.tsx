"use client";
import { useEffect, useState } from "react";
import { niceTicks } from "./scale";
import { axisLabelWidth, axisTexts, chartUnitText, unitFormat, type UnitName } from "./units";
import { useMoneyUnit } from "@/components/CurrencyPreference";
import { Frame, TipBox, useRoving, useWidth, type Tip } from "./shared";

export type WaterfallProps = {
  testid: string;
  label: string;
  title?: string;
  startLabel: string;
  endLabel: string;
  start: number;
  end: number;
  steps: { label: string; value: number }[];
  unit: UnitName;
  note?: string;
  // « cost » : les contributions sont des montants de coût : une hausse est une tendance négative (rouge), une baisse une tendance
  // positive (verte). « neutral » (défaut, effectifs et ETP) : hausse bleue, baisse grise, aucun jugement.
  // « gain » : montants de revenu : une hausse est verte, une baisse corail.
  trend?: "cost" | "neutral" | "gain";
};

// Cascade (pont) : départ, contributions signées, arrivée. Hausse pleine bleue, baisse en aplat gris, totaux en noir ; chaque
// barre porte sa valeur signée quand elle tient ; elle reste accessible dans l'infobulle et au clavier. La baisse n'est pas peinte en rouge : aucune
// règle métier ne dit qu'une baisse est « défavorable » (aplat gris à contour noir ; la hachure est réservée aux valeurs n.d.). L'axe est tronqué quand les contributions
// sont petites devant les totaux ; la troncature est écrite sous le graphique.
export function WaterfallChart(p: WaterfallProps) {
  const moneyUnit = useMoneyUnit();
  const cost = p.trend === "cost";
  const gain = p.trend === "gain";
  const upColor = cost ? "var(--bad)" : gain ? "var(--good)" : "var(--chart-1)";
  const downColor = cost ? "var(--good)" : gain ? "var(--bad)" : "var(--chart-5)";
  const flatDown = cost || gain;
  const [ref, width] = useWidth();
  const [tip, setTip] = useState<Tip | null>(null);
  useEffect(() => { setTip(null); }, [moneyUnit]);
  const [on, setOn] = useState<number | null>(null);
  const rov = useRoving(p.steps.length + 2);
  const u = unitFormat(p.unit, moneyUnit);
  const axisFmt = u.axis;
  const levels: number[] = [p.start];
  for (const s of p.steps) levels.push(levels.at(-1)! + s.value);
  const top = Math.max(1, p.start, p.end, ...levels);
  const bottom = Math.min(p.start, p.end, ...levels);
  const truncated = bottom > 0 && (top - bottom) / top < 0.3;
  const lo = truncated ? Math.max(0, bottom - (top - bottom) * 0.5) : Math.min(0, bottom);
  const t = niceTicks(lo, top + (top - lo) * 0.06, 5);
  const bars = [
    { label: p.startLabel, from: Math.max(t.min, 0) > 0 ? t.min : 0, to: p.start, kind: "total" as const, text: u.fmt(p.start), value: p.start },
    ...p.steps.map((s, i) => ({ label: s.label, from: levels[i], to: levels[i + 1], kind: (s.value >= 0 ? "up" : "down") as "up" | "down", text: u.signed(s.value), value: s.value })),
    { label: p.endLabel, from: Math.max(t.min, 0) > 0 ? t.min : 0, to: p.end, kind: "total" as const, text: u.fmt(p.end), value: p.end },
  ];
  const n = bars.length;
  const H = 280;
  const left = axisLabelWidth(p.unit, t.ticks);
  const tickTexts = p.unit === "eur" ? axisTexts(t.ticks, axisFmt) : t.ticks.map(axisFmt);
  const right = 10;
  const topM = 22;
  const narrow = (width - left - right) / n < 78;
  const bottomM = narrow ? 84 : 44;
  const plotW = Math.max(60, width - left - right);
  const plotH = H - topM - bottomM;
  const band = plotW / n;
  const barW = Math.min(64, band * 0.62);
  const Y = (v: number) => plotH - ((v - t.min) / (t.max - t.min || 1)) * plotH;
  // Bande étroite : libellés complets inclinés à -40° (jamais deux libellés qui se touchent) et valeurs en version courte.
  const short = (s: string) => {
    if (narrow) return s.length > 22 ? `${s.slice(0, 21)}…` : s;
    const max = Math.max(8, Math.floor(band / 5.4));
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
  };
  const valText = (v: number, signed: boolean) => {
    if (p.unit === "eur") return signed ? u.signed(v) : u.fmt(v);
    return `${signed && v > 0 ? "+" : ""}${narrow ? u.label(v) : u.fmt(v)}`;
  };
  const tipOf = (i: number): Tip => ({ x: left + i * band + band / 2, y: topM, title: bars[i].label, rows: [{ name: bars[i].kind === "total" ? "Valeur" : "Contribution", value: bars[i].text, strong: true }] });
  const note = [p.note, truncated ? `Axe tronqué : il commence à ${axisFmt(Math.round(t.min))}.` : null].filter(Boolean).join(" ");
  return (
    <Frame testid={p.testid} title={p.title ? chartUnitText(p.title, p.unit, moneyUnit) : undefined} note={note || undefined} legend={<ul className="chart-legend" aria-label="Légende"><li><span className="legend-btn static"><i className="swatch" style={{ background: "var(--chart-ink)" }} />Total</span></li><li><span className="legend-btn static"><i className="swatch" style={{ background: upColor }} />{cost ? "Hausse de coût" : "Hausse"}</span></li><li><span className="legend-btn static"><i className="swatch" style={flatDown ? { background: downColor } : { background: downColor, border: "1px solid var(--chart-ink)" }} />{cost ? "Baisse de coût" : "Baisse"}</span></li></ul>}>
      <div ref={ref} className="chart-plot" onMouseLeave={() => { setTip(null); setOn(null); }}>
        <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} role="group" aria-label={chartUnitText(p.label, p.unit, moneyUnit)}>
          <g transform={`translate(${left},${topM})`}>
            {t.ticks.map((v, index) => (
              <g key={v}>
                <line x1={0} x2={plotW} y1={Y(v)} y2={Y(v)} className={v === 0 ? "axis" : "grid"} />
                <text x={-8} y={Y(v)} textAnchor="end" dominantBaseline="middle" className="tick">{tickTexts[index]}</text>
              </g>
            ))}
            {on !== null && <rect x={on * band + 2} y={0} width={Math.max(0, band - 4)} height={plotH} rx={6} className="selection-band" aria-hidden="true" />}
            {bars.slice(0, -1).map((b, i) => (
              <line key={`c${i}`} x1={i * band + band / 2 + barW / 2} x2={(i + 1) * band + band / 2 - barW / 2} y1={Y(b.to)} y2={Y(b.to)} className="connector" />
            ))}
            {bars.map((b, i) => {
              const a = Y(Math.max(b.from, b.to));
              const h = Math.max(2, Math.abs(Y(b.from) - Y(b.to)));
              const x = i * band + (band - barW) / 2;
              const valueLabel = valText(b.value, b.kind !== "total");
              // Chaque valeur reste dans sa bande, avec 8 px de garde entre deux étiquettes.
              const labelFits = valueLabel.length * 6.2 + 8 <= band;
              return (
                <g key={`${b.label}-${i}`} opacity={on !== null && on !== i ? 0.55 : 1}>
                  <rect x={x} y={a} width={barW} height={h} fill={b.kind === "total" ? "var(--chart-ink)" : b.kind === "up" ? upColor : downColor} stroke={b.kind === "down" && !flatDown ? "var(--chart-ink)" : "none"} rx={Math.min(5, barW / 2, h / 2)} className="chart-bar" />
                  {labelFits && <text x={x + barW / 2} y={a - 5} textAnchor="middle" className="val">{valueLabel}</text>}
                  <text className="tick cat" textAnchor={narrow ? "end" : "middle"} transform={narrow ? `translate(${x + barW / 2 + 4},${plotH + 14}) rotate(-40)` : `translate(${x + barW / 2},${plotH + 16})`}>{short(b.label)}</text>
                  <rect x={i * band} y={-topM} width={band} height={plotH + topM + bottomM - 4} fill="transparent" tabIndex={rov.tab(i)} onKeyDown={rov.onKeyDown} className="hit" aria-label={`${b.label} : ${b.text}`}
                    onPointerDown={() => { setOn(i); setTip(tipOf(i)); }} onMouseEnter={() => { setOn(i); setTip(tipOf(i)); }} onFocus={() => { setOn(i); setTip(tipOf(i)); }} onBlur={() => { setOn(null); setTip(null); }} />
                </g>
              );
            })}
          </g>
        </svg>
        <TipBox tip={tip} width={width} />
      </div>
    </Frame>
  );
}
