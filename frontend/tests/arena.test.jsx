import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import StarRating from "@/components/StarRating";
import BattleTimer from "@/components/BattleTimer";
import CodeEditor from "@/components/CodeEditor";
import LeaderboardTable from "@/components/LeaderboardTable";
import WarChatHUD from "@/components/WarChatHUD";
import AccountDialog from "@/components/AccountDialog";
import { ToastProvider, toast } from "@/context/ToastContext";
import { useCountUp } from "@/hooks/useCountUp";
import { UserProvider, useUser } from "@/context/UserContext";
import { api } from "@/lib/api";
import { selectWarrior, sessionToken } from "@/lib/session";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([0,1,2,3])("lights exactly %i stars", stars => {
  render(<StarRating stars={stars} animate />);
  const row = screen.getByRole("img", { name: stars + " out of 3 stars" });
  expect(row.querySelectorAll(".animate-star-slam")).toHaveLength(stars);
  expect(row.querySelectorAll('[style*="drop-shadow"]')).toHaveLength(stars);
});

it("counts down through the danger threshold and stops at zero", () => {
  vi.useFakeTimers();
  const {container, rerender} = render(<BattleTimer targetTime={Date.now()+301000} />);
  screen.getByText("00:05:01");
  act(() => vi.advanceTimersByTime(2000));
  screen.getByText("00:04:59");
  expect(container.firstChild.classList.contains("animate-hud-danger")).toBe(true);
  act(() => vi.advanceTimersByTime(300000));
  screen.getByText("00:00:00");
  expect(container.firstChild.classList.contains("animate-hud-danger")).toBe(false);
  // The interval is stopped at expiry, so no further ticks are scheduled.
  expect(vi.getTimerCount()).toBe(0);
  act(() => vi.advanceTimersByTime(5000));
  screen.getByText("00:00:00");
  expect(vi.getTimerCount()).toBe(0);

  // A replacement deadline restarts the countdown.
  rerender(<BattleTimer targetTime={Date.now() + 60000} />);
  screen.getByText("00:01:00");
  expect(vi.getTimerCount()).toBe(1);
  act(() => vi.advanceTimersByTime(2000));
  screen.getByText("00:00:58");

  // An already-expired deadline does not schedule an interval.
  rerender(<BattleTimer targetTime={Date.now() - 1000} />);
  screen.getByText("00:00:00");
  expect(vi.getTimerCount()).toBe(0);
  act(() => vi.advanceTimersByTime(5000));
  screen.getByText("00:00:00");
  expect(vi.getTimerCount()).toBe(0);
});

it("resets timer when deadline is removed or invalid and resumes on valid replacement", () => {
  vi.useFakeTimers();
  const { container, rerender } = render(<BattleTimer targetTime={Date.now() + 120000} />);
  screen.getByText("00:02:00");
  expect(container.firstChild.classList.contains("animate-hud-danger")).toBe(true);

  rerender(<BattleTimer targetTime={null} />);
  screen.getByText("00:00:00");
  expect(container.firstChild.classList.contains("animate-hud-danger")).toBe(false);

  rerender(<BattleTimer targetTime="not-a-valid-date" />);
  screen.getByText("00:00:00");
  expect(container.firstChild.classList.contains("animate-hud-danger")).toBe(false);

  rerender(<BattleTimer targetTime={Date.now() + 600000} />);
  screen.getByText("00:10:00");
  act(() => vi.advanceTimersByTime(2000));
  screen.getByText("00:09:58");
});

it("rounds remaining seconds up through minute rollovers and the final fraction of a second", () => {
  vi.useFakeTimers();
  const { rerender } = render(<BattleTimer targetTime={Date.now() + 59900} />);
  screen.getByText("00:01:00");
  act(() => vi.advanceTimersByTime(1000));
  screen.getByText("00:00:59");

  rerender(<BattleTimer targetTime={Date.now() + 900} />);
  screen.getByText("00:00:01");
  act(() => vi.advanceTimersByTime(1000));
  screen.getByText("00:00:00");
  expect(vi.getTimerCount()).toBe(0);
});

it("orders standings, maps tiers and completes the animated rating", () => {
  vi.useFakeTimers();
  render(<LeaderboardTable entries={[{rank:2,uid:"b",name:"River",elo_rating:1200},
    {rank:1,uid:"a",name:"Ember",elo_rating:1700}]} />);
  expect(screen.getAllByRole("row")[1].textContent).toContain("Ember");
  screen.getByText("Champion");
  screen.getByText("Silver");
  act(() => vi.advanceTimersByTime(600));
  screen.getByText("1700");
});

it.each([0, -100])("jumps straight to the target when the duration is %i", (duration) => {
  vi.useFakeTimers();
  const values = [];
  const { result, rerender } = renderHook((props) => {
    const count = useCountUp(props.target, props.duration);
    values.push(count);
    return count;
  }, { initialProps: { target: 100, duration } });
  // No frames have been advanced, so the update was immediate.
  expect(result.current).toBe(100);

  // A later animation must start from the reached target, not from NaN.
  rerender({ target: 200, duration: 500 });
  act(() => vi.advanceTimersByTime(100));
  expect(result.current).toBeGreaterThan(100);
  expect(result.current).toBeLessThan(200);
  act(() => vi.advanceTimersByTime(500));
  expect(result.current).toBe(200);
  expect(values.some(Number.isNaN)).toBe(false);
});

it("authenticates clan chat, ignores malformed frames, deduplicates events and disconnects", async () => {
  let socket;
  vi.stubGlobal("WebSocket", class {
    static OPEN = 1;
    readyState = 1;
    send = vi.fn();
    close = vi.fn();
    constructor() { socket = this; }
  });
  render(<WarChatHUD warId="w1" uid="dev_omega_01" />);
  const toggle = screen.getByRole("button", {name:"Clan Comms"});
  selectWarrior("omega_01");
  await userEvent.click(toggle);
  await socket.onopen();
  expect(socket.send).toHaveBeenCalledWith(JSON.stringify({token:"dev_omega_01"}));
  act(() => {
    for (const data of [
      "{broken", "null", "42", "[]", new ArrayBuffer(2),
      JSON.stringify({ type: "unknown", text: "Unsupported frame" }),
      JSON.stringify({ type: "chat", sender: "Ally", text: { invalid: true } }),
      JSON.stringify({ type: "chat", sender: { invalid: true }, text: "Invalid sender" }),
      JSON.stringify({ type: "event", id: {}, text: "Invalid event ID" }),
      ...[
        { type: "connected" },
        { type: "chat", sender: "Ally", text: "Ready" },
        ...Array(2).fill({ type: "event", id: "1", text: "Base 3 · 2 stars" }),
      ].map((frame) => JSON.stringify(frame)),
    ]) {
      socket.onmessage({ data });
    }
  });
  screen.getByText("Ready");
  screen.getByText("Base 3 · 2 stars");
  expect(screen.getByRole("log").querySelectorAll(".prep-message")).toHaveLength(2);
  await userEvent.click(toggle);
  expect(socket.close).toHaveBeenCalled();
  expect(screen.queryByRole("log")).toBeNull();
});

it("dismisses a shared toast", async () => {
  render(<ToastProvider />);
  act(() => toast.success("Claimed"));
  screen.getByText("Claimed");
  await userEvent.click(screen.getByLabelText("Dismiss notification"));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("refreshes profile and tier after changing warriors", async () => {
  vi.spyOn(api, "getMe").mockImplementation(async () => ({uid:await sessionToken(),elo_rating:1450}));
  function Identity() {
    const { uid, tier, refreshUser } = useUser();
    return <button onClick={refreshUser}>{uid} {tier.label}</button>;
  }
  render(<UserProvider><Identity /></UserProvider>);
  await screen.findByText("dev_warrior_01 Platinum");
  act(() => selectWarrior("omega_01"));
  await screen.findByText("dev_omega_01 Platinum");
});

it("rejects invalid custom identities before saving", async () => {
  vi.spyOn(api,"getMe").mockResolvedValue({uid:"dev_warrior_01",username:"Wolf"});
  render(<UserProvider><AccountDialog /></UserProvider>);
  const dialog = document.querySelector("dialog");
  dialog.showModal = () => dialog.setAttribute("open","");
  await userEvent.click(screen.getByLabelText("Warrior account"));
  await userEvent.type(screen.getByLabelText("Custom warrior handle"),"bad/name");
  await userEvent.click(screen.getByText("Switch warrior"));
  await screen.findByRole("alert");
  expect(localStorage.getItem("coc_auth_token")).toBeNull();
});

it("shows the current challenge input hint instead of Two Sum in custom sandbox", async () => {
  const palindromeProblem = {
    problem_id: "prob_valid_palindrome",
    examples: [{ input: "Never odd or even", output: "true" }],
  };
  render(<CodeEditor problem={palindromeProblem} />);
  await userEvent.click(screen.getByRole("button", { name: "Run Output" }));
  const inputBox = screen.getByLabelText("Custom standard input");
  expect(inputBox.getAttribute("placeholder")).toBe("Never odd or even");
  await userEvent.clear(inputBox);
  expect(inputBox.getAttribute("placeholder")).not.toContain("2,7,11,15");
});

it("shares the attached territory and slot even after selection changes", async () => {
  let socket;
  vi.stubGlobal("WebSocket", class {
    static OPEN = 1;
    readyState = 1;
    send = vi.fn();
    close = vi.fn();
    constructor() { socket = this; }
  });
  const props = {
    warId: "winter", uid: "ash", onInspect: vi.fn(),
    bases: [{ key: "a-1", label: "Ember · Base 1" }, { key: "b-1", label: "River · Base 1" }],
  };
  const { rerender } = render(<WarChatHUD {...props} selected="b-1" />);
  await userEvent.click(screen.getByText("Clan Comms"));
  const receive = (frame) => act(() => socket.onmessage({ data: JSON.stringify(frame) }));
  receive({ type: "connected" });
  await userEvent.click(screen.getByText(/Attach target · River/));
  rerender(<WarChatHUD {...props} selected="a-1" />);
  await userEvent.type(screen.getByLabelText("Clan message"), "Use freeze");
  await userEvent.click(screen.getByLabelText("Send message"));
  expect(socket.send).toHaveBeenCalledWith(JSON.stringify({ text: "[base:b-1] Use freeze" }));
  await userEvent.click(screen.getByText(/Attach target · Ember/));
  await userEvent.click(screen.getByLabelText("Send message"));
  expect(socket.send).toHaveBeenCalledWith(JSON.stringify({ text: "[base:a-1]" }));
  receive({ type: "chat", sender: "Ally", text: "[base:a-99] Missing" });
  screen.getByText("[base:a-99] Missing");
  receive({ type: "chat", sender: "Ally", text: "[base:b-1] Use freeze" });
  screen.getByText("Use freeze");
  await userEvent.click(screen.getByText("River · Base 1 →"));
  expect(props.onInspect).toHaveBeenCalledWith("b-1");
  expect(screen.queryByRole("log")).toBeNull();
});

it("alerts affected warriors with chat closed and opens the ordered base", async () => {
  let socket;
  vi.stubGlobal("WebSocket", class {
    close = vi.fn();
    constructor() { socket = this; }
  });
  const inspect = vi.fn();
  render(<WarChatHUD warId="winter" uid="ash" liveOrders onInspect={inspect}
    bases={[{ key: "b-1", label: "River · Base 1" }]} />);
  const notify = (id, uid) => act(() => socket.onmessage({ data: JSON.stringify({
    type: "event", target: "b-1", affected: [uid], text: "Base 1 · Priority", id,
  }) }));
  notify("first", "mate");
  expect(screen.queryByText("Base 1 · Priority")).toBeNull();
  notify("second", "ash");
  screen.getByText("Base 1 · Priority");
  await userEvent.click(screen.getByText("Clan Comms"));
  await userEvent.click(screen.getAllByText("River · Base 1 →")[1]);
  expect(inspect).toHaveBeenCalledWith("b-1");
  expect(screen.queryByText("Base 1 · Priority")).toBeNull();
});

it("reserves the final minute and sound cues for Battle Day and stops at expiry", async () => {
  vi.useFakeTimers();
  const { sounds } = await import("@/lib/sounds");
  const cue = vi.spyOn(sounds, "playBattleCue").mockImplementation(() => {});
  const end = Date.now() + 61000;
  const { container, rerender } = render(<BattleTimer battleDay targetTime={end} />);
  expect(screen.queryByText("Final minute")).toBeNull();
  act(() => vi.advanceTimersByTime(1000));
  screen.getByText("Final minute");
  expect(cue).toHaveBeenCalledWith("minute");
  expect(container.firstChild.dataset.countdown).toBe("minute");
  act(() => vi.advanceTimersByTime(50000));
  expect(container.firstChild.dataset.countdown).toBe("seconds");
  expect(cue).toHaveBeenLastCalledWith("tick");
  act(() => vi.advanceTimersByTime(10000));
  expect(cue).toHaveBeenCalledTimes(7);
  expect(container.querySelector(".battle-timer__fuse")).toBeNull();
  screen.getByText("00:00:00");
  rerender(<BattleTimer targetTime={Date.now() + 61000} />);
  act(() => vi.advanceTimersByTime(61000));
  expect(cue).toHaveBeenCalledTimes(7);
});

it("marks a shared route stale and opens the selected enemy base", async () => {
  let socket;
  vi.stubGlobal("WebSocket", class {
    close = vi.fn();
    constructor() { socket = this; }
  });
  const inspect = vi.fn();
  render(<WarChatHUD warId="winter" uid="ash" liveOrders onInspect={inspect} planningRevision="new"
    bases={[{ key: "b-2", label: "River · Base 2" }]} />);
  act(() => socket.onmessage({ data: JSON.stringify({
    type: "chat", sender: "Scout", text: "Projected 14–12", revision: "old",
    route: [{ target: "b-2", name: "Ash", stars: 3, destruction: 100 }],
  }) }));
  await userEvent.click(screen.getByText("Clan Comms"));
  screen.getByText(/Battle changed/);
  await userEvent.click(screen.getByText(/Ash → Base 2/));
  expect(inspect).toHaveBeenCalledWith("b-2");
});
