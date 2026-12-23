import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ProblemClientView from "@/app/problems/[problemId]/ProblemClientView";
import { api } from "@/lib/api";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("warId=w&target=b-1") }));
vi.mock("@/components/ChallengeBrief", () => ({ default: () => null }));
vi.mock("@/components/BattleReport", () => ({ default: () => <p>Finished</p> }));
vi.mock("@/components/CodeEditor", () => ({
  default: ({ onSubmit }) => <button onClick={() => onSubmit({ code: "pass", language: "python" })}>Launch</button>,
}));

afterEach(() => {
  cleanup();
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
