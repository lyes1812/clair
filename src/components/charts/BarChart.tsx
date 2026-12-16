"use client";
import { useEffect, useId, useMemo, useState } from "react";
import { barDomain, barLayout, niceTicks, type Bar } from "./scale";
import { colorOf, Frame, Legend, monotonePath, NdPattern, onColor, TipBox, useRoving, useWidth, type ChartSeries, type Tip } from "./shared";
import { axisLabelWidth, axisTexts, chartUnitText, unitFormat, type UnitName } from "./units";
import { useMoneyUnit } from "@/components/CurrencyPreference";
import { formatMoneyDisplay } from "@/lib/money-display";

export type BarChartProps = {
  testid: string;
  label: string; // résumé lu par les lecteurs d'écran
  title?: string;
  categories: string[]; // étiquettes courtes de l'axe (« janv. »)
  categoryTitles?: string[]; // intitulés complets des infobulles (« janvier 2026 »)
  series: ChartSeries[];
  unit: UnitName; // euros (centimes), ETP (dix-millièmes), nombre, pourcentage (points de base)
  mode?: "grouped" | "stacked"; // mode initial
  toggle?: boolean; // boutons « Empiler / Désempiler »
  height?: number;
  /** Empilé : total de chaque colonne écrit au-dessus, en k€. */
  stackTotals?: boolean;
  /** Séries tracées en ligne par-dessus les barres (budget, année précédente) ; un n.d. coupe la ligne. */
  overlay?: ChartSeries[];
  /** Pas d'étiquette de valeur dans les segments empilés (seul le total reste). */
  noSegmentLabels?: boolean;
  /** Lignes superposées lissées (interpolation monotone). */
  smooth?: boolean;
  note?: string;
};

const H_DEFAULT = 260;
const barRadius = (w: number, h: number) => Math.min(5, w / 3, h / 2);

// Un seul contour arrondi par pile et par signe : les segments restent jointifs, même si le dernier
// segment est absent ou masqué dans la légende. Le bord posé sur zéro reste droit.
function stackContours(bars: Bar[]) {
  const contours = new Map<string, { key: string; x: number; y: number; w: number; bottom: number; negative: boolean }>();
  for (const b of bars) {
    if (b.h === 0) continue;
    const key = `${b.cat}-${b.v < 0 ? "negative" : "positive"}`;
    const previous = contours.get(key);
    if (previous) {
      previous.y = Math.min(previous.y, b.y);
      previous.bottom = Math.max(previous.bottom, b.y + b.h);
    } else {
      contours.set(key, { key, x: b.x, y: b.y, w: b.w, bottom: b.y + b.h, negative: b.v < 0 });
    }
  }
  return [...contours.values()].map((contour) => {
    const h = contour.bottom - contour.y;
    const radius = barRadius(contour.w, h);
    // Prolonger le masque côté zéro place ses deux autres coins arrondis hors de la pile.
    return { ...contour, radius, y: contour.y - (contour.negative ? radius : 0), h: h + radius };
  });
}

// Barres groupées ou empilées, une catégorie par mois (ou par groupe). Une catégorie sans aucune valeur (n.d.) est une
// colonne hachurée avec sa raison ; une valeur absente d'une série n'est jamais dessinée comme zéro.
export function BarChart(p: BarChartProps) {
  const moneyUnit = useMoneyUnit();
  const uid = useId().replace(/:/g, "");
  const [ref, width] = useWidth();
  const [mode, setMode] = useState<"grouped" | "stacked">(p.mode ?? "grouped");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [tip, setTip] = useState<Tip | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  useEffect(() => { setTip(null); setFocus(null); }, [moneyUnit, mode, hidden]);
  const rov = useRoving(p.categories.length);
  const u = unitFormat(p.unit, moneyUnit);
  const axisFmt = u.axis;
  const labelFmt = u.label;
  const visible = useMemo(() => p.series.map((s, i) => ({ s, i })).filter(({ s }) => !hidden.has(s.key)), [p.series, hidden]);
  const nCat = p.categories.length;
  const values = visible.map(({ s }) => s.values);
  const dom = barDomain(values, nCat, mode);
  const overlay = (p.overlay ?? []).filter((s) => !hidden.has(s.key));
  const ovVals = overlay.flatMap((s) => s.values.filter((v): v is number => v !== null && v !== undefined));
  const domHi = Math.max(dom.hi, ...ovVals), domLo = Math.min(dom.lo, ...ovVals);
  const t = niceTicks(domLo, Math.max(domHi, domLo + u.minSpan), 5, u.integer);
  const H = p.height ?? H_DEFAULT;
  const left = axisLabelWidth(p.unit, t.ticks);
  const tickTexts = p.unit === "eur" ? axisTexts(t.ticks, axisFmt) : t.ticks.map(axisFmt);
  const right = 8;
  const top = 18;
  const rotate = (width - left - right) / Math.max(1, nCat) < 40;
  const bottom = rotate ? 46 : 26;
  const plotW = Math.max(40, width - left - right);
  const plotH = Math.max(60, H - top - bottom);
  const lay = barLayout({ series: values, categories: nCat, mode, plotW, plotH, yMin: t.min, yMax: t.max });
  const contours = mode === "stacked" ? stackContours(lay.bars) : [];
  const ndCat = (c: number) => p.series.every((s) => s.values[c] === null || s.values[c] === undefined);
  const catTitle = (c: number) => p.categoryTitles?.[c] ?? p.categories[c];
  const tipFor = (c: number): Tip => {
    const rows = [...p.series, ...(p.overlay ?? [])].map((s, i) => {
      const v = s.values[c];
      return v === null || v === undefined ? { color: colorOf(i, s.color), name: s.name, value: `n.d.${s.reasons?.[c] ? ` — ${s.reasons[c]}` : ""}`, nd: true } : { color: colorOf(i, s.color), name: s.name, value: u.fmt(v) };
    });
    const known = visible.map(({ s }) => s.values[c]).filter((v): v is number => v !== null && v !== undefined);
    const foot = mode === "stacked" && known.length > 1 ? `Total affiché : ${u.fmt(known.reduce((a, b) => a + b, 0))}` : undefined;
    return { x: left + c * lay.band + lay.band / 2, y: top, title: catTitle(c), rows, foot };
  };
  // Étiquette de barre : seulement si le texte tient dans la largeur de la barre (≈ 6,2 px par caractère à 10 px).
  const textW = lay.bars.reduce((m, b) => Math.max(m, labelFmt(b.v).length), 0) * 6.2 + 4;
  const labelBars = lay.barW >= textW && (mode === "grouped" ? visible.length <= 4 : !p.noSegmentLabels);
  const toggleHidden = (key: string) => setHidden((h) => { const n = new Set(h); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const aria = (c: number) => `${catTitle(c)} : ${p.series.map((s) => `${s.name} ${s.values[c] === null || s.values[c] === undefined ? `n.d.${s.reasons?.[c] ? ` (${s.reasons[c]})` : ""}` : u.fmt(s.values[c] as number)}`).join(", ")}`;
  return (
    <Frame
      testid={p.testid}
      title={p.title ? chartUnitText(p.title, p.unit, moneyUnit) : undefined}
      tools={p.toggle && p.series.length > 1 ? (
        <div className="seg" role="group" aria-label="Mode d'affichage">
          <button type="button" className="btn small" aria-pressed={mode === "stacked"} onClick={() => setMode("stacked")}>Empiler</button>
          <button type="button" className="btn small" aria-pressed={mode === "grouped"} onClick={() => setMode("grouped")}>Désempiler</button>
        </div>
      ) : undefined}
      legend={<Legend items={[...p.series, ...(p.overlay ?? [])].map((s, i) => ({ key: s.key, name: s.name, color: colorOf(i, s.color), dashed: s.dashed }))} hidden={hidden} onToggle={p.series.length + (p.overlay?.length ?? 0) > 1 ? toggleHidden : undefined} />}
      note={p.note}
    >
      <div ref={ref} className="chart-plot" onMouseLeave={() => { setTip(null); setFocus(null); }}>
        <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} role="group" aria-label={chartUnitText(p.label, p.unit, moneyUnit)}>
          <defs>
            <NdPattern id={`nd-${uid}`} />
            {contours.map((contour) => (
              <clipPath key={contour.key} id={`stack-${uid}-${contour.key}`} clipPathUnits="userSpaceOnUse">
                <rect x={contour.x} y={contour.y} width={contour.w} height={contour.h} rx={contour.radius} />
              </clipPath>
            ))}
          </defs>
          <g transform={`translate(${left},${top})`}>
            {focus !== null && <rect className="selection-band" x={focus * lay.band} y={0} width={lay.band} height={plotH} rx={6} />}
            {t.ticks.map((v, index) => (
              <g key={v}>
                <line x1={0} x2={plotW} y1={lay.y(v)} y2={lay.y(v)} className={v === 0 ? "axis" : "grid"} />
                <text x={-8} y={lay.y(v)} textAnchor="end" dominantBaseline="middle" className="tick">{tickTexts[index]}</text>
              </g>
            ))}
            {Array.from({ length: nCat }, (_, c) => {
              const cx = c * lay.band + lay.band / 2;
              return (
                <text key={c} className="tick cat" textAnchor={rotate ? "end" : "middle"} transform={rotate ? `translate(${cx + 4},${plotH + 14}) rotate(-45)` : `translate(${cx},${plotH + 16})`}>{p.categories[c]}</text>
              );
            })}
            {Array.from({ length: nCat }, (_, c) => ndCat(c) && (
              <g key={`nd${c}`}>
                <rect x={c * lay.band + (lay.band - lay.barW) / 2} y={plotH - Math.min(28, plotH / 3)} width={Math.max(6, lay.barW)} height={Math.min(28, plotH / 3)} fill={`url(#nd-${uid})`} stroke="var(--line)" />
                {lay.barW >= 22 && <text x={c * lay.band + lay.band / 2} y={plotH - Math.min(28, plotH / 3) - 4} textAnchor="middle" className="tick nd">n.d.</text>}
              </g>
            ))}
            {lay.bars.map((b) => {
              const { s, i } = visible[b.ser];
              return <rect key={`${b.cat}-${b.ser}`} className="chart-bar" x={b.x} y={b.y} width={b.w} height={b.h} fill={colorOf(i, s.color)} rx={mode === "grouped" ? barRadius(b.w, b.h) : 0} clipPath={mode === "stacked" && b.h > 0 ? `url(#stack-${uid}-${b.cat}-${b.v < 0 ? "negative" : "positive"})` : undefined} opacity={focus !== null && focus !== b.cat ? 0.55 : 1} />;
            })}
            {labelBars && lay.bars.map((b) => (mode === "grouped" || b.h >= 14) && b.v !== 0 ? (
              <text key={`l${b.cat}-${b.ser}`} x={b.x + b.w / 2} y={mode === "grouped" ? (b.v >= 0 ? b.y - 4 : b.y + b.h + 11) : b.y + b.h / 2} textAnchor="middle" dominantBaseline={mode === "grouped" ? undefined : "middle"} className="val" style={mode === "grouped" ? undefined : { fill: onColor(colorOf(visible[b.ser].i, visible[b.ser].s.color)) }}>{labelFmt(b.v)}</text>
            ) : null)}
            {p.stackTotals && mode === "stacked" && Array.from({ length: nCat }, (_, c) => {
              const col = lay.bars.filter((b) => b.cat === c);
              if (!col.length) return null;
              const total = col.reduce((t, b) => t + b.v, 0);
              const y = Math.min(...col.map((b) => b.y));
              return <text key={`t${c}`} x={c * lay.band + lay.band / 2} y={y - 4} textAnchor="middle" className="val stack-total">{formatMoneyDisplay(total, "keur")}</text>;
            })}
            {overlay.map((s) => {
              const idx = p.series.length + (p.overlay ?? []).indexOf(s);
              const pts = s.values.map((v, c) => (v === null || v === undefined ? null : `${c * lay.band + lay.band / 2},${lay.y(v)}`));
              const segs: string[][] = [[]];
              pts.forEach((pt) => (pt === null ? segs.push([]) : segs[segs.length - 1].push(pt)));
              const color = colorOf(idx, s.color);
              return <g key={`ov-${s.key}`} className="chart-overlay" data-series={s.key}>
                {segs.filter((g) => g.length > 1).map((g, k) => p.smooth
                  ? <path key={k} d={monotonePath(g.map((pt) => ({ x: Number(pt.split(",")[0]), y: Number(pt.split(",")[1]) })))} fill="none" stroke={color} strokeWidth={2} strokeDasharray={s.dashed ? "5 4" : undefined} />
                  : <polyline key={k} points={g.join(" ")} fill="none" stroke={color} strokeWidth={2} strokeDasharray={s.dashed ? "5 4" : undefined} />)}
                {pts.map((pt, c) => (pt ? <circle key={c} cx={Number(pt.split(",")[0])} cy={Number(pt.split(",")[1])} r={3} fill={s.dashed ? "var(--surface, #fff)" : color} stroke={color} strokeWidth={1.5} /> : null))}
              </g>;
            })}
            {Array.from({ length: nCat }, (_, c) => (
              <rect key={`hit${c}`} x={c * lay.band} y={-top} width={lay.band} height={plotH + top + bottom - 4} fill="transparent" tabIndex={rov.tab(c)} onKeyDown={rov.onKeyDown} aria-label={aria(c)} className="hit"
                onMouseEnter={() => { setTip(tipFor(c)); setFocus(c); }} onMouseMove={() => setTip(tipFor(c))} onMouseLeave={() => setFocus(null)}
                onPointerDown={(event) => { if (event.pointerType === "touch") { setTip(tipFor(c)); setFocus(c); } }}
                onFocus={() => { setTip(tipFor(c)); setFocus(c); }} onBlur={() => { setTip(null); setFocus(null); }} />
            ))}
          </g>
        </svg>
        <TipBox tip={tip} width={width} />
      </div>
    </Frame>
  );
}
