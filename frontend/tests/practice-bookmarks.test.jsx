import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PracticeArena from "@/components/PracticeArena";
import { useUser } from "@/context/UserContext";
import { api } from "@/lib/api";

vi.mock("@/context/UserContext", () => ({ useUser: vi.fn() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const challenges = [
  { problem_id: "sum", title: "Two Sum", difficulty: "easy", category: "Arrays" },
  { problem_id: "palindrome", title: "Palindrome", difficulty: "medium", category: "Strings" },
];

const bookmark = (title) => screen.getByRole("button", { name: `Bookmark ${title}` });
const savedFilter = () => screen.getByRole("button", { name: "Saved", exact: true });
const identity = (uid) => ({ user: { uid }, loading: false });

beforeEach(() => {
  window.history.replaceState(null, "", "/problems");
  useUser.mockReturnValue(identity("ember"));
  vi.spyOn(api, "listProblems").mockResolvedValue(challenges);
  vi.spyOn(api, "getPracticeProgress").mockResolvedValue({ entries: [{ problem_id: "sum", solved: true }] });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

it("saves a challenge with the keyboard, restores it after remount, and removes it from Saved", async () => {
  const user = userEvent.setup();
  const view = render(<PracticeArena />);
  await screen.findByRole("link", { name: /Two Sum/ });

  bookmark("Two Sum").focus();
  await user.keyboard("[Space]");
  expect(bookmark("Two Sum").getAttribute("aria-pressed")).toBe("true");

  view.unmount();
  render(<PracticeArena />);
  await screen.findByRole("link", { name: /Two Sum/ });
  expect(bookmark("Two Sum").getAttribute("aria-pressed")).toBe("true");
  await user.click(savedFilter());
  expect(new URLSearchParams(window.location.search).get("saved")).toBe("1");

  cleanup();
  render(<PracticeArena />);
  await screen.findByRole("link", { name: /Two Sum/ });
  expect(screen.queryByRole("link", { name: /Palindrome/ })).toBeNull();
  await user.click(bookmark("Two Sum"));
  screen.getByText(/No bookmarks yet/);
  expect(document.activeElement).toBe(savedFilter());
});

it("combines Saved with search, difficulty and progress and isolates warriors", async () => {
  const user = userEvent.setup();
  const view = render(<PracticeArena />);
  await screen.findByRole("link", { name: /Palindrome/ });
  await user.click(bookmark("Two Sum"));
  await user.click(bookmark("Palindrome"));

  window.history.replaceState(null, "", "/problems?saved=1&difficulty=easy&q=arrays&status=solved");
  view.rerender(<PracticeArena />);
  await screen.findByRole("progressbar", { name: "Challenges solved" });
  expect(screen.getByRole("link", { name: /Two Sum/ })).toBeTruthy();
  expect(screen.queryByRole("link", { name: /Palindrome/ })).toBeNull();

  useUser.mockReturnValue(identity("river"));
  view.rerender(<PracticeArena />);
  expect(screen.queryByRole("link", { name: /Two Sum/ })).toBeNull();
  await screen.findByText(/No bookmarks yet/);

  useUser.mockReturnValue(identity("ember"));
  view.rerender(<PracticeArena />);
  await screen.findByRole("link", { name: /Two Sum/ });
  expect(bookmark("Two Sum").getAttribute("aria-pressed")).toBe("true");
});
