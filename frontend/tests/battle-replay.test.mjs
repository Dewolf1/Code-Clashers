import assert from "node:assert/strict";
import test from "node:test";
import { attackDebrief, battleActivity, replayFrame } from "../src/lib/battle.js";

const a = { assigned_to_clan: "a", slot_position: 2, title: "Ember keep" };
const b = { assigned_to_clan: "b", slot_position: 2, title: "Azure keep" };
const war = {
  war_size: 5, clan_a_id: "a", clan_b_id: "b", problems: [a, b],
  attacks: [
    { attacker_clan_id: "a", target_position: 2, stars_earned: 2, destruction_pct: 100, submission_id: "one", submitted_at: "2026-08-01T12:02:00Z" },
    { attacker_clan_id: "b", target_position: 2, stars_earned: 1, destruction_pct: 65, submission_id: "two", submitted_at: "2026-08-01T12:03:00Z" },
    { attacker_clan_id: "a", target_position: 2, stars_earned: 3, destruction_pct: 100, submission_id: "three", submitted_at: "2026-08-01T12:05:00Z" },
    { attacker_clan_id: "a", target_position: 2, stars_earned: 1, destruction_pct: 75, submission_id: "four", submitted_at: "2026-08-01T12:06:00Z" },
    { attacker_clan_id: "a", target_position: 1, stars_earned: 2, destruction_pct: 100, submission_id: "legacy" },
  ],
  spells: [
    { spell_id: "wall", spell_type: "defensive_wall", cast_by_clan: "b", target_slot: 2, created_at: "2026-08-01T12:01:00Z" },
    { spell_id: "rage", spell_type: "rage", cast_by_clan: "b", target_slot: 2, created_at: "2026-08-01T12:04:00Z" },
  ],
};

test("the same base number resolves to the correct territory for attacks and spells", () => {
  const events = battleActivity(war);
  const target = (id) => events.find((event) => event.id === id)?.base;
  assert.equal(target("one"), b);
  assert.equal(target("two"), a);
  assert.equal(target("wall"), b);
  assert.equal(target("rage"), a);
  assert.equal(events.find((event) => event.id === "legacy").at, null);
});

test("seeking reconstructs the highest attack on each base using dated actions only", () => {
  const events = battleActivity(war).filter((event) => event.at !== null).sort((a, b) => a.at - b.at);
  const opening = replayFrame(war, events, 1);
  assert.equal(opening.frame.spells.length, 1);
  assert.deepEqual(opening.score.a, { stars: 0, destruction: 0 });
  const finish = replayFrame(war, events, events.length);
  assert.deepEqual(finish.score, { a: { stars: 3, destruction: 20 }, b: { stars: 1, destruction: 13 } });
  const earlier = replayFrame(war, events, 2);
  assert.deepEqual(earlier.score.a, { stars: 2, destruction: 20 });
  assert.equal(earlier.frame.attacks.length, 1);
});

test("the debrief credits the lead at that attack even after the opponent overtakes it", () => {
  const match = {
    ...war, clan_a_name: "Ember", clan_b_name: "River",
    attacks: [
      war.attacks[0],
      { ...war.attacks[1], stars_earned: 3, destruction_pct: 100 },
      war.attacks[3],
    ],
  };
  assert.equal(attackDebrief(match, "one").tookLead, "Ember");
  assert.equal(attackDebrief(match, "two").tookLead, "River");
  assert.equal(attackDebrief(match, "four").tookLead, null);
  assert.equal(attackDebrief(match, "missing"), null);
});
