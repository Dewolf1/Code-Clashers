import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import CommandDashboard from "@/components/CommandDashboard";

afterEach(cleanup);

const war = {
  war_id: "autumn", status: "battle", clan_a_id: "red", clan_b_id: "blue",
  clan_a_name: "Red", clan_b_name: "Blue", clan_a_stars: 4, clan_b_stars: 3,
  clan_a_destruction: 62.55, clan_b_destruction: 45,
  unused_attacks: { red: 1, blue: 2 },
  problems: ["blue", "red"].flatMap((assigned_to_clan) => [1, 2, 3].map((slot_position) => ({
    assigned_to_clan, slot_position, title: "Keep",
    assigned_warrior_uid: slot_position === 2 ? "mate" : null,
  }))),
  attacks: [
    ["red", 1, 2], ["red", 1, 1], ["red", 2, 1], ["red", 3, 1],
    ["blue", 1, 3],
  ].map(([attacker_clan_id, target_position, stars_earned]) => ({ attacker_clan_id, target_position, stars_earned })),
};

it("caps possible gains by the best distinct targets and opens unassigned scoring bases", () => {
  const inspect = vi.fn();
  render(<CommandDashboard war={war} side="b" user={{ uid: "ice" }} onInspect={inspect} />);
  screen.getByText("+6 ★ possible");
  screen.getByText("+2 ★ possible");
  screen.getByText("1 unused attack");
  screen.getByText("2 unused attacks");
  screen.getByText(/Earn 2 more stars to lead.*Add 1 star to tie.*62.56%/);
  fireEvent.click(screen.getByText("1 unclaimed target"));
  fireEvent.click(screen.getByRole("button", { name: /Base 3/ }));
  expect(inspect).toHaveBeenCalledWith("a-3");
});

it("updates the objective for destruction, spent attacks and an unreachable lead", () => {
  const view = (changes) => <CommandDashboard war={{ ...war, clan_b_stars: 4, ...changes }} side="b" user={{ uid: "ice" }} />;
  const { rerender } = render(view({}));
  screen.getByText(/Stars tied.*at least 62.56%/);
  rerender(view({ clan_b_destruction: 70 }));
  screen.getByText(/currently leads on destruction/);
  rerender(view({ clan_a_destruction: 100 }));
  screen.getByText(/match that for a draw/);
  rerender(view({ unused_attacks: { red: 1, blue: 0 }, clan_b_destruction: 62.55 }));
  screen.getByText(/current result is a draw/);
  rerender(view({ unused_attacks: { red: 1, blue: 0 }, clan_b_stars: 3 }));
  screen.getByText(/cannot close the gap/);
  rerender(view({ clan_b_stars: 5 }));
  screen.getByText(/Earn 2 more stars to beat their maximum score/);
  rerender(view({ unused_attacks: { red: 0, blue: 1 }, clan_b_stars: 5 }));
  screen.getByText(/Star lead secured/);
});

it("rechecks an edited route against live changes before allowing a share", async () => {
  const { api } = await import("@/lib/api");
  const request = vi.spyOn(api, "endgame").mockImplementation(async (_, { revision, steps }) => ({
    rows: steps.map(() => revision === "old" ? { stars: 1, destruction: 5, warnings: [] } : { error: "Out of attacks" }),
    left: { ash: 2 - steps.length }, stars: 5, destruction: 68, opponent: [5, 68], ceiling: [8, 100],
  }));
  const view = (revision) => <CommandDashboard side="a" user={{ uid: "ash" }} roster={[{ uid: "ash", name: "Ash" }]}
    war={{ ...war, planning_members: ["ash"], planning_revision: revision }} />;
  const { rerender } = render(view("old"));
  fireEvent.click(screen.getByText(/Endgame planner/));
  fireEvent.click(screen.getByText("Add attack"));
  await screen.findByText("Stars tied · Draw");
  fireEvent.click(screen.getByText("Add attack"));
  await screen.findByText("Stars tied · Draw");
  fireEvent.click(screen.getAllByLabelText("Move up")[1]);
  await screen.findByText("Stars tied · Draw");
  expect(request.mock.lastCall[1].steps.map((step) => step.slot)).toEqual([2, 1]);
  rerender(view("new"));
  expect(screen.getByText("Share plan").disabled).toBe(true);
  await screen.findAllByText("Out of attacks");
  expect(screen.getByText("Share plan").disabled).toBe(true);
  expect(request.mock.calls.every(([, payload]) => payload.action === "preview")).toBe(true);
  request.mockRestore();
});
