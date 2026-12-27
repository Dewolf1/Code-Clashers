import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import EloChart from "@/components/EloChart";

afterEach(cleanup);

const snapshot = (over = {}) => ({
  timestamp: "2026-12-01T00:00:00Z",
  elo: 1200,
  ...over,
});

it("does not display undefined for a snapshot without a delta", () => {
  const { container } = render(<EloChart history={[snapshot()]} />);

  expect(screen.getByText(/1200 ELO/)).toBeTruthy();
  expect(container.textContent).not.toContain("undefined");
  expect(container.querySelector("[data-direction]")).toBeNull();
});

it.each([
  [12, "+12", "1"],
  [-8, "-8", "-1"],
  [0, "0", "0"],
])("shows a finite delta of %s as %s", (delta, label, direction) => {
  const { container } = render(
    <EloChart history={[snapshot({ delta })]} />,
  );

  const shown = container.querySelector("[data-direction]");
  expect(shown?.textContent).toBe(label);
  expect(shown?.getAttribute("data-direction")).toBe(direction);
});

it("hides a non-finite delta", () => {
  const { container } = render(
    <EloChart history={[snapshot({ delta: Number.NaN })]} />,
  );

  expect(container.querySelector("[data-direction]")).toBeNull();
  expect(container.textContent).not.toContain("NaN");
});
