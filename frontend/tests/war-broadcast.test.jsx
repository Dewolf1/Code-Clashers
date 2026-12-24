import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import WarBroadcast from "@/components/WarBroadcast";
import { api } from "@/lib/api";
import { sounds } from "@/lib/sounds";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup() {
  const stream = { close: vi.fn() };
  vi.stubGlobal("EventSource", class {});
  vi.spyOn(api, "warEvents").mockReturnValue(stream);
  const war = {
    status: "battle", war_id: "w", clan_a_id: "a", clan_b_id: "b", clan_a_name: "Ash", clan_b_name: "Ice",
    clan_a_stars: 0, clan_b_stars: 0, clan_a_destruction: 0, clan_b_destruction: 0,
    battle_end: new Date(Date.now() + 3600000).toISOString(), attacks: [], spells: [],
    problems: ["a", "b"].map(assigned_to_clan => ({ assigned_to_clan, slot_position: 1, title: assigned_to_clan })),
  };
  const load = vi.spyOn(api, "getBroadcast").mockResolvedValue(war);
  return { war, stream, load };
}

it("follows simultaneous starts deterministically, pauses on inspection and silently recovers", async () => {
  const { war, load, stream } = setup();
  const cue = vi.spyOn(sounds, "playBattleCue").mockImplementation(() => {});
  render(<WarBroadcast warId="w" />);
  const follow = await screen.findByText("Auto-follow");
  const now = Date.now() / 1000;
  const active_attacks = ["a", "b"].map(id => ({
    attacker_clan_id: id, attacker_uid: id, attacker_name: id, started_at: now, expires_at: now + 60, target_position: 1,
  }));
  load.mockResolvedValue({ ...war, active_attacks });
  await act(async () => stream.onmessage());
  screen.getByText("Select a base to inspect");
  fireEvent.click(follow);
  screen.getByText("Ash · Base 1", { selector: "strong" });
  fireEvent.click(screen.getByRole("button", { name: /^Base 1, a,/ }));
  const hit = { attacker_clan_id: "a", attacker_uid: "a", target_position: 1, stars_earned: 2, destruction_pct: 80 };
  load.mockResolvedValue({ ...war, attacks: [hit], clan_a_stars: 2 });
  await act(async () => stream.onmessage());
  screen.getByText("Ash · Base 1", { selector: "strong" });
  expect(cue).toHaveBeenCalledWith("lead");
  fireEvent.click(screen.getByText("Resume auto-follow"));
  screen.getByText("Ice · Base 1", { selector: "strong" });
  act(() => stream.onerror());
  load.mockResolvedValue({ ...war, attacks: [hit, { ...hit, stars_earned: 3 }], clan_a_stars: 3 });
  await act(async () => stream.onopen());
  screen.getByText("3 ★", { selector: "b" });
  expect(cue).toHaveBeenCalledTimes(1);
});

it("closes an unavailable stream and retries only the public snapshot", async () => {
  const { stream, load } = setup();
  load.mockRejectedValueOnce({ status: 404 });
  render(<WarBroadcast warId="w" />);
  fireEvent.click(await screen.findByText("Retry"));
  await screen.findByText("Auto-follow");
  expect(stream.close).toHaveBeenCalled();
  expect(load.mock.calls).toEqual([["w"], ["w"]]);
});
