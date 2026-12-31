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

export function reservationAt(base, now) {
  const claim = base?.reservation;
  if (!claim || claim.expires_at * 1000 <= now) return null;
  const left = Math.ceil(claim.expires_at - now / 1000);
  const timer = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return { ...claim, label: `Reserved by ${claim.name} · ${timer}` };
}

export function activeAttackers(war, base, now) {
  if (war?.status !== "battle" || !base) return [];
  const clan = opposingClan(war, base.assigned_to_clan);
  return (war.active_attacks || []).filter((entry) => entry.attacker_clan_id === clan &&
    entry.target_position === base.slot_position && entry.expires_at * 1000 > now);
}

export function defenseAttempts(war, base) {
  const seen = new Set();
  return (war.attacks || []).filter(hit => {
    if (hit.attacker_clan_id !== opposingClan(war, base.assigned_to_clan) || hit.target_position !== base.slot_position) return false;
    if (hit.submission_id && seen.has(hit.submission_id)) return false;
    seen.add(hit.submission_id);
    return true;
  });
}

export function bestAttack(base, war) {
  const attackingClan = opposingClan(war, base.assigned_to_clan);
  return (war.attacks || [])
    .filter((attack) => attack.attacker_clan_id === attackingClan && attack.target_position === base.slot_position)
    .reduce((best, attack) => !best || attack.stars_earned > best.stars_earned ||
      (attack.stars_earned === best.stars_earned && attack.destruction_pct > best.destruction_pct) ? attack : best, null);
}

const difficultyRank = { easy: 0, medium: 1, hard: 2 };

export function recommendTargets(war, user, now) {
  const side = battleSide(war, user);
  if (!side || !user?.uid || war.status !== "battle") return [];
  const remaining = attacksLeft(war, user.uid);
  if (!remaining) return [];

  const enemy = side === "a" ? "b" : "a";
  const deficit = (war[`clan_${enemy}_stars`] ?? 0) - (war[`clan_${side}_stars`] ?? 0);
  const options = [];
  for (const base of war.problems) {
    if (base.assigned_to_clan !== war[`clan_${enemy}_id`] || base.battle_order === "Hold") continue;
    const mine = base.assigned_warrior_uid === user.uid;
    if (base.assigned_warrior_uid && !mine) continue;
    const claim = reservationAt(base, now);
    if (claim && claim.uid !== user.uid) continue;
    if (activeAttackers(war, base, now).some((attack) => attack.attacker_uid !== user.uid)) continue;

    const earned = bestAttack(base, war)?.stars_earned ?? 0;
    const available = 3 - earned;
    if (available <= 0) continue;
    const canLead = deficit >= 0 && available > deficit;
    const canTie = available === deficit;
    let reason;
    if (canLead) {
      const needed = earned + deficit + 1;
      reason = `Earn ${needed} ${needed === 1 ? "star" : "stars"} here to take the lead`;
    } else if (canTie) {
      reason = "Earn 3 stars to tie. Destruction decides.";
    } else if (deficit > 0) {
      reason = `A perfect hit cuts the gap to ${deficit - available}`;
    } else {
      reason = `A perfect hit extends the lead to ${available - deficit}`;
    }

    options.push({
      base, available, reason,
      assignment: mine || claim ? 2 : base.battle_order === "Priority" ? 1 : 0,
      swing: canLead ? 2 : canTie ? 1 : 0,
      difficulty: difficultyRank[base.difficulty] ?? 1,
    });
  }

  // Follow clan orders first. On the last attempt, maximize the possible gain.
  options.sort((a, b) => b.assignment - a.assignment || b.swing - a.swing ||
    (remaining === 1 ? b.available - a.available : 0) ||
    a.difficulty - b.difficulty || b.available - a.available ||
    a.base.slot_position - b.base.slot_position);
  return options.slice(0, Math.min(remaining, 2));
}

function leadingSide(stars, destruction) {
  const margin = stars || destruction;
  return margin > 0 ? "a" : margin < 0 ? "b" : null;
}

function battleLeader(war) {
  return leadingSide(war.clan_a_stars - war.clan_b_stars, war.clan_a_destruction - war.clan_b_destruction);
}

// Use the recorded attack order, even if later attacks have since reversed the lead.
export function attackDebrief(war, submissionId) {
  const events = battleActivity(war);
  const index = events.findIndex((event) => event.type === "attack" && event.data.submission_id === submissionId);
  if (index < 0) return null;
  function leaderAt(step) {
    const { a, b } = replayFrame(war, events, step).score;
    return leadingSide(a.stars - b.stars, a.destruction - b.destruction);
  }
  const leader = leaderAt(index + 1);
  return { ...events[index], tookLead: leader && leader !== leaderAt(index) ? war[`clan_${leader}_name`] : null };
}

// Compare confirmed snapshots so a batch of attacks produces one celebration.
export function battleImpact(previous, war, attacks) {
  const hits = new Map();
  for (const event of attacks) {
    if (!event.base || (!event.starsAdded && event.destructionChange <= 0)) continue;
    const key = baseKey(event.base, war);
    const from = bestAttack(event.base, previous)?.stars_earned ?? 0;
    hits.set(key, { id: event.id, from, gained: event.data.stars_earned - from });
  }
  if (!hits.size) return null;
  const leader = battleLeader(war);
  return {
    hits,
    id: attacks.at(-1).id,
    leader: leader !== battleLeader(previous) ? leader : null,
    scoringSides: ["a", "b"].filter((side) => war[`clan_${side}_stars`] > previous[`clan_${side}_stars`]),
    stars: Math.max(...Array.from(hits.values(), (hit) => hit.gained)),
  };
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

export function spellInfo(war, spells, kind) {
  const info = WAR_SPELLS[kind];
  if (war.spell_version !== 1) return info;
  const has = type => spells.some(spell => spell.spell_type === type);
  if (kind === "freeze" && has("defensive_wall")) {
    return { ...info, description: "Blocked by Defensive Wall. All traps remain in play." };
  }
  if (kind === "defensive_wall") {
    return { ...info, description: "Require 60% for the first star and block Freeze." };
  }
  if (kind === "rage" && has("time_warp")) {
    return { ...info, description: "Earn the third star within 50% of the extended time limit." };
  }
  return info;
}

function opposingClan(war, clan) {
  return clan === war.clan_a_id ? war.clan_b_id : clan === war.clan_b_id ? war.clan_a_id : null;
}

export function attackingBase(war, attack) {
  return war.problems.find((base) => attack.target_position === base.slot_position &&
    opposingClan(war, attack.attacker_clan_id) === base.assigned_to_clan);
}

export function replayUrl(warId, eventId, baseId) {
  const path = `/wars/${encodeURIComponent(warId)}/replay`;
  const query = new URLSearchParams();
  if (eventId) query.set("event", eventId);
  if (baseId) query.set("base", baseId);
  return query.size ? `${path}?${query}` : path;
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

export function replayTimeline(war) {
  const activity = battleActivity(war);
  const events = activity.filter((entry) => entry.at !== null).sort((a, b) => a.at - b.at);
  const undated = activity.filter((entry) => entry.at === null);
  let previousStars = 0;
  let previousLead = 0;
  for (const [index, event] of events.entries()) {
    if (event.type !== "attack") continue;
    const { a, b } = replayFrame(war, events, index + 1).score;
    event.score = { a, b };
    const stars = a.stars - b.stars;
    const lead = Math.sign(stars || a.destruction - b.destruction);
    const leader = lead > 0 ? war.clan_a_name : war.clan_b_name;
    if (!stars && (previousStars || lead !== previousLead)) {
      event.highlight = lead
        ? `Stars tied · ${leader} leads on destruction`
        : "Stars and destruction tied";
    } else if (stars && (lead !== previousLead || !previousStars)) {
      event.highlight = `${leader} takes the star lead`;
    }
    event.tookLead = lead !== previousLead && lead ? (lead > 0 ? "a" : "b") : null;
    previousStars = stars;
    previousLead = lead;
  }
  return { events, undated };
}

export function warComeback(war) {
  const winner = ["a", "b"].find((side) => war.winner_clan_id && war.winner_clan_id === war[`clan_${side}_id`]);
  if (!winner || !war.war_size) return null;
  const { events, undated } = replayTimeline(war);
  if (undated.some((event) => event.type === "attack")) return null;
  const hits = events.filter((event) => event.type === "attack");
  const final = hits.at(-1)?.score;
  if (!final || ["a", "b"].some((side) => final[side].stars !== war[`clan_${side}_stars`])) return null;
  const rival = winner === "a" ? "b" : "a";
  let deficit = 0;
  let decisive = null;
  for (const hit of hits) {
    const gap = hit.score[rival].stars - hit.score[winner].stars;
    deficit = Math.max(deficit, gap);
    if (hit.tookLead === winner) decisive = hit;
  }
  if (!deficit || !decisive?.data.submission_id) return null;
  return { deficit, id: decisive.id, name: war[`clan_${winner}_name`] };
}
