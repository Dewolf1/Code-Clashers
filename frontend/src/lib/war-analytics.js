import { battleActivity } from "./battle";

function improves(hit, best) {
  return hit.stars_earned > (best?.stars_earned ?? 0) ||
    (hit.stars_earned === (best?.stars_earned ?? 0) && hit.destruction_pct > (best?.destruction_pct ?? 0));
}

export function warAnalytics(war) {
  const seen = new Set();
  const hits = [];
  const winners = new Map();
  const undatedBases = new Set();
  const totals = { a:0, b:0 };
  const damage = { a:0, b:0 };
  let duplicates = 0;
  // Keep original indices for replay links and retain the first exact tie, as the scorer does.
  for (const event of battleActivity({...war, spells:[]})) {
    const id = event.data.submission_id;
    if (id && seen.has(id)) { duplicates++; continue; }
    seen.add(id);
    const side = event.clan === war.clan_a_id ? "a" : event.clan === war.clan_b_id ? "b" : null;
    if (!side) continue;
    const key = side + "-" + event.data.target_position;
    const hit = {...event, side, key, credit:0};
    if (improves(hit.data, winners.get(key)?.data)) winners.set(key, hit);
    if (hit.at === null) undatedBases.add(key);
    hits.push(hit);
  }
  for (const hit of winners.values()) {
    hit.credit = hit.data.stars_earned;
    totals[hit.side] += hit.credit;
    damage[hit.side] += hit.data.destruction_pct;
  }
  const ordered = hits.filter(hit => hit.at !== null).sort((a,b) => a.at - b.at);
  const running = { a:0, b:0 };
  const best = new Map();
  const visited = new Set();
  for (const hit of ordered) {
    const old = best.get(hit.key);
    const improved = improves(hit.data, old);
    const gain = improved ? hit.data.stars_earned - (old?.stars_earned ?? 0) : 0;
    running[hit.side] += gain;
    if (improved) best.set(hit.key, hit.data);
    hit.gain = Number.isFinite(hit.data.war_stars_added) ? hit.data.war_stars_added :
      undatedBases.has(hit.key) ? null : gain;
    hit.repeatHold = !undatedBases.has(hit.key) && visited.has(hit.key) && !improved;
    visited.add(hit.key);
    hit.score = {...running};
  }
  const undated = hits.filter(hit => hit.at === null);
  const destruction = Object.fromEntries(Object.entries(damage).map(([side,sum]) =>
    [side, war.war_size > 0 ? Number((sum / war.war_size).toFixed(2)) : null]));
  return { destruction, hits:[...ordered, ...undated], ordered, totals, duplicates, undated:undated.length };
}
