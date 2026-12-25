import { activeAttackers, attacksLeft, bestAttack, reservationAt } from "./battle";

// Match the highest-value distinct bases to available attempts. Reassign a flexible
// earlier match when a later target specifically needs its assigned warrior.
export function clutchRoute(war, side, uids, now) {
  const clan = war[`clan_${side}_id`];
  const ongoing = (war.active_attacks || []).filter(a => a.attacker_clan_id === clan && a.expires_at * 1000 > now);
  const slots = [...new Set(uids)].flatMap(uid => Array.from({ length: ongoing.some(a => a.attacker_uid === uid)
    ? Math.min(1, attacksLeft(war, uid)) : attacksLeft(war, uid) }, () => uid));
  const options = war.problems.filter(b => b.assigned_to_clan !== clan).map(base => {
    const best = bestAttack(base, war);
    const live = activeAttackers(war, base, now);
    const owner = reservationAt(base, now)?.uid || base.assigned_warrior_uid;
    const eligible = uid => live.length ? live.some(a => a.attacker_uid === uid)
      : base.battle_order !== "Hold" && (!owner || owner === uid) && !ongoing.some(a => a.attacker_uid === uid);
    return { base, live: Boolean(live.length), stars: 3 - (best?.stars_earned ?? 0),
      damage: 100 - (best?.destruction_pct ?? 0), eligible };
  }).filter(o => o.stars || o.damage).sort((a,b) => b.stars-a.stars || b.damage-a.damage ||
    Number(b.base.battle_order === "Priority")-Number(a.base.battle_order === "Priority") ||
    a.base.slot_position-b.base.slot_position);
  const matched = new Map();
  function place(option, seen) {
    for (let i = 0; i < slots.length; i++) {
      if (seen.has(i) || !option.eligible(slots[i])) continue;
      seen.add(i);
      if (!matched.has(i) || place(matched.get(i), seen)) {
        matched.set(i, option);
        return true;
      }
    }
    return false;
  }
  const route = [];
  const rival = side === "a" ? "b" : "a";
  let margin = war[`clan_${side}_stars`] - war[`clan_${rival}_stars`];
  const enemyDamage = war[`clan_${rival}_destruction`];
  let sum = war.problems.filter(b => b.assigned_to_clan !== clan)
    .reduce((total,b) => total + (bestAttack(b, war)?.destruction_pct || 0), 0);
  const ahead = margin > 0 || (margin === 0 && war[`clan_${side}_destruction`] > enemyDamage);
  let wins = ahead;
  for (const option of options) {
    if (!place(option, new Set())) continue;
    route.push(option);
    margin += option.stars;
    sum += option.damage;
    wins = margin > 0 || (margin === 0 && Number((sum / war.war_size).toFixed(2)) > enemyDamage);
    if (wins) break;
  }
  const owners = new Map([...matched].map(([i,option]) => [option,slots[i]]));
  return { ahead, wins, route: route.map(o => ({ ...o, uid: owners.get(o) })) };
}
