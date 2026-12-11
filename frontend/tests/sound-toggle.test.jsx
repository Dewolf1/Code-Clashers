import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SoundToggle from "@/components/SoundToggle";
import { sounds } from "@/lib/sounds";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("exposes a stable mute control name and updates the pressed state from the keyboard", async () => {
  vi.spyOn(sounds, "getMuted").mockReturnValue(false);
  vi.spyOn(sounds, "toggleMute").mockReturnValueOnce(true).mockReturnValueOnce(false);
  const playClick = vi.spyOn(sounds, "playClick").mockImplementation(() => {});
  const user = userEvent.setup();
  render(<SoundToggle />);

  const mute = () => screen.getByRole("button", { name: "Mute sound effects" });
  expect(mute().getAttribute("aria-pressed")).toBe("false");

  await user.tab();
  expect(document.activeElement).toBe(mute());
  await user.keyboard("[Space]");
  expect(mute().getAttribute("aria-pressed")).toBe("true");
  expect(playClick).not.toHaveBeenCalled();

  await user.keyboard("[Enter]");
  expect(mute().getAttribute("aria-pressed")).toBe("false");
  expect(playClick).toHaveBeenCalledOnce();
});

it("reflects an already muted sound engine when mounted", () => {
  vi.spyOn(sounds, "getMuted").mockReturnValue(true);
  render(<SoundToggle />);
  expect(screen.getByRole("button", { name: "Mute sound effects" }).getAttribute("aria-pressed")).toBe("true");
});
