export function battleSide(war, user) {
  const clan = war.war_id === "demo_war" ? war.clan_a_id : user?.clan_id;
  return clan === war.clan_a_id ? "a" : clan === war.clan_b_id ? "b" : null;
}

export function attacksLeft(war, uid) {
  return Math.max(0, (war.attacks_per_member ?? 2) - (war.attacks || []).filter((attack) => attack.attacker_uid === uid).length);
}

export function baseKey(base, war) {
  return `${base.assigned_to_clan === war.clan_a_id ? "a" : "b"}-${base.slot_position}`;
}

export function activeAttackers(war, base, now) {
  if (war?.status !== "battle" || !base) return [];
  const clan = opposingClan(war, base.assigned_to_clan);
  return (war.active_attacks || []).filter((entry) => entry.attacker_clan_id === clan &&
    entry.target_position === base.slot_position && entry.expires_at * 1000 > now);
}

export function bestAttack(base, war) {
  const attackingClan = opposingClan(war, base.assigned_to_clan);
  return (war.attacks || [])
    .filter((attack) => attack.attacker_clan_id === attackingClan && attack.target_position === base.slot_position)
    .reduce((best, attack) => !best || attack.stars_earned > best.stars_earned ||
      (attack.stars_earned === best.stars_earned && attack.destruction_pct > best.destruction_pct) ? attack : best, null);
}

export function battleMapUrl(warId, target, submission) {
  const query = new URLSearchParams();
  if (target) query.set("target", target);
  if (submission) query.set("report", submission);
  const search = query.toString();
  return `/wars/${encodeURIComponent(warId)}${search ? `?${search}` : ""}`;
}

export const WAR_SPELLS = {
  recon: { name: "Recon", description: "Reveal one defense trap on the selected enemy base." },
  time_warp: { name: "Time Warp", description: "Add 500 ms to the execution time limit for attacks on this base." },
  rage: { name: "Rage", description: "Raise the third-star runtime threshold by 25%." },
  freeze: { name: "Freeze", description: "Skip the first defense trap when your clan attacks this base." },
  defensive_wall: { name: "Defensive Wall", description: "Attackers must pass 60% of tests to earn the first star." },
};

export function spellsForBase(war, base) {
  return war.spells.filter((spell) => spell.target_slot === base.slot_position &&
    (spell.spell_type === "defensive_wall") === (spell.cast_by_clan === base.assigned_to_clan));
}

function opposingClan(war, clan) {
  return clan === war.clan_a_id ? war.clan_b_id : clan === war.clan_b_id ? war.clan_a_id : null;
}

export function attackingBase(war, attack) {
  return war.problems.find((base) => attack.target_position === base.slot_position &&
    opposingClan(war, attack.attacker_clan_id) === base.assigned_to_clan);
}

export function replayUrl(warId, eventId) {
  const path = `/wars/${encodeURIComponent(warId)}/replay`;
  return eventId ? `${path}?${new URLSearchParams({ event: eventId })}` : path;
}

export function battleActivity(war) {
  const bestByBase = new Map();
  const attacks = war.attacks.map((attack, index) => {
    const base = attackingBase(war, attack);
    const key = base && baseKey(base, war);
    const previous = bestByBase.get(key);
    const oldStars = previous?.stars_earned ?? 0;
    const oldDestruction = previous?.destruction_pct ?? 0;
    const improves = key && (attack.stars_earned > oldStars ||
      (attack.stars_earned === oldStars && attack.destruction_pct > oldDestruction));
    if (improves) bestByBase.set(key, attack);
    return {
      type: "attack",
      data: attack,
      id: attack.submission_id || `attack-${index}`,
      at: Date.parse(attack.submitted_at) || null,
      clan: attack.attacker_clan_id,
      base,
      title: attack.attacker_name || attack.attacker_uid,
      starsAdded: improves ? attack.stars_earned - oldStars : 0,
      destructionChange: improves ? Number((attack.destruction_pct - oldDestruction).toFixed(2)) : 0,
    };
  });
  const spells = war.spells.map((spell, index) => ({
    type: "spell",
    data: spell,
    id: spell.spell_id || `spell-${index}`,
    at: Date.parse(spell.created_at) || null,
    clan: spell.cast_by_clan,
    base: war.problems.find((base) => base.slot_position === spell.target_slot &&
      base.assigned_to_clan === (spell.spell_type === "defensive_wall" ? spell.cast_by_clan : opposingClan(war, spell.cast_by_clan))),
    title: WAR_SPELLS[spell.spell_type]?.name || "Spell",
  }));
  return [...attacks, ...spells];
}

export function replayFrame(war, events, step) {
  const frame = { ...war, attacks: [], spells: [] };
  for (const event of events.slice(0, step)) {
    if (event.type === "attack") frame.attacks.push(event.data);
    else frame.spells.push(event.data);
  }
  const score = {};
  for (const side of ["a", "b"]) {
    const clan = frame[`clan_${side}_id`];
    const best = new Map();
    for (const attack of frame.attacks) {
      if (attack.attacker_clan_id !== clan) continue;
      const previous = best.get(attack.target_position);
      if (!previous || attack.stars_earned > previous.stars_earned ||
          (attack.stars_earned === previous.stars_earned && attack.destruction_pct > previous.destruction_pct)) {
        best.set(attack.target_position, attack);
      }
    }
    const attacks = [...best.values()];
    score[side] = {
      stars: attacks.reduce((sum, attack) => sum + attack.stars_earned, 0),
      destruction: Math.round(attacks.reduce((sum, attack) => sum + attack.destruction_pct, 0) /
        Math.max(1, frame.war_size || best.size) * 100) / 100,
    };
  }
  return { frame, score };
}
