import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Navbar from "@/components/Navbar";
import { sounds } from "@/lib/sounds";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("@/context/SocialContext", () => ({ useSocial: () => ({ unread: [] }) }));
vi.mock("@/context/UserContext", () => ({ useUser: () => ({ user: null }) }));
vi.mock("@/components/AccountDialog", () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("names the mobile navigation toggle after its current action from the keyboard", async () => {
  vi.spyOn(sounds, "playClick").mockImplementation(() => {});
  const user = userEvent.setup();
  render(<Navbar />);

  const toggle = (name) => screen.getByRole("button", { name });
  const drawer = () => screen.queryByRole("navigation", { name: "Mobile Navigation" });

  expect(toggle("Open navigation menu").getAttribute("aria-expanded")).toBe("false");
  expect(drawer()).toBeNull();

  toggle("Open navigation menu").focus();
  await user.keyboard("[Enter]");
  expect(toggle("Close navigation menu").getAttribute("aria-expanded")).toBe("true");
  expect(drawer()).not.toBeNull();

  await user.keyboard("[Space]");
  expect(toggle("Open navigation menu").getAttribute("aria-expanded")).toBe("false");
  expect(drawer()).toBeNull();
});
