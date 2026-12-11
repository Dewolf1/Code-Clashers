export const demoMode = process.env.NEXT_PUBLIC_AUTH_MODE === "demo" ||
  (!process.env.NEXT_PUBLIC_AUTH_MODE && process.env.NODE_ENV !== "production");

const demoTokenKey = "coc_auth_token";
const demoSessionEvent = "coc:warrior-changed";

function readDemoWarrior() {
  return localStorage.getItem(demoTokenKey) || "dev_warrior_01";
}

export async function sessionToken() {
  if (demoMode) return readDemoWarrior();
  const { auth } = await import("./firebase");
  await auth.authStateReady();
  return auth.currentUser?.getIdToken() ?? null;
}

export function watchWarrior(onChange: (uid: string | null) => void) {
  if (demoMode) {
    function sync() {
      try {
        onChange(readDemoWarrior());
      } catch {
        onChange(null);
      }
    }
    function onStorage(event: StorageEvent) {
      if (event.storageArea === localStorage && (event.key === demoTokenKey || event.key === null)) sync();
    }
    window.addEventListener("storage", onStorage);
    window.addEventListener(demoSessionEvent, sync);
    sync();
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(demoSessionEvent, sync);
    };
  }

  let active = true;
  let unsubscribe: (() => void) | undefined;
  void import("./firebase").then(({ auth }) => {
    if (!active) return;
    unsubscribe = auth.onAuthStateChanged((user) => {
      if (active) onChange(user?.uid ?? null);
    });
  }).catch(() => { if (active) onChange(null); });

  return () => {
    active = false;
    unsubscribe?.();
  };
}

export function selectWarrior(handle: string) {
  if (!demoMode) throw new Error("Demo accounts are disabled");
  const name = handle.trim().replace(/^dev_/, "");
  if (!/^[a-zA-Z0-9_]{2,32}$/.test(name)) throw new Error("Use 2–32 letters, numbers or underscores.");
  localStorage.setItem(demoTokenKey, "dev_" + name);
  window.dispatchEvent(new Event(demoSessionEvent));
}
