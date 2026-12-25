import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BattleSpells, SpectatorSpellEffects } from "@/components/BattleDay";
import { api } from "@/lib/api";
import { sounds } from "@/lib/sounds";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function fixture() {
  const base = { assigned_to_clan: "b", slot_position: 2 };
  const rules = Object.fromEntries(["recon", "time_warp", "rage", "freeze", "defensive_wall"].map(kind =>
    [kind, { charges: 2, cost: 20, cooldown: 30, phases: ["battle"], ready_at: 0 }]));
  rules.rage.effects = { 2: "+500 ms time limit · 3★ within 50% of the extended limit" };
  const war = {
    war_id: "winter", clan_a_id: "a", clan_b_id: "b", clan_a_name: "Ash", clan_b_name: "River",
    status: "battle", spell_version: 1,
    spells: [{ spell_type: "time_warp", target_slot: 2, cast_by_clan: "a", spell_id: "t" }],
    arsenal: { revision: "r1", server_time: 100, mana: 40, capacity: 100, rules },
  };
  vi.spyOn(sounds, "playBattleCue").mockImplementation(() => {});
  return { war, base, clanId: "a", onRefresh: vi.fn() };
}

it("previews a combo, cancels for free and confirms the reviewed revision", async () => {
  const props = fixture();
  const cast = vi.spyOn(api, "castSpell").mockResolvedValue({ effect_summary: "Combo activated" });
  render(<BattleSpells {...props} />);
  const preview = screen.getByRole("button", { name: "Preview Rage" });
  fireEvent.click(preview);
  screen.getByText("Rage → River · Base 2");
  screen.getByText("Clan mana · 40 → 20");
  screen.getByText(/3★ within 50%/);
  fireEvent.click(screen.getByText("Cancel"));
  expect(cast).not.toHaveBeenCalled();
  fireEvent.click(preview);
  fireEvent.click(screen.getByText("Cast Rage"));
  await screen.findByText("Combo activated");
  expect(cast).toHaveBeenCalledWith("winter", { spell_type: "rage", target_slot: 2, revision: "r1" });
  expect(props.onRefresh).toHaveBeenCalledTimes(1);
});

it("invalidates a stale confirmation and refreshes after a concurrent rejection", async () => {
  const props = fixture();
  const cast = vi.spyOn(api, "castSpell").mockRejectedValue(new Error("Not enough clan mana."));
  const { rerender } = render(<BattleSpells {...props} />);
  fireEvent.click(screen.getByLabelText("Preview Freeze"));
  const war = { ...props.war, arsenal: { ...props.war.arsenal, revision: "r2", mana: 20 } };
  rerender(<BattleSpells {...props} war={war} />);
  expect(screen.queryByText("Cast Freeze")).toBeNull();
  screen.getByText(/Spells changed/);
  fireEvent.click(screen.getByLabelText("Preview Freeze"));
  screen.getByText("Clan mana · 20 → 0");
  fireEvent.click(screen.getByText("Cast Freeze"));
  await waitFor(() => expect(props.onRefresh).toHaveBeenCalled());
  screen.getByText("Not enough clan mana.");
  expect(cast).toHaveBeenCalledTimes(1);
});

it("uses server cooldowns, phase and charge limits and explains a Wall counter publicly", () => {
  vi.useFakeTimers();
  const props = fixture();
  const { war, base } = props;
  war.arsenal.rules.recon.ready_at = 102;
  war.arsenal.rules.rage.charges = 0;
  war.spells.push({ spell_type: "defensive_wall", cast_by_clan: "b", target_slot: 2, spell_id: "wall" });
  const { rerender } = render(<BattleSpells {...props} />);
  expect(screen.getByLabelText("Preview Recon").disabled).toBe(true);
  screen.getByText("Cooldown · 2s");
  act(() => vi.advanceTimersByTime(2000));
  expect(screen.getByLabelText("Preview Recon").disabled).toBe(false);
  screen.getByText("No charges left");
  expect(screen.getByLabelText("Preview Freeze").disabled).toBe(true);
  rerender(<BattleSpells {...props} war={{ ...war, status: "preparation" }} />);
  expect(screen.getByLabelText("Preview Rage").disabled).toBe(true);
  war.spells.push({ spell_type: "freeze", cast_by_clan: "a", target_slot: 2, spell_id: "f" });
  rerender(<SpectatorSpellEffects war={war} base={base} />);
  screen.getByText(/All traps remain/);
  expect(screen.queryByText(/mana/)).toBeNull();
  rerender(<SpectatorSpellEffects war={{ ...war, spell_version: null }} base={base} />);
  screen.getByText(/Skip the first defense trap/);
});
