import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PracticeArena from "@/components/PracticeArena";
import { useUser } from "@/context/UserContext";
import { api } from "@/lib/api";
import { practiceDraftKey } from "@/lib/practice";

vi.mock("@/context/UserContext", () => ({ useUser: vi.fn() }));
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  function subscribe(onChange) {
    window.addEventListener("practice-test-navigation", onChange);
    return () => window.removeEventListener("practice-test-navigation", onChange);
  }
  return {
    useSearchParams() {
      const search = useSyncExternalStore(subscribe, () => window.location.search);
      return new URLSearchParams(search);
    },
  };
});

const challenges = [
  { problem_id: "sum", title: "Two Sum", difficulty: "easy", category: "Arrays" },
  { problem_id: "palindrome", title: "Palindrome", difficulty: "medium", category: "Strings" },
];

const bookmark = (title) => screen.getByRole("button", { name: `Bookmark ${title}` });
const savedFilter = () => screen.getByRole("button", { name: "Saved", exact: true });
const identity = (uid) => ({ user: { uid }, loading: false });

beforeEach(() => {
  window.history.replaceState(null, "", "/problems");
  const replaceState = window.history.replaceState.bind(window.history);
  vi.spyOn(window.history, "replaceState").mockImplementation((...args) => {
    replaceState(...args);
    window.dispatchEvent(new Event("practice-test-navigation"));
  });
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

  await user.click(savedFilter());
  await user.click(screen.getByRole("button", { name: "easy" }));
  await user.type(screen.getByRole("searchbox"), "arrays");
  await user.selectOptions(screen.getByRole("combobox", { name: "Progress" }), "solved");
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

it("clears search, difficulty and progress with the keyboard and preserves other URL state", async () => {
  window.history.replaceState(null, "", "/problems?q=arrays&difficulty=easy&status=solved&source=home#catalog");
  const user = userEvent.setup();
  render(<PracticeArena />);
  await screen.findByRole("progressbar", { name: "Challenges solved" });
  expect(screen.queryByRole("link", { name: /Palindrome/ })).toBeNull();

  const clear = screen.getByRole("button", { name: "Clear filters" });
  clear.focus();
  await user.keyboard("[Enter]");

  const search = screen.getByRole("searchbox", { name: "Search challenges" });
  expect(search.value).toBe("");
  expect(document.activeElement).toBe(search);
  expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("combobox", { name: "Progress" }).value).toBe("");
  expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  screen.getByRole("link", { name: /Palindrome/ });
  expect(window.location.search + window.location.hash).toBe("?source=home#catalog");
});

it("counts Saved as a filter and clearing filters also leaves the Saved view", async () => {
  window.history.replaceState(null, "", "/problems?saved=1");
  localStorage.setItem("coc:practice:bookmarks:ember", JSON.stringify(["sum"]));
  const user = userEvent.setup();
  render(<PracticeArena />);
  await screen.findByRole("link", { name: /Two Sum/ });
  expect(screen.queryByRole("link", { name: /Palindrome/ })).toBeNull();

  // Saved on its own is enough to offer Clear filters.
  await user.click(screen.getByRole("button", { name: "Clear filters" }));

  screen.getByRole("link", { name: /Palindrome/ });
  expect(savedFilter().getAttribute("aria-pressed")).toBe("false");
  expect(window.location.search).toBe("");
  // The bookmark itself is kept, and focus returns to search as before.
  expect(bookmark("Two Sum").getAttribute("aria-pressed")).toBe("true");
  expect(document.activeElement).toBe(
    screen.getByRole("searchbox", { name: "Search challenges" }),
  );
  expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
});

it("clears Saved together with a search term", async () => {
  window.history.replaceState(null, "", "/problems?saved=1&q=missing");
  localStorage.setItem("coc:practice:bookmarks:ember", JSON.stringify(["sum"]));
  const user = userEvent.setup();
  render(<PracticeArena />);
  await screen.findByText("No bookmarked challenges match these filters.");

  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  screen.getByRole("link", { name: /Two Sum/ });
  screen.getByRole("link", { name: /Palindrome/ });
  expect(savedFilter().getAttribute("aria-pressed")).toBe("false");
  expect(window.location.search).toBe("");
});

it("shows a Go-only draft for the current warrior only", async () => {
  localStorage.setItem(`${practiceDraftKey("ember", "palindrome")}:go`, "package main");
  const view = render(<PracticeArena />);
  await screen.findByText("Draft saved");
  expect(screen.getByRole("link", { name: /Palindrome/ }).textContent).toContain("Draft saved");
  expect(screen.getByRole("link", { name: /Two Sum/ }).textContent).not.toContain("Draft saved");

  useUser.mockReturnValue({ user: { uid: "river" }, loading: false });
  view.rerender(<PracticeArena />);
  await screen.findByRole("link", { name: /Palindrome/ });
  // wait for the async progress/draft effect to settle for the new warrior
  await vi.waitFor(() => {
    expect(screen.getByRole("link", { name: /Palindrome/ }).textContent).not.toContain("Draft saved");
  });
});
