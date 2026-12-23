import { afterEach, expect, it, vi } from "vitest";

const key = "coc_sound_muted";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(key);
  vi.resetModules();
});

it("initializes and toggles mute when accessing browser storage throws", async () => {
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("Storage is blocked", "SecurityError");
  });
  const { sounds } = await import("@/lib/sounds");

  expect(sounds.getMuted()).toBe(false);
  expect(sounds.toggleMute()).toBe(true);
  expect(sounds.getMuted()).toBe(true);
  expect(sounds.toggleMute()).toBe(false);
  expect(sounds.getMuted()).toBe(false);
});

it("keeps the in-memory mute state if a preference write fails", async () => {
  localStorage.setItem(key, "true");
  const { sounds } = await import("@/lib/sounds");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Storage is full", "QuotaExceededError");
  });

  expect(sounds.getMuted()).toBe(true);
  expect(sounds.toggleMute()).toBe(false);
  expect(sounds.getMuted()).toBe(false);
  expect(localStorage.getItem(key)).toBe("true");
});

it("persists mute changes and restores them on initialization", async () => {
  const { sounds } = await import("@/lib/sounds");
  expect(sounds.toggleMute()).toBe(true);
  expect(localStorage.getItem(key)).toBe("true");

  vi.resetModules();
  const { sounds: restored } = await import("@/lib/sounds");
  expect(restored.getMuted()).toBe(true);
  expect(restored.toggleMute()).toBe(false);
  expect(localStorage.getItem(key)).toBe("false");
});

it("keeps live battle cues silent while muted or when the browser blocks audio", async () => {
  const { sounds } = await import("@/lib/sounds");
  const init = vi.spyOn(sounds, "initContext").mockImplementation(() => {
    throw new Error("Blocked");
  });
  sounds.toggleMute();
  sounds.playBattleCue("lead");
  expect(init).not.toHaveBeenCalled();
  sounds.toggleMute();
  expect(() => sounds.playBattleCue("tick")).not.toThrow();
  expect(init).toHaveBeenCalledOnce();
});
