import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import WarRoom from "@/app/wars/[warId]/WarRoomClientView";
import { api } from "@/lib/api";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/context/UserContext", () => ({ useUser: () => ({ refreshUser: vi.fn() }) }));
vi.mock("@/components/WarChatHUD", () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("highlights live activity without moving the selection and disables spent attacks", async () => {
  const war = {
    war_id: "winter", war_size: 5, status: "battle", clan_a_id: "ember", clan_b_id: "river",
    clan_a_name: "Ember", clan_b_name: "River", attacks_per_member: 2, attacks: [], spells: [],
    problems: [
      { assigned_to_clan: "ember", slot_position: 1, title: "Gate", defense_traps: [] },
      { assigned_to_clan: "river", slot_position: 2, title: "Keep", problem_id: "keep", defense_traps: [] },
      { assigned_to_clan: "river", slot_position: 3, title: "Tower", problem_id: "tower", defense_traps: [] },
    ],
  };
  const stream = { close: vi.fn() };
  vi.spyOn(api, "warEvents").mockReturnValue(stream);
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "ash", clan_id: "ember" });
  const load = vi.spyOn(api, "getWar").mockResolvedValue(war);

  render(<WarRoom warId="winter" />);
  const bar = within(await screen.findByRole("region", { name: "Battle Day attack controls" }));
  bar.getByText("Base 2 · Keep");
  bar.getByText("2 attacks left");
  expect(bar.getByRole("link", { name: "Prepare attack" }).getAttribute("href")).toBe("/problems/keep?warId=winter&target=b-2");

  const openingAttacks = [
    { submission_id: "opening", attacker_uid: "mate", attacker_name: "Mate", attacker_clan_id: "ember",
      target_position: 2, stars_earned: 1, destruction_pct: 40 },
    { submission_id: "improvement", attacker_uid: "mate", attacker_name: "Mate", attacker_clan_id: "ember",
      target_position: 2, stars_earned: 1, destruction_pct: 60 },
    { submission_id: "repeat", attacker_uid: "mate", attacker_name: "Mate", attacker_clan_id: "ember",
      target_position: 2, stars_earned: 1, destruction_pct: 50 },
  ];
  load.mockResolvedValue({ ...war, attacks: openingAttacks,
    spells: [{ spell_id: "wall", spell_type: "defensive_wall", cast_by_clan: "ember", target_slot: 1 }] });
  fireEvent.click(screen.getByRole("button", { name: "Refresh battlefield" }));
  await screen.findByText("+20 pts base destruction");
  screen.getByText("+1 star to clan score · +40 pts base destruction");
  screen.getByText("No score change");
  expect(screen.getByRole("button", { name: /Base 2, Keep/ }).dataset.recent).toBe("true");
  expect(screen.getByRole("button", { name: /Base 1, Gate/ }).dataset.recent).toBe("true");
  expect(screen.getByRole("button", { name: /Base 2, Keep/ }).getAttribute("aria-pressed")).toBe("true");

  fireEvent.click(screen.getByRole("button", { name: /Base 1, Gate/ }));
  bar.getByText("Base 1 · Gate");
  expect(bar.getByRole("button", { name: "Prepare attack" }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: /Base 3, Tower/ }));
  expect(bar.getByRole("link", { name: "Prepare attack" }).getAttribute("href")).toBe("/problems/tower?warId=winter&target=b-3");

  const attacks = [1, 2].map((id) => ({
    submission_id: `attack-${id}`, attacker_uid: "ash", attacker_clan_id: "ember",
    target_position: 3, stars_earned: 1, destruction_pct: 40,
  }));
  load.mockResolvedValue({ ...war, attacks });
  fireEvent.click(screen.getByRole("button", { name: "Refresh battlefield" }));
  await bar.findByText("0 attacks left");
  expect(bar.getByRole("button", { name: "Prepare attack" }).disabled).toBe(true);

  load.mockResolvedValue({ ...war, status: "ended" });
  fireEvent.click(screen.getByRole("button", { name: "Refresh battlefield" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "Battle Day attack controls" })).toBeNull());
});
