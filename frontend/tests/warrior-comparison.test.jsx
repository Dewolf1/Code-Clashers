import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Rankings from "@/components/Rankings";
import { api } from "@/lib/api";

vi.mock("@/context/UserContext", () => ({
  useUser: () => ({ user: null, loading: false }),
}));

const players = [
  { uid: "ember", name: "Ember", rank: 1, elo_rating: 1450 },
  { uid: "river", name: "River", rank: 1, elo_rating: 1450 },
  { uid: "flint", name: "Flint", rank: 3, elo_rating: 1400 },
];

const emberProfile = {
  history: [{ war_id: "one", elo: 1450, delta: 15, timestamp: "2026-09-01T12:00:00Z" }],
  recent_wars: [{
    war_id: "one", outcome: "win", clan_a_name: "Iron", clan_b_name: "Gold",
    clan_a_stars: 3, clan_b_stars: 0, elo_delta: 15, can_view: true,
  }],
};

const card = (name) => within(screen.getByRole("article", { name }));
const first = () => screen.getByRole("combobox", { name: "First warrior" });
const second = () => screen.getByRole("combobox", { name: "Second warrior" });

beforeEach(() => {
  vi.spyOn(api, "getUserLeaderboard").mockResolvedValue(players);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function openComparison(user) {
  render(<Rankings clans={false} />);
  await user.click(await screen.findByText("Compare warriors"));
}

it("compares two distinct warriors with tied ratings and incomplete history", async () => {
  const fetchProfile = vi.spyOn(api, "getCompetitivePlayer")
    .mockResolvedValueOnce(emberProfile)
    .mockResolvedValueOnce({ history: [{ elo: null, timestamp: "2026-09-01T12:00:00Z" }] });
  const user = userEvent.setup();
  await openComparison(user);

  expect(fetchProfile).not.toHaveBeenCalled();
  await user.selectOptions(first(), "ember");
  expect(within(second()).getByRole("option", { name: "#1 Ember" }).disabled).toBe(true);
  await user.selectOptions(second(), "river");

  screen.getByText(/0 ELO difference/);
  card("Ember").getByText(/Rank #1/);
  card("River").getByText(/Rank #1/);
  await card("Ember").findByRole("img", { name: "ELO history from 1435 to 1450" });
  card("Ember").getByText("Victory");
  await card("River").findByText("No recorded rating history.");
  card("River").getByText("Recent war results are unavailable.");
});

it("keeps the other comparison visible on failure, retries, replaces and clears selections", async () => {
  const fetchProfile = vi.spyOn(api, "getCompetitivePlayer")
    .mockResolvedValueOnce(emberProfile)
    .mockRejectedValueOnce(new Error("Unavailable"))
    .mockResolvedValue({ history: [], recent_wars: [] });
  const user = userEvent.setup();
  await openComparison(user);

  await user.selectOptions(first(), "ember");
  await user.selectOptions(second(), "river");
  await card("River").findByRole("alert");
  card("Ember").getByText("Victory");
  await user.click(card("River").getByRole("button", { name: "Retry" }));
  await card("River").findByText("No recorded rating history.");
  expect(fetchProfile.mock.calls.map(([uid]) => uid)).toEqual(["ember", "river", "river"]);

  await user.selectOptions(second(), "flint");
  screen.getByText("Ember leads by 50 ELO");
  await card("Flint").findByText("No recorded rating history.");
  expect(screen.queryByRole("article", { name: "River" })).toBeNull();

  await user.click(screen.getByRole("button", { name: "Clear comparison" }));
  expect(first().value).toBe("");
  expect(second().value).toBe("");
  expect(screen.queryByRole("article")).toBeNull();
});
