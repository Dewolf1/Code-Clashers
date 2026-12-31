"use client";

import { useId, useState } from "react";
import { competitiveDate, signedRating } from "@/lib/rank";

export default function EloChart({ history }) {
  const gradient = useId();
  const [index, setIndex] = useState(null);
  if (!history.length) return null;

  const width = 660;
  const height = 230;
  const left = 52;
  const right = 19;
  const top = 14;
  const bottom = 24;
  const last = history.length - 1;
  const current = Math.min(index ?? last, last);
  const point = history[current];
  const ratings = history.map((snapshot) => snapshot.elo);
  const high = Math.ceil((Math.max(...ratings) + 8) / 10) * 10;
  const low = Math.floor((Math.min(...ratings) - 8) / 10) * 10;
  const x = (i) => left + i / Math.max(1, last) * (width - left - right);
  const y = (rating) => top + (high - rating) / (high - low) * (height - top - bottom);
  const points = history.map((snapshot, i) => `${x(i)},${y(snapshot.elo)}`).join(" ");
  const base = height - bottom;

  return <figure className="rank-chart">
    <figcaption><span>{competitiveDate(point.timestamp) || "Starting rating"}</span>
      <strong>{point.elo} ELO {Number.isFinite(point.delta) && <small data-direction={Math.sign(point.delta)}>{signedRating(point.delta)}</small>}</strong>
    </figcaption>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`ELO history from ${ratings[0]} to ${ratings[last]}`}>
      <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1" gradientUnits="objectBoundingBox">
        <stop offset="0%" stopColor="currentColor" stopOpacity=".26" /><stop offset="100%" stopColor="currentColor" stopOpacity="0" />
      </linearGradient></defs>
      {[high, Math.round((low + high) / 2), low].map((rating) => <g key={rating} className="rank-chart__axis">
        <text x={left - 8} y={y(rating) + 4} textAnchor="end">{rating}</text>
        <line x1={left} x2={width - right} y1={y(rating)} y2={y(rating)} />
      </g>)}
      <polygon points={`${left},${base} ${points} ${x(last)},${base}`} fill={`url(#${gradient})`} />
      <polyline points={points} className="rank-chart__line" />
      <line x1={x(current)} x2={x(current)} y1={top} y2={base} className="rank-chart__marker" />
      <circle cx={x(current)} cy={y(point.elo)} r="5.5" className="rank-chart__point" />
    </svg>
    <label>Explore rating history<input type="range" min={0} max={last} value={current}
      aria-valuetext={`${competitiveDate(point.timestamp) || "Starting rating"}, ${point.elo} ELO`}
      onChange={(event) => setIndex(Number(event.target.value))} /></label>
  </figure>;
}
