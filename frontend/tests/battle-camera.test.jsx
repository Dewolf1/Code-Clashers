import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import BattleCamera from "@/components/BattleCamera";

afterEach(cleanup);

it("bounds zoom, retains it through live updates and resets without selecting a base", () => {
  const select = vi.fn();
  const map = large => <BattleCamera large={large} selected="a-1">
    <button onClick={select}>Gate</button>
  </BattleCamera>;
  const { rerender } = render(map(true));
  const zoom = screen.getByLabelText("Zoom in");
  for (let i = 0; i < 6; i++) fireEvent.click(zoom);
  expect(zoom.disabled).toBe(true);
  screen.getByText("200%");
  const viewport = screen.getByLabelText("Map viewport");
  viewport.scrollBy = vi.fn();
  fireEvent.keyDown(viewport, { key: "ArrowRight" });
  expect(viewport.scrollBy).toHaveBeenCalledWith(80, 0);
  screen.getByLabelText(/Minimap/);
  rerender(map(false));
  expect(screen.queryByLabelText(/Minimap/)).toBeNull();
  screen.getByText("200%");
  fireEvent.click(screen.getByText("Reset view"));
  screen.getByText("100%");
  expect(screen.getByLabelText("Zoom out").disabled).toBe(true);
  expect(select).not.toHaveBeenCalled();
});
