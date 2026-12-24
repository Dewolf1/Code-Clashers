import { expect, it, vi } from "vitest";
import { watchWarSnapshot } from "@/lib/war-sync";

it("refreshes two war rooms and catches up after one misses an attack and spell", async () => {
  const initial = { attacks: [], spells: [], status: "battle" };
  const updated = { attacks: [{ stars_earned: 3 }], spells: [{ spell_type: "freeze" }], status: "battle" };
  const ended = { ...updated, status: "ended" };
  let finish;
  const slowRead = new Promise((resolve) => { finish = resolve; });
  const read = vi.fn().mockResolvedValueOnce(initial).mockReturnValueOnce(slowRead)
    .mockResolvedValueOnce(updated).mockResolvedValue(ended);
  const connected = vi.fn();
  const reconnecting = vi.fn();
  const first = watchWarSnapshot(read, connected, vi.fn());
  const second = watchWarSnapshot(read, reconnecting, vi.fn());

  try {
    await first.refresh();
    const delayed = second.refresh();
    await first.refresh();
    expect(connected).toHaveBeenLastCalledWith(updated);

    // Opening the stream again and receiving a phase update during the read
    // should queue a single catch-up snapshot.
    await second.refresh();
    await second.refresh();
    finish(initial);
    await delayed;
    expect(reconnecting.mock.calls).toEqual([[initial], [ended]]);
    expect(read).toHaveBeenCalledTimes(4);
  } finally {
    first.stop();
    second.stop();
  }
});

it("verifies against a fresh read after pending polling and cancels on unmount", async () => {
  let finish;
  const read = vi.fn().mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
    .mockResolvedValueOnce("latest");
  const watcher = watchWarSnapshot(read, vi.fn(), vi.fn());
  const poll = watcher.refresh();
  const verification = watcher.verify();
  finish("old");
  await poll;
  expect(await verification).toBe("latest");
  const abandoned = watcher.verify();
  watcher.stop();
  expect(await abandoned).toBeNull();
});
