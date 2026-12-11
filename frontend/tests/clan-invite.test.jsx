import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ClanLobby from "@/components/ClanLobby";
import { api } from "@/lib/api";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

const firstLink = "/clans?invite=first";
const secondLink = "/clans?invite=second";
const link = () => screen.getByRole("textbox", { name: "Clan invite link" });
const copy = () => screen.getByRole("button", { name: "Copy", exact: true });

beforeEach(() => {
  vi.spyOn(api, "getWarLobby").mockResolvedValue({
    clan: { clan_id: "ember", name: "Ember", leader_uid: "leader", max_members: 15 },
    roster: [{ uid: "leader", name: "Leader", role: "leader", elo: 1200 }],
    player: { uid: "leader", clan_role: "leader" },
  });
  vi.spyOn(api, "getWarHistory").mockResolvedValue([]);
  vi.spyOn(api, "generateInviteLink")
    .mockResolvedValueOnce({ invite_url: firstLink })
    .mockResolvedValueOnce({ invite_url: secondLink });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function generate(user, path) {
  await user.click(await screen.findByRole("button", { name: "Get invite link" }));
  await screen.findByDisplayValue(new URL(path, window.location.origin).href);
}

it("clears copy feedback for a newly generated invite and keeps the manual fallback", async () => {
  const user = userEvent.setup();
  const clipboard = vi.spyOn(navigator.clipboard, "writeText")
    .mockResolvedValueOnce()
    .mockRejectedValueOnce(new Error("Clipboard denied"));
  render(<ClanLobby />);

  await generate(user, firstLink);
  await user.click(copy());
  await screen.findByText("Link copied");
  expect(clipboard).toHaveBeenLastCalledWith(new URL(firstLink, window.location.origin).href);

  await generate(user, secondLink);
  expect(screen.queryByText("Link copied")).toBeNull();
  screen.getByText("Invite valid for 24 hours.");
  await user.click(copy());
  await screen.findByText("Select and copy the link above.");
  expect(clipboard).toHaveBeenLastCalledWith(new URL(secondLink, window.location.origin).href);
  link().focus();
  expect(link().selectionStart).toBe(0);
  expect(link().selectionEnd).toBe(link().value.length);
});

it("ignores clipboard feedback from the previous invite when a copy finishes late", async () => {
  const user = userEvent.setup();
  let finishCopy;
  vi.spyOn(navigator.clipboard, "writeText").mockReturnValue(new Promise((resolve) => { finishCopy = resolve; }));
  render(<ClanLobby />);

  await generate(user, firstLink);
  await user.click(copy());
  await generate(user, secondLink);
  await act(async () => finishCopy());

  expect(screen.queryByText("Link copied")).toBeNull();
  screen.getByText("Invite valid for 24 hours.");
});
