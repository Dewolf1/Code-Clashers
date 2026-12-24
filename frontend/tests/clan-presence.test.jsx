import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ClanAttackAvailability } from "@/components/BattleDay";
import useClanPresence from "@/hooks/useClanPresence";
import { api } from "@/lib/api";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("keeps only free warriors with attacks, preserving the clan total and reservation links", () => {
  vi.useFakeTimers();
  const roster = ["Ash", "Ice", "Snow", "Flint", "Shade", "Ember", "Sun"].map(name => ({ uid: name, name }));
  const war = {
    clan_a_name: "Ruby", clan_b_name: "Sapphire", attacks_per_member: 1, attacks: [{ attacker_uid: "Snow" }],
    active_attacks: [{ attacker_uid: "Ice", expires_at: 115, target_position: 1 }],
  };
  const presence = { server_time: 100, received: Date.now(), members: [
    { uid: "Ash", status: "scouting", target: "a-1", idle_at: 110 },
    { uid: "Ice", status: "online" }, { uid: "Snow", status: "online" },
    { uid: "Flint", status: "coding", target: "b-1", started_at: 40 },
    { uid: "Shade", status: "idle" }, { uid: "Sun", status: "online" },
  ].map(item => ({ expires_at: 130, ...item })) };
  const base = { slot_position: 2, reservation: { uid: "Ash", expires_at: 112 } };
  const props = { war, presence, roster, targets: [base], onSelect: vi.fn() };
  const { rerender } = render(<ClanAttackAvailability {...props} />);
  expect(screen.queryByText(/Available warriors/)).toBeNull();
  screen.getByText("Offline");
  screen.getByText("Attacking · Base 1");
  screen.getByText(/Coding · Sapphire · Base 1/);
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.getByText(/1:01/).getAttribute("aria-live")).toBe("off");
  rerender(<ClanAttackAvailability {...props} leader />);
  fireEvent.click(screen.getByText("Available warriors · 2"));
  screen.getByText("6 attacks left");
  screen.getByText("Scouting · Ruby · Base 1");
  screen.getByText("Sun");
  for (const name of ["Ice", "Snow", "Flint", "Shade", "Ember"]) expect(screen.queryByText(name)).toBeNull();
  fireEvent.click(screen.getByText("Reserved · Base 2"));
  expect(props.onSelect).toHaveBeenCalledWith(base);
  act(() => vi.advanceTimersByTime(10000));
  screen.getByText("Available warriors · 1");
  act(() => vi.advanceTimersByTime(19000));
  screen.getByText("No warriors available right now.");
});

it("renews without sending input, wakes on reconnect and isolates account and target changes", async () => {
  vi.useFakeTimers();
  const pulse = vi.spyOn(api, "clanPresence").mockResolvedValue({ server_time: 100, members: [] });
  const { rerender, unmount } = renderHook(({ uid, target }) => useClanPresence("w", uid, "battle", "coding", target),
    { initialProps: { uid: "ash", target: "b-1" } });
  const first = pulse.mock.calls[0][1].session;
  await act(async () => vi.advanceTimersByTimeAsync(10000));
  expect(pulse).toHaveBeenLastCalledWith("w", { activity: "coding", target: "b-1", session: first, interacted: false });
  fireEvent.keyDown(window, { key: "secret" });
  await act(async () => window.dispatchEvent(new Event("online")));
  expect(pulse).toHaveBeenLastCalledWith("w", { activity: "coding", target: "b-1", session: first, interacted: true });
  rerender({ uid: "ash", target: "b-2" });
  expect(pulse).toHaveBeenCalledWith("w", { activity: "leave", session: first });
  const second = pulse.mock.calls.at(-1)[1];
  expect(second.target).toBe("b-2");
  rerender({ uid: "snow", target: "b-2" });
  expect(pulse.mock.calls.at(-1)[1].session).not.toBe(second.session);
  unmount();
  expect(pulse.mock.calls.at(-1)[1].activity).toBe("leave");
});
