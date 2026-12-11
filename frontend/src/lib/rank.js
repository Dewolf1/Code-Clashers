const RANKS = [
  { label: "Bronze", min: 0, icon: "🥉" },
  { label: "Silver", min: 1200, icon: "🥈" },
  { label: "Gold", min: 1350, icon: "🥇" },
  { label: "Platinum", min: 1450, icon: "⚡" },
  { label: "Diamond", min: 1550, icon: "💎" },
  { label: "Champion", min: 1650, icon: "👑" },
];

export function rankProgress(elo, floor = 100) {
  const index = Math.max(0, RANKS.findLastIndex((rank) => elo >= rank.min));
  const rank = RANKS[index];
  const next = RANKS[index + 1] || null;
  const key = rank.label.toLowerCase();
  const start = Math.max(floor, rank.min);
  const span = next ? next.min - start : 0;
  const percent = span > 0 ? Math.max(0, Math.min(100, Math.round((elo - start) / span * 100))) : 100;
  return { ...rank, next, percent, key, color: `var(--tier-${key})`, badge: `badge-tier-${key}` };
}

export function signedRating(value) {
  return value > 0 ? `+${value}` : String(value);
}

export function competitiveDate(value) {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" }).format(date)
    : null;
}
