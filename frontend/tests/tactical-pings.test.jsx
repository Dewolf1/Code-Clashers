import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import WarChatHUD from "@/components/WarChatHUD";
import BattleTerritory from "@/components/BattleTerritory";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const bases = [{ key: "a-1", label: "Ash · Base 1" }, { key: "b-1", label: "Ice · Base 1" }];
const war = {
  clan_a_id: "a", clan_b_id: "b", status: "battle", attacks: [], spells: [],
  problems: ["a", "b"].map(assigned_to_clan => ({ assigned_to_clan, slot_position: 1, title: "Tower" })),
};

function setup() {
  let socket;
  vi.stubGlobal("WebSocket", class {
    static OPEN = 1;
    readyState = 1;
    send = vi.fn();
    close = vi.fn();
    constructor() { socket = this; }
  });
  const inspect = vi.fn();
  function Room({ uid = "ash", selected = "b-1" }) {
    const [host, setHost] = useState(null);
    const [pings, setPings] = useState([]);
    return <>
      <div ref={setHost} />
      {["a", "b"].map(side => <BattleTerritory key={side} side={side} war={war} pings={pings}
        showBattleIntel selected={selected} onSelect={inspect} />)}
      <WarChatHUD key={uid} uid={uid} warId="w" liveOrders bases={bases} selected={selected}
        pingHost={host} onPings={setPings} onInspect={inspect} />
    </>;
  }
  const { rerender } = render(<Room />);
  const receive = message => act(() => socket.onmessage({ data: JSON.stringify(message) }));
  receive({ type: "connected" });
  return { receive, inspect, socket, change: props => rerender(<Room {...props} />) };
}

it("confirms the current territory, sends by keyboard and handles throttling", async () => {
  const { socket, receive, change } = setup();
  const user = userEvent.setup();
  await user.selectOptions(screen.getByLabelText("Clan ping"), "Need help");
  screen.getByText("Send “Need help” · Ice · Base 1");
  change({ selected: "a-1" });
  expect(screen.queryByText(/Send “/)).toBeNull();
  await user.selectOptions(screen.getByLabelText("Clan ping"), "Use spell");
  await user.tab();
  await user.keyboard("{Enter}");
  expect(socket.send).toHaveBeenCalledWith(JSON.stringify({ type: "ping", action: "Use spell", target: "a-1" }));
  receive({ type: "ping_error", text: "Ping cooling down.", retry_ms: 1200 });
  screen.getByText("Try again in 2s.");
});

it("stacks pings without moving selection, keeps linked history and never restarts a duplicate", () => {
  vi.useFakeTimers();
  const { receive, inspect, change } = setup();
  const ping = { type: "ping", id: "1", sender: "Alex", text: "Avoid", target: "a-1", remaining_ms: 15000 };
  receive(ping);
  act(() => vi.advanceTimersByTime(10000));
  receive(ping);
  receive({ ...ping, id: "2", sender: "Bea", text: "Attack here", remaining_ms: 1500 });
  screen.getByText("+1");
  const base = screen.getByRole("button", { name: /Alex · Avoid, Bea · Attack here/, pressed: false });
  expect(inspect).not.toHaveBeenCalled();
  fireEvent.click(base);
  expect(inspect).toHaveBeenCalledWith("a-1");
  act(() => vi.advanceTimersByTime(1500));
  screen.getByText("Avoid", { selector: ".map-ping" });
  act(() => vi.advanceTimersByTime(3500));
  expect(screen.queryByText("Avoid", { selector: ".map-ping" })).toBeNull();
  fireEvent.click(screen.getByText("Clan Comms"));
  fireEvent.click(screen.getByText("Avoid · Ash · Base 1 →"));
  expect(inspect.mock.calls).toEqual([["a-1"], ["a-1"]]);
  receive({ ...ping, id: "3" });
  screen.getByText("Avoid", { selector: ".map-ping" });
  change({ uid: "other" });
  expect(screen.queryByText("Avoid", { selector: ".map-ping" })).toBeNull();
});
