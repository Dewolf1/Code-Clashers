import { Shield } from "lucide-react";
import { rankProgress, signedRating } from "@/lib/rank";

export function RankCrest({ name, elo, large = false }) {
  const tier = rankProgress(elo);
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  return <span className={`rank-crest${large ? " rank-crest--large" : ""}`} style={{ "--rank-tone": tier.color }} aria-hidden="true">
    <Shield strokeWidth={1.3} /><b>{initials}</b>
  </span>;
}

export function RankBadge({ elo }) {
  const tier = rankProgress(elo);
  return <span className="rank-badge" style={{ "--rank-tone": tier.color }}>{tier.label}</span>;
}

export function RatingDelta({ value }) {
  return typeof value === "number"
    ? <span className="rank-delta" data-direction={Math.sign(value)} title="ELO change">{signedRating(value)}</span>
    : <span className="battle-muted" aria-label="No rating change recorded">—</span>;
}
