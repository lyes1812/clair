"use client";
// Graphiques de la Synthèse du CA : anneau à deux niveaux, flux (Sankey), treemap et Pareto.
// Montants en centimes ; une valeur inconnue (null) n'est jamais dessinée : elle est listée « n.d. » sous le graphique.
import { useMoneyUnit } from "@/components/CurrencyPreference";
import { arcPath } from "./scale";
import { monotonePath, useWidth } from "./shared";
import { unitFormat } from "./units";

const pct = (v: number, d = 1) => `${(v * 100).toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d })} %`;

export type RingPart = { key: string; name: string; value: number | null; color: string };
export type NestedDonutProps = { testid: string; label: string; inner: RingPart[]; outer: RingPart[]; centerLabel: string };

export function NestedDonut(p: NestedDonutProps) {
  const u = unitFormat("eur", useMoneyUnit());
  const size = 220;
  const c = size / 2;
  const ring = (parts: RingPart[], r0: number, r1: number) => {
    const known = parts.filter((x): x is RingPart & { value: number } => x.value !== null && x.value > 0);
    const total = known.reduce((t, x) => t + x.value, 0);
    let a = 0;
    return { total, arcs: known.map((x) => { const a0 = a; a += (x.value / total) * Math.PI * 2; return { ...x, a0, a1: a, d: arcPath(c, c, r1, r0, a0, a) }; }) };
  };
  const outer = ring(p.outer, 78, 104);
  const inner = ring(p.inner, 52, 76);
  const nd = [...p.inner, ...p.outer].filter((x) => x.value === null);
  return <figure className="chart nested-donut" data-testid={p.testid}>
    <svg width="100%" viewBox={`0 0 ${size} ${size}`} style={{ maxWidth: size, display: "block", margin: "0 auto" }} role="img" aria-label={p.label}>
      {inner.arcs.map((x) => <path key={x.key} d={x.d} fill={x.color} fillOpacity={0.85} stroke="#fff" strokeWidth={1.5}><title>{`${x.name} : ${u.fmt(x.value)} (${pct(x.value / inner.total)})`}</title></path>)}
      {outer.arcs.map((x) => <path key={x.key} d={x.d} fill={x.color} stroke="#fff" strokeWidth={1.5}><title>{`${x.name} : ${u.fmt(x.value)} (${pct(x.value / outer.total)})`}</title></path>)}
      <text x={c} y={c - 8} textAnchor="middle" className="tick">{p.centerLabel}</text>
      <text x={c} y={c + 14} textAnchor="middle" className="donut-total">{outer.total ? u.label(outer.total) : "n.d."}</text>
    </svg>
    <ul className="nested-donut-legend">{p.outer.map((x) => <li key={x.key}><i className="dot" style={{ background: x.color }} aria-hidden="true" /><span>{x.name}</span><b>{x.value === null ? "n.d." : u.label(x.value)}</b></li>)}</ul>
    {nd.length ? <p className="nd">n.d. : {nd.map((x) => x.name).join(", ")}</p> : null}
  </figure>;
}

export type SankeyNode = { key: string; name: string; sub?: string };
export type SankeyProps = { testid: string; label: string; sources: (SankeyNode & { color: string })[]; poles: (SankeyNode & { color: string; value: number; from: string })[]; target: SankeyNode };

// Flux à trois colonnes : sources (volume d'affaires, hors volume) → pôles → CA HT. L'épaisseur d'un flux est le CA HT du pôle.
export function Sankey(p: SankeyProps) {
  const [ref, width] = useWidth(420);
  const H = 260;
  const W = Math.max(280, width);
  const nodeW = 10, gap = 10, top = 34, bottom = 8, srcGap = 24;
  const total = p.poles.reduce((t, x) => t + x.value, 0);
  const avail = H - top - bottom - gap * Math.max(0, p.poles.length - 1) - srcGap * Math.max(0, new Set(p.poles.map((x) => x.from)).size - 1);
  const k = total > 0 ? avail / total : 0;
  const xs = [8, W / 2 - nodeW / 2, W - 8 - nodeW];
  let y = top;
  const poles = p.poles.map((x) => { const h = Math.max(2, x.value * k); const n = { ...x, y, h }; y += h + gap; return n; });
  const used = p.sources.filter((s) => poles.some((x) => x.from === s.key));
  const srcTotals = used.map((s) => poles.filter((x) => x.from === s.key));
  let sy = top;
  const sources = used.map((s, i) => { const h = srcTotals[i].reduce((t, x) => t + x.h, 0) + gap * Math.max(0, srcTotals[i].length - 1); const n = { ...s, y: sy, h }; sy += h + srcGap; return n; });
  const tH = total * k;
  const ty = top + (H - top - bottom - tH) / 2;
  const band = (x0: number, y0: number, x1: number, y1: number, h: number) => { const mx = (x0 + x1) / 2; return `M ${x0} ${y0} C ${mx} ${y0} ${mx} ${y1} ${x1} ${y1} L ${x1} ${y1 + h} C ${mx} ${y1 + h} ${mx} ${y0 + h} ${x0} ${y0 + h} Z`; };
  const srcCursor = new Map(sources.map((s) => [s.key, s.y]));
  let tc = ty;
  return <figure className="chart sankey" data-testid={p.testid}>
    <div ref={ref} className="chart-plot">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={p.label}>
        {poles.map((x) => { const s0 = srcCursor.get(x.from) ?? top; srcCursor.set(x.from, s0 + x.h + gap); const t0 = tc; tc += x.h;
          return <g key={x.key}>
            <path d={band(xs[0] + nodeW, s0, xs[1], x.y, x.h)} fill={x.color} fillOpacity={0.22}><title>{`${x.name} : ${x.sub ?? ""}`}</title></path>
            <path d={band(xs[1] + nodeW, x.y, xs[2], t0, x.h)} fill={x.color} fillOpacity={0.32}><title>{`${x.name} → ${p.target.name} : ${x.sub ?? ""}`}</title></path>
            <rect x={xs[1]} y={x.y} width={nodeW} height={x.h} fill={x.color} rx={2} />
            <text x={xs[1] + nodeW + 6} y={x.y + Math.min(x.h / 2, 14)} className="val" dominantBaseline="middle">{x.name}</text>
            {x.sub && x.h > 24 ? <text x={xs[1] + nodeW + 6} y={x.y + Math.min(x.h / 2, 14) + 13} className="tick" dominantBaseline="middle">{x.sub}</text> : null}
          </g>; })}
        {sources.map((s) => <g key={s.key}><rect x={xs[0]} y={s.y} width={nodeW} height={Math.max(2, s.h)} fill={s.color} rx={2} />
          <text x={xs[0] + 2} y={s.y - 6} className="tick">{s.name}{s.sub ? ` · ${s.sub}` : ""}</text></g>)}
        <rect x={xs[2]} y={ty} width={nodeW} height={tH} fill="#0F172A" rx={2} />
        <text x={xs[2] + nodeW} y={Math.min(ty, top) - 20} textAnchor="end" className="tick">{p.target.name}{p.target.sub ? ` ${p.target.sub}` : ""}</text>
      </svg>
    </div>
  </figure>;
}

export type TreeItem = { key: string; name: string; value: number; color: string };
type Rect = { x: number; y: number; w: number; h: number };
// Partition binaire équilibrée : coupe la liste triée là où les deux moitiés pèsent le plus pareil, selon le grand côté.
function partition(items: TreeItem[], r: Rect, out: (TreeItem & Rect)[]) {
  if (!items.length) return;
  if (items.length === 1) { out.push({ ...items[0], ...r }); return; }
  const total = items.reduce((t, x) => t + x.value, 0);
  let acc = 0, cut = 1;
  for (let i = 0; i < items.length - 1; i++) { acc += items[i].value; cut = i + 1; if (acc >= total / 2) break; }
  const a = items.slice(0, cut), b = items.slice(cut);
  const share = a.reduce((t, x) => t + x.value, 0) / total;
  if (r.w >= r.h) { partition(a, { ...r, w: r.w * share }, out); partition(b, { ...r, x: r.x + r.w * share, w: r.w * (1 - share) }, out); }
  else { partition(a, { ...r, h: r.h * share }, out); partition(b, { ...r, y: r.y + r.h * share, h: r.h * (1 - share) }, out); }
}
export function Treemap({ testid, label, groups, height = 300 }: { testid: string; label: string; groups: { key: string; name: string; items: TreeItem[] }[]; height?: number }) {
  const u = unitFormat("eur", useMoneyUnit());
  const [ref, width] = useWidth(520);
  const W = Math.max(240, width);
  const gTotals = groups.map((g) => g.items.reduce((t, x) => t + Math.max(0, x.value), 0));
  const all = gTotals.reduce((t, x) => t + x, 0);
  const cells: (TreeItem & Rect)[] = [];
  let gx = 0;
  groups.forEach((g, i) => { const w = all ? (gTotals[i] / all) * W : 0; partition([...g.items].filter((x) => x.value > 0).sort((a, b) => b.value - a.value), { x: gx, y: 0, w, h: height }, cells); gx += w; });
  return <figure className="chart treemap" data-testid={testid}>
    <div ref={ref} className="chart-plot">
      <svg width={W} height={height} viewBox={`0 0 ${W} ${height}`} role="img" aria-label={label}>
        {cells.map((c) => <g key={c.key}>
          <rect x={c.x + 1} y={c.y + 1} width={Math.max(0, c.w - 2)} height={Math.max(0, c.h - 2)} rx={4} fill={c.color}><title>{`${c.name} : ${u.fmt(c.value)}`}</title></rect>
          {c.w > 60 && c.h > 30 ? <><text x={c.x + 8} y={c.y + 16} className="treemap-name">{c.name.length > c.w / 7 ? `${c.name.slice(0, Math.max(3, Math.floor(c.w / 7) - 1))}…` : c.name}</text>
            <text x={c.x + 8} y={c.y + 29} className="treemap-value">{u.fmt(c.value)}</text></> : null}
        </g>)}
      </svg>
    </div>
  </figure>;
}

// Pareto : barres (CA HT par client, décroissant) et courbe du pourcentage cumulé (axe de droite, 0-100 %).
export function Pareto({ testid, label, rows, color, lineColor }: { testid: string; label: string; rows: { name: string; value: number }[]; color: string; lineColor: string }) {
  const u = unitFormat("eur", useMoneyUnit());
  const [ref, width] = useWidth(520);
  const W = Math.max(280, width), H = 300, left = 52, right = 40, top = 18, bottom = 70;
  const pw = W - left - right, ph = H - top - bottom;
  const max = Math.max(1, ...rows.map((r) => r.value));
  const total = rows.reduce((t, r) => t + r.value, 0);
  const step = pw / Math.max(1, rows.length);
  const bw = Math.min(28, step * 0.55);
  const Y = (v: number) => top + ph - (v / max) * ph;
  let acc = 0;
  const cum = rows.map((r) => (acc += r.value) / (total || 1));
  const pts = cum.map((c, i) => ({ x: left + step * i + step / 2, y: top + ph - c * ph }));
  return <figure className="chart pareto" data-testid={testid}>
    <div ref={ref} className="chart-plot">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => <g key={f}><line x1={left} x2={left + pw} y1={top + ph - f * ph} y2={top + ph - f * ph} className={f ? "grid" : "axis"} />
          <text x={left - 6} y={top + ph - f * ph} textAnchor="end" dominantBaseline="middle" className="tick">{u.axis(Math.round(max * f))}</text>
          <text x={left + pw + 6} y={top + ph - f * ph} dominantBaseline="middle" className="tick" fill={lineColor}>{pct(f, 0)}</text></g>)}
        {rows.map((r, i) => <g key={r.name}>
          <rect x={left + step * i + (step - bw) / 2} y={Y(r.value)} width={bw} height={top + ph - Y(r.value)} rx={4} fill={color}><title>{`${r.name} : ${u.fmt(r.value)} · cumul ${pct(cum[i])}`}</title></rect>
          <text x={left + step * i + step / 2} y={Y(r.value) - 4} textAnchor="middle" className="val">{u.label(r.value)}</text>
          <text className="tick cat" textAnchor="end" transform={`translate(${left + step * i + step / 2 + 4},${top + ph + 12}) rotate(-35)`}>{r.name.length > 16 ? `${r.name.slice(0, 15)}…` : r.name}</text>
        </g>)}
        <path d={monotonePath(pts)} fill="none" stroke={lineColor} strokeWidth={2.2} />
        {pts.map((pt, i) => <circle key={i} cx={pt.x} cy={pt.y} r={3} fill="#fff" stroke={lineColor} strokeWidth={1.5} />)}
      </svg>
    </div>
  </figure>;
}
