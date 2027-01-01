import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ProblemClientView from "@/app/problems/[problemId]/ProblemClientView";
import { api } from "@/lib/api";

let slot = 1;
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(`warId=w&target=b-${slot}`) }));
vi.mock("@/components/ChallengeBrief", () => ({ default: () => null }));
vi.mock("@/components/BattleReport", () => ({ default: () => <p>Finished</p> }));
vi.mock("@/components/CodeEditor", () => ({
  default: ({ onSubmit, attackDisabled }) => <button disabled={attackDisabled} onClick={() => onSubmit({ code: "pass", language: "python" })}>Launch</button>,
}));

afterEach(() => {
  cleanup();
  slot = 1;
  vi.restoreAllMocks();
});

it("registers an eligible workspace, warns before spending an attempt and leaves on completion", async () => {
  vi.spyOn(api, "getProblem").mockResolvedValue({ problem_id: "gate" });
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "ash", clan_id: "ember" });
  vi.spyOn(api, "getWar").mockResolvedValue({
    war_id: "w", clan_a_id: "ember", clan_b_id: "river", status: "battle", attacks: [], spells: [],
    problems: [{ assigned_to_clan: "river", slot_position: 1, problem_id: "gate" }],
    active_attacks: ["ash", "mate"].map((uid) => ({
      attacker_uid: uid, attacker_name: uid, attacker_clan_id: "ember", target_position: 1,
      expires_at: Date.now() / 1000 + 45,
    })),
  });
  const presence = vi.spyOn(api, "attackPresence").mockResolvedValue({});
  const submit = vi.spyOn(api, "submitCode").mockResolvedValue({ submission_id: "done" });
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<ProblemClientView problemId="gate" />);
  await screen.findByText("Already attacking this base · mate");
  await waitFor(() => expect(presence).toHaveBeenCalledTimes(1));
  const start = presence.mock.calls[0][1];
  expect(start).toMatchObject({ action: "start", target_slot: 1, attempts_used: 0 });
  fireEvent.click(screen.getByText("Launch"));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Launch"));
  await screen.findByText("Finished");
  expect(presence).toHaveBeenLastCalledWith("w", { ...start, action: "leave" });
});

function setupBattle() {
  const war = {
    war_id: "w", status: "battle", clan_a_id: "ember", clan_b_id: "river", attacks: [], spells: [],
    problems: [1, 2].map((slot_position) => ({ assigned_to_clan: "river", slot_position, problem_id: "gate", title: "Gate" })),
  };
  vi.spyOn(api, "getProblem").mockResolvedValue({ problem_id: "gate" });
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "ash", clan_id: "ember" });
  vi.spyOn(api, "attackPresence").mockResolvedValue({});
  const load = vi.spyOn(api, "getWar").mockResolvedValue(war);
  const submit = vi.spyOn(api, "submitCode").mockResolvedValue({ submission_id: "finished" });
  return { war, load, submit };
}

it("checks for a new perfect hit before launch and reconciles on reconnect", async () => {
  const { war, load, submit } = setupBattle();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<ProblemClientView problemId="gate" />);
  const launch = await screen.findByText("Launch");
  const hit = { attacker_uid: "mate", attacker_clan_id: "ember", target_position: 1, stars_earned: 3, destruction_pct: 100 };
  load.mockResolvedValue({ ...war, attacks: [hit] });
  fireEvent.click(launch);
  await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Fully cleared")));
  expect(submit).not.toHaveBeenCalled();
  fireEvent(window, new Event("offline"));
  expect(launch.disabled).toBe(true);
  load.mockResolvedValue({ ...war, attacks: [{ ...hit, destruction_pct: 90 }] });
  fireEvent(window, new Event("online"));
  await screen.findByText(/mate earned.*Improve destruction/);
  expect(launch.disabled).toBe(false);
  load.mockResolvedValue({ ...war, attacks: [{ attacker_uid: "ash" }, { attacker_uid: "ash" }] });
  fireEvent(window, new Event("online"));
  await screen.findByText(/No attacks left/);
  expect(launch.disabled).toBe(true);
});

it("blocks switching during submission", async () => {
  const { submit } = setupBattle();
  let finish;
  submit.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  render(<ProblemClientView problemId="gate" />);
  await screen.findByText("Switch target");
  const launch = screen.getByText("Launch");
  fireEvent.click(launch);
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  expect(screen.queryByText("Switch target")).toBeNull();
  await act(async () => finish({ submission_id: "done" }));
});

it("disables launch at the deadline while the last snapshot still says battle", async () => {
  const { war } = setupBattle();
  war.battle_end = new Date(Date.now() + 1000).toISOString();
  render(<ProblemClientView problemId="gate" />);
  const launch = await screen.findByText("Launch");
  expect(launch.disabled).toBe(false);
  await screen.findByText(/This war has ended/, {}, { timeout: 2500 });
  expect(launch.disabled).toBe(true);
});

it("transfers presence between duplicate challenges and deduplicates tactical updates", async () => {
  const { war, load } = setupBattle();
  const { rerender } = render(<ProblemClientView problemId="gate" />);
  await screen.findByText("Switch target");
  expect(screen.getByText(/Base 2 · Gate/).getAttribute("href")).toBe("/problems/gate?warId=w&target=b-2");
  await waitFor(() => expect(api.attackPresence).toHaveBeenCalled());
  const first = api.attackPresence.mock.calls[0][1];
  slot = 2;
  rerender(<ProblemClientView problemId="gate" />);
  await waitFor(() => expect(api.attackPresence).toHaveBeenCalledTimes(3));
  expect(api.attackPresence.mock.calls[1][1]).toEqual({ ...first, action: "leave" });
  expect(api.attackPresence.mock.calls[2][1]).toMatchObject({ target_slot: 2, action: "start" });
  const updated = { ...war, problems: [war.problems[0], { ...war.problems[1], battle_order: "Hold" }] };
  load.mockResolvedValue(updated);
  fireEvent(window, new Event("online"));
  fireEvent.click(await screen.findByRole("button", { name: /Target update.*Hold/ }));
  await act(async () => fireEvent(window, new Event("online")));
  expect(screen.queryByRole("button", { name: /Target update/ })).toBeNull();
});
