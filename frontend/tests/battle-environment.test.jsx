import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import BattleEnvironment, { landscapeFor } from "@/components/BattleEnvironment";
import { sounds } from "@/lib/sounds";

afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

it("uses the war identity across reconnects, perspectives and replay steps", () => {
  const ids = ["a","b","c","d"];
  expect(new Set(ids.map(id => landscapeFor(id)[0])).size).toBe(4);
  const war = { war_id:"a", status:"battle", server_now:"2026-09-23T13:00:00Z" };
  const map = (snapshot, at) => <BattleEnvironment war={snapshot} replayAt={at}><button>Base</button></BattleEnvironment>;
  const { container, rerender } = render(map(war));
  const field = container.firstChild;
  const theme = field.dataset.theme;
  expect(field.dataset.light).toBe("Daylight");
  rerender(map({ ...war, status:"ended", clan_a_id:"rival" }, Date.UTC(2026,8,23,23)));
  expect(field.dataset.light).toBe("Moonlight");
  expect(field.dataset.theme).toBe(theme);
  rerender(map({ ...war, status:"ended" }));
  expect(field.dataset.light).toBe("Afterglow");
  rerender(map({ ...war, status:"preparation" }));
  expect(field.dataset.light).toBe("First light");
});

it("remembers low effects and stops optional wind on mute and unmount", () => {
  const stop = vi.fn();
  const wind = vi.spyOn(sounds,"startWind").mockReturnValue(stop);
  const muted = vi.spyOn(sounds,"getMuted").mockReturnValue(false);
  const map = <BattleEnvironment war={{war_id:"b"}} />;
  const first = render(map);
  fireEvent.click(screen.getByText("Low effects"));
  expect(wind).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Ambience"));
  expect(wind).toHaveBeenCalledTimes(1);
  muted.mockReturnValue(true);
  window.dispatchEvent(new Event("coc:sound-change"));
  expect(stop).toHaveBeenCalledTimes(1);
  muted.mockReturnValue(false);
  window.dispatchEvent(new Event("coc:sound-change"));
  first.unmount();
  expect(stop).toHaveBeenCalledTimes(2);
  render(map);
  expect(screen.getByText("Low effects").getAttribute("aria-pressed")).toBe("true");
});
