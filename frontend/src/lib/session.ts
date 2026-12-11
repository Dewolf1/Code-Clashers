export const demoMode = process.env.NEXT_PUBLIC_AUTH_MODE === "demo" ||
  (!process.env.NEXT_PUBLIC_AUTH_MODE && process.env.NODE_ENV !== "production");

export async function sessionToken() {
  if (demoMode) return localStorage.getItem("coc_auth_token") || "dev_warrior_01";
  const { auth } = await import("./firebase");
  await auth.authStateReady();
  return auth.currentUser?.getIdToken() ?? null;
}

export function selectWarrior(handle: string) {
  if (!demoMode) throw new Error("Demo accounts are disabled");
  const name = handle.trim().replace(/^dev_/, "");
  if (!/^[a-zA-Z0-9_]{2,32}$/.test(name)) throw new Error("Use 2–32 letters, numbers or underscores.");
  localStorage.setItem("coc_auth_token", "dev_" + name);
}
