import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import BattleTerritory from "@/components/BattleTerritory";

afterEach(cleanup);

it("shows live scoring opportunities, assignments and spells on the correct base", () => {
  const war = {
    status: "battle", clan_a_id: "ember", clan_b_id: "river",
    problems: [
      { assigned_to_clan: "river", slot_position: 1, title: "Gate", tag: "Ash" },
      { assigned_to_clan: "river", slot_position: 2, title: "Keep" },
      { assigned_to_clan: "river", slot_position: 3, title: "Tower" },
    ],
    attacks: [
      { attacker_clan_id: "ember", target_position: 1, stars_earned: 2, destruction_pct: 80 },
      { attacker_clan_id: "ember", target_position: 2, stars_earned: 3, destruction_pct: 100 },
    ],
    spells: [
      { cast_by_clan: "ember", target_slot: 1, spell_type: "rage" },
      { cast_by_clan: "river", target_slot: 1, spell_type: "defensive_wall" },
      { cast_by_clan: "river", target_slot: 1, spell_type: "freeze" },
      { cast_by_clan: "ember", target_slot: 1, spell_type: "recon" },
    ],
  };
  const { rerender } = render(<BattleTerritory war={war} side="b" playerSide="a" showBattleIntel />);
  screen.getByRole("button", { name: "Base 1, Gate, 2 earned · 1 available, Assigned to Ash, Rage, Defensive Wall, 80% destruction · Tiebreak room" });
  screen.getByRole("button", { name: "Base 2, Keep, 3 earned · 0 available" });
  screen.getByRole("button", { name: "Base 3, Tower, 0 earned · 3 available" });
  rerender(<BattleTerritory war={{ ...war, status: "ended" }} side="b" showBattleIntel />);
  screen.getByRole("button", { name: "Base 1, Gate, 2 of 3 stars" });
});
