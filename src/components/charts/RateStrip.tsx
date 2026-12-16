"use client";
import { useState } from "react";
import { niceTicks } from "./scale";
import { unitFormat } from "./units";
import { colorOf, Frame, TipBox, useWidth, type Tip } from "./shared";

export type StripPoint = { key: string; value: number; title: string; rows: { name: string; value: string }[] };
export type StripRow = { key: string; name: string; points: StripPoint[]; median: number | null; q1: number | null; q3: number | null; weighted: number | null };
export type RateStripProps = { testid: string; label: string; title?: string; rows: StripRow[]; note?: string; /** Boîte à moustaches : boîte Q1-Q3 encadrée, moustaches jusqu'au min et au max des factures. */ boxplot?: boolean; colors?: string[] };

const R = 4; // rayon d'un point (≥ 8 px de diamètre)
const GAP = 1.5;

// Empilement en essaim : chaque point prend la position verticale libre la plus proche de l'axe, sans chevaucher ses voisins
// (pas de tirage aléatoire : le même fichier donne toujours le même dessin). Au-delà de la hauteur disponible, les points se
// superposent (opacité) plutôt que de disparaître.
export function swarm(xs: number[], maxOffset: number): number[] {
  const order = xs.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x || a.i - b.i);
  const placed: { x: number; y: number }[] = [];
  const out = new Array<number>(xs.length).fill(0);
  const d = 2 * R + GAP;
  for (const { x, i } of order) {
    const near = placed.filter((p) => Math.abs(p.x - x) < d);
    let y = 0;
    for (let k = 0; k < 400; k++) {
      const cand = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (d / 2);
      if (Math.abs(cand) > maxOffset) { y = 0; break; }
      if (near.every((p) => Math.hypot(p.x - x, p.y - cand) >= d)) { y = cand; break; }
    }
    placed.push({ x, y });
    out[i] = y;
  }
  return out;
}

// Répartition de taux par ligne (petits multiples) : un point par facture, bande interquartile, médiane marquée.
// Chaque ligne a son propre axe (les ordres de grandeur diffèrent) ; l'axe part toujours de zéro.
export function RateStrip(p: RateStripProps) {
  const [ref, width] = useWidth();
  const [tip, setTip] = useState<Tip | null>(null);
  const [hot, setHot] = useState<string | null>(null);
  const u = unitFormat("bps");
  const left = 12;
  const right = 16;
  const plotW = Math.max(60, width - left - right);
  const rowH = 96;
  const head = 22;
  const axisH = 22;
  const block = head + rowH + axisH;
  const H = p.rows.length * block + 8;
  return (
    <Frame testid={p.testid} title={p.title} note={p.note}>
      <div ref={ref} className="chart-plot" onMouseLeave={() => { setTip(null); setHot(null); }}>
        <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} role="group" aria-label={p.label}>
          {p.rows.map((row, ri) => {
            const color = p.colors?.[ri] ?? colorOf(ri === 0 ? 0 : 3);
            const max = Math.max(1, ...row.points.map((pt) => pt.value));
            const t = niceTicks(0, max, 5);
            const X = (v: number) => left + (v / (t.max || 1)) * plotW;
            const top = ri * block;
            const mid = top + head + rowH / 2;
            const ys = swarm(row.points.map((pt) => X(pt.value)), rowH / 2 - R - 2);
            const summary = `${row.name} : ${row.points.length} facture(s), médiane ${row.median === null ? "n.d." : u.fmt(row.median)}, quartiles ${row.q1 === null ? "n.d." : u.fmt(row.q1)} à ${row.q3 === null ? "n.d." : u.fmt(row.q3)}, taux pondéré ${row.weighted === null ? "n.d." : u.fmt(row.weighted)}`;
            return (
              <g key={row.key} role="img" aria-label={summary}>
                <text x={left} y={top + 14} className="val">{row.name}</text>
                <text x={left + plotW} y={top + 14} textAnchor="end" className="tick">{row.points.length} facture(s) · médiane {row.median === null ? "n.d." : u.fmt(row.median)}</text>
                {t.ticks.map((v) => (
                  <g key={v}>
                    <line x1={X(v)} x2={X(v)} y1={top + head} y2={top + head + rowH} className="grid" />
                    <text x={X(v)} y={top + head + rowH + 15} textAnchor="middle" className="tick">{u.axis(v)}</text>
                  </g>
                ))}
                {row.q1 !== null && row.q3 !== null && <rect x={X(row.q1)} y={top + head + (p.boxplot ? rowH / 4 : 4)} width={Math.max(2, X(row.q3) - X(row.q1))} height={p.boxplot ? rowH / 2 : rowH - 8} rx={p.boxplot ? 3 : 8} fill={color} fillOpacity={p.boxplot ? 0.18 : 0.08} data-box={p.boxplot ? "q1-q3" : undefined} />}
                {p.boxplot && row.points.length > 1 && (() => { const lo = Math.min(...row.points.map((pt) => pt.value)); const hi = Math.max(...row.points.map((pt) => pt.value)); return <g className="whiskers" stroke="#64748B" strokeWidth={1}>
                  <line x1={X(lo)} x2={X(hi)} y1={mid} y2={mid} />
                  <line x1={X(lo)} x2={X(lo)} y1={mid - 8} y2={mid + 8} />
                  <line x1={X(hi)} x2={X(hi)} y1={mid - 8} y2={mid + 8} />
                </g>; })()}
                <line x1={left} x2={left + plotW} y1={top + head + rowH} y2={top + head + rowH} className="axis" />
                {row.points.map((pt, i) => (
                  <circle key={pt.key} cx={X(pt.value)} cy={mid + ys[i]} r={hot === pt.key ? R + 1.5 : R} fill={color} fillOpacity={hot && hot !== pt.key ? 0.35 : 0.85} stroke="var(--surface, #fff)" strokeWidth={1.5}
                    onMouseEnter={() => { setHot(pt.key); setTip({ x: X(pt.value), y: Math.max(0, mid + ys[i] - 60), title: pt.title, rows: pt.rows }); }} />
                ))}
                {row.median !== null && <>
                  <line x1={X(row.median)} x2={X(row.median)} y1={top + head} y2={top + head + rowH} stroke="var(--chart-ink)" strokeWidth={2} />
                  <text x={X(row.median) + 6} y={top + head + 12} className="val">{u.label(row.median)}</text>
                </>}
              </g>
            );
          })}
        </svg>
        <TipBox tip={tip} width={width} />
      </div>
    </Frame>
  );
}
