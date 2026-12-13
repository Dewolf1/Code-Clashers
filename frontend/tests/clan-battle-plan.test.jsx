import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ClanBattlePlan from "@/components/ClanBattlePlan";
import { api } from "@/lib/api";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("shows unassigned targets and lets the assigned warrior confirm readiness", async () => {
  const targets = [
    { slot_position: 1, title: "Two Sum", assigned_warrior_uid: "mate" },
    { slot_position: 2, title: "Palindrome" },
  ];
  const save = vi.spyOn(api, "setWarReadiness").mockResolvedValue({ ready: true });
  const onRefresh = vi.fn();
  const onSelect = vi.fn();
  const props = { roster: [{ uid: "mate", name: "Mate" }], targets, onRefresh, onSelect };
  const war = { war_id: "winter", ready_warriors: [] };
  const { rerender } = render(<ClanBattlePlan {...props} war={war} uid="leader" />);
  expect(screen.getByRole("button", { name: "Mark ready" }).disabled).toBe(true);
  screen.getByText("1 unassigned · 0 ready");

  rerender(<ClanBattlePlan {...props} war={war} uid="mate" />);
  fireEvent.click(screen.getByRole("button", { name: "Base 1 · Two Sum" }));
  expect(onSelect).toHaveBeenCalledWith(targets[0]);
  fireEvent.click(screen.getByRole("button", { name: "Mark ready" }));
  await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledWith("winter", true);

  rerender(<ClanBattlePlan {...props} war={{ ...war, ready_warriors: ["mate"] }} uid="mate" />);
  expect(screen.getByRole("button", { name: "Ready" }).getAttribute("aria-pressed")).toBe("true");
});
