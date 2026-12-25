import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, it } from "vitest";
import { DefensePressure } from "@/components/DefenseIntel";

afterEach(cleanup);

it("separates holds from star and destruction improvements on the inspected territory", () => {
  const base = { assigned_to_clan: "a", slot_position: 1 };
  const war = { status: "battle", clan_a_id: "a", clan_b_id: "b", problems: [base], spells: [],
    attacks: [[0,0],[1,50],[1,55],[1,50]].map(([stars_earned, destruction_pct]) =>
      ({ attacker_clan_id: "b", target_position: 1, stars_earned, destruction_pct })),
    active_attacks: [{ attacker_clan_id: "b", target_position: 1, expires_at: 5 }] };
  war.attacks[1].submission_id = "first";
  war.attacks.push(war.attacks[1]);
  render(<DefensePressure war={war} base={base} now={1000} />);
  screen.getByText("1 active · 4 completed");
  screen.getByText("Zero-star holds · 1 | Other holds · 1 | Improvements · 2");
});
