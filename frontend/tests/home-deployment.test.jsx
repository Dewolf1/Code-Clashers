import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import GameHome from "@/components/GameHome";
import { api } from "@/lib/api";

vi.mock("@/context/UserContext", () => ({
  useUser: () => ({ user: { clan_id: "ember" } }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("resumes the matched war across refreshes and removes the link when the war ends", async () => {
  const war = { war_id: "winter", clan_a_id: "ember", clan_b_id: "river",
    clan_b_name: "River", war_size: 5, status: "preparation" };
  const lookup = vi.spyOn(api, "getActiveWar").mockResolvedValueOnce(war)
    .mockRejectedValueOnce(new Error("Disconnected"))
    .mockResolvedValueOnce({ ...war, status: "battle" }).mockResolvedValue(null);
  render(<GameHome />);
  const resume = () => screen.queryByRole("link", { name: /Resume War/ });
  await screen.findByText("Preparation Day · 5v5");
  expect(lookup).toHaveBeenCalledWith("ember");
  expect(resume().getAttribute("href")).toBe("/wars/winter");
  fireEvent.focus(window);
  await waitFor(() => expect(lookup).toHaveBeenCalledTimes(2));
  expect(resume()).toBeTruthy();
  fireEvent.focus(window);
  await screen.findByText("Battle Day · 5v5");
  fireEvent.focus(window);
  await waitFor(() => expect(resume()).toBeNull());
});
