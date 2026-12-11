import { expect, it, vi } from "vitest";

vi.mock("@/lib/firebase", () => ({
  auth: { authStateReady: vi.fn(), currentUser: { getIdToken: vi.fn().mockResolvedValue("signed") } },
}));

it("ignores saved demo identities in Firebase mode and refreshes credentials", async () => {
  vi.stubEnv("NEXT_PUBLIC_AUTH_MODE","firebase");
  try {
    localStorage.setItem("coc_auth_token","dev_stale");
    const {auth} = await import("@/lib/firebase");
    const {sessionToken, selectWarrior} = await import("@/lib/session");
    expect(() => selectWarrior("wolf")).toThrow();
    expect(await sessionToken()).toBe("signed");
    auth.currentUser.getIdToken.mockResolvedValue("renewed");
    expect(await sessionToken()).toBe("renewed");
    auth.currentUser = null;
    expect(await sessionToken()).toBeNull();
  } finally {
    vi.unstubAllEnvs();
    localStorage.clear();
  }
});
