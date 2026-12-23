import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import WarReplayPage from "@/app/wars/[warId]/replay/page";
import { WarResults } from "@/components/BattleDay";
import { api } from "@/lib/api";

const warId = "ember cup";
const war = {
  war_id: warId,
  status: "ended",
  war_size: 5,
  clan_a_id: "a",
  clan_b_id: "b",
  clan_a_name: "Ember",
  clan_b_name: "Azure",
  problems: [{ assigned_to_clan: "b", slot_position: 1, title: "Azure Gate" }],
  attacks: [
    { submission_id: "attack/one", attacker_name: "Ash", attacker_clan_id: "a", target_position: 1,
      stars_earned: 2, destruction_pct: 90, submitted_at: "2026-08-01T12:01:00Z" },
    { submission_id: "attack/two", attacker_name: "Flint", attacker_clan_id: "a", target_position: 1,
      stars_earned: 3, destruction_pct: 100, submitted_at: "2026-08-01T12:03:00Z" },
  ],
  spells: [
    { spell_id: "spell & one", spell_type: "freeze", cast_by_clan: "a", target_slot: 1,
      created_at: "2026-08-01T12:02:00Z" },
  ],
};

async function openReplay(event = null, id = warId) {
  render(await WarReplayPage({ params: Promise.resolve({ warId: id }), searchParams: Promise.resolve({ event }) }));
  await screen.findByRole("region", { name: "Replay controls" });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([
  { title: "Ash", id: "attack/one", step: 1, stars: 2 },
  { title: "Freeze", id: "spell & one", step: 2, stars: 2 },
  { title: null, id: null, step: 0, stars: 0 },
])("shares the replay position at step $step and opens it paused", async ({ title, id, step, stars }) => {
  vi.spyOn(api, "getWar").mockResolvedValue(war);
  const user = userEvent.setup();
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await openReplay();
  if (title) {
    const timeline = screen.getByRole("region", { name: "Timeline" });
    await user.click(within(timeline).getByRole("button", { name: new RegExp(title) }));
  }
  await user.click(screen.getByRole("button", { name: "Copy replay link" }));
  await screen.findByText("Replay link copied.");
  const url = new URL(writeText.mock.calls[0][0]);
  expect(url.origin).toBe(window.location.origin);
  expect(url.pathname).toBe("/wars/ember%20cup/replay");
  expect(url.searchParams.get("event")).toBe(id);
  if (!id) expect(url.search).toBe("");

  cleanup();
  await openReplay(url.searchParams.get("event"), decodeURIComponent(url.pathname.split("/")[2]));
  expect(screen.getByRole("slider").value).toBe(String(step));
  expect(screen.getByRole("button", { name: "Play", exact: true })).toBeTruthy();
  const scoreboard = screen.getByRole("region", { name: "Score at selected action" });
  expect(scoreboard.querySelector('[data-side="a"]').textContent).toContain(`${stars} ★`);
});

it("starts at the beginning for an unknown action and offers a selectable link when copying fails", async () => {
  vi.spyOn(api, "getWar").mockResolvedValue(war);
  const user = userEvent.setup();
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("Clipboard blocked"));
  await openReplay("missing");
  expect(screen.getByRole("slider").value).toBe("0");
  screen.getByText(/That replay action is unavailable/);

  await user.click(screen.getByRole("button", { name: "Copy replay link" }));
  const fallback = await screen.findByRole("textbox", { name: "Replay link" });
  expect(fallback.readOnly).toBe(true);
  expect(fallback.value).toBe(`${window.location.origin}/wars/ember%20cup/replay`);
  await user.tab();
  expect(document.activeElement).toBe(fallback);
  expect(fallback.selectionStart).toBe(0);
  expect(fallback.selectionEnd).toBe(fallback.value.length);
});

it("links each warrior's replayable attacks from the contribution ledger", async () => {
  const results = {
    ...war,
    attacks: [
      { ...war.attacks[0], attacker_uid: "ash" },
      { ...war.attacks[1], attacker_uid: "flint" },
      { ...war.attacks[1], submission_id: "undated", attacker_uid: "ash", submitted_at: null },
    ],
    contributions: [
      { uid: "ash", clan_id: "a", name: "Ash", attacks: 2, stars: 0, scoring_bases: 0 },
      { uid: "flint", clan_id: "a", name: "Flint", attacks: 1, stars: 3, scoring_bases: 1 },
      { uid: "idle", clan_id: "a", name: "Idle", attacks: 0, stars: 0, scoring_bases: 0 },
    ],
  };
  vi.spyOn(api, "getWar").mockResolvedValue(results);
  render(<WarResults war={results} playerSide="a" />);
  const ledger = screen.getByRole("region", { name: "Clan Contributions" });
  const ash = within(ledger).getByRole("row", { name: /^Ash/ });
  const flint = within(ledger).getByRole("row", { name: /^Flint/ });
  expect(within(ash).getAllByRole("link")).toHaveLength(1);
  expect(within(ash).getByRole("link").getAttribute("href")).toContain("event=attack%2Fone");
  expect(within(within(ledger).getByRole("row", { name: /^Idle/ })).queryByRole("link")).toBeNull();
  const link = new URL(within(flint).getByRole("link").href);
  cleanup();
  await openReplay(link.searchParams.get("event"));
  expect(screen.getByRole("slider").value).toBe("3");
});

it("jumps to lead changes, exact ties and destruction swings at their original replay steps", async () => {
  const attacks = [
    ["a", 1, 60], ["b", 1, 50], ["b", 1, 60], ["b", 1, 70],
    ["b", 1, 75], ["a", 1, 55], ["a", 2, 100], ["b", 3, 100],
  ].map(([attacker_clan_id, stars_earned, destruction_pct], index) => ({
    attacker_clan_id, stars_earned, destruction_pct, target_position: 1,
    submission_id: String(index), attacker_name: `Warrior ${index}`,
    submitted_at: `2026-08-01T12:0${index + 1}:00Z`,
  }));
  vi.spyOn(api, "getWar").mockResolvedValue({
    ...war, attacks: [...attacks.reverse(), { ...war.attacks[1], submitted_at: null }],
    problems: [...war.problems, { assigned_to_clan: "a", slot_position: 1, title: "Ember Gate" }],
  });
  const user = userEvent.setup();
  await openReplay();
  const timeline = within(screen.getByRole("region", { name: "Timeline" }));
  await user.click(timeline.getByRole("button", { name: "Turning points" }));
  expect(timeline.getAllByRole("listitem")).toHaveLength(6);
  timeline.getByText("Stars tied · Ember leads on destruction");
  timeline.getByText("Stars and destruction tied");
  timeline.getByText("Azure takes the star lead");
  expect(timeline.queryByText("Freeze")).toBeNull();
  expect(timeline.queryByText("Warrior 4")).toBeNull();
  expect(timeline.queryByText("Warrior 5")).toBeNull();
  await user.click(timeline.getByText("Stars tied · Azure leads on destruction"));
  expect(screen.getByRole("slider").value).toBe("5");
  within(screen.getByRole("complementary")).getByText("Stars tied · Azure leads on destruction");
  const score = within(screen.getByRole("region", { name: "Score at selected action" }));
  score.getByText("14% destruction");
  score.getByText("12% destruction");
});
