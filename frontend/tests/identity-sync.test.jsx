import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { UserProvider, useUser } from "@/context/UserContext";
import { api } from "@/lib/api";

const firebase = vi.hoisted(() => {
  vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "firebase");
  return { onAuthStateChanged: vi.fn(), unsubscribe: vi.fn() };
});

vi.mock("@/lib/firebase", () => ({ auth: firebase }));

function Identity() {
  const { user, loading, refreshUser } = useUser();
  return <>
    <output>{loading ? "Loading profile" : user?.username || "Signed out"}</output>
    <button onClick={refreshUser}>Refresh profile</button>
  </>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("clears a Firebase profile on sign-out and ignores a response from the previous account", async () => {
  let observe;
  firebase.onAuthStateChanged.mockImplementation((callback) => {
    observe = callback;
    callback({ uid: "ember" });
    return firebase.unsubscribe;
  });

  let finishOldRequest;
  const getMe = vi.spyOn(api, "getMe")
    .mockResolvedValueOnce({ uid: "ember", username: "Ember" })
    .mockReturnValueOnce(new Promise((resolve) => { finishOldRequest = resolve; }))
    .mockResolvedValueOnce({ uid: "river", username: "River" });

  const view = render(<UserProvider><Identity /></UserProvider>);
  await screen.findByText("Ember");
  act(() => screen.getByRole("button", { name: "Refresh profile" }).click());
  expect(getMe).toHaveBeenCalledTimes(2);

  act(() => observe(null));
  screen.getByText("Signed out");
  expect(screen.queryByText("Ember")).toBeNull();
  expect(getMe).toHaveBeenCalledTimes(2);

  act(() => observe({ uid: "river" }));
  await screen.findByText("River");
  await act(async () => finishOldRequest({ uid: "ember", username: "Ember" }));
  screen.getByText("River");
  expect(screen.queryByText("Ember")).toBeNull();

  view.unmount();
  expect(firebase.unsubscribe).toHaveBeenCalledOnce();
});
