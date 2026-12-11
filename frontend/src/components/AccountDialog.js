"use client";

import { useRef, useState } from "react";
import { ShieldUser, X } from "lucide-react";
import { useUser } from "@/context/UserContext";
import { demoMode, selectWarrior } from "@/lib/session";
import { api } from "@/lib/api";
import "@/styles/account-dialog.css";

export default function AccountDialog() {
  const dialog = useRef(null);
  const { user, refreshUser } = useUser();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [create, setCreate] = useState(false);
  const [audio, setAudio] = useState(false);

  async function change(action, fields) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (demoMode) {
        selectWarrior(action);
      } else {
        const { auth } = await import("@/lib/firebase");
        const sdk = await import("firebase/auth");
        if (action === "logout") {
          await sdk.signOut(auth);
        } else {
          const emailAuth = create ? sdk.createUserWithEmailAndPassword : sdk.signInWithEmailAndPassword;
          const result = action === "google"
            ? await sdk.signInWithPopup(auth, new sdk.GoogleAuthProvider())
            : await emailAuth(auth, fields.get("email").trim(), fields.get("password"));
          const { uid, email, displayName, photoURL } = result.user;
          await api.register({uid, email: email || "", username: displayName || email?.split("@")[0] || "Warrior", avatar_url: photoURL || ""});
        }
      }
      await refreshUser();
      // Discard the previous player's mounted pages, drafts and live streams.
      window.location.reload();
    } catch (err) {
      setError(demoMode ? err.message : "Account change failed. Check your sign-in details or try again.");
      setBusy(false);
    }
  }

  return <>
    <button aria-label="Warrior account" title={user?.username || "Sign in"} className="warrior-account-trigger"
      onClick={() => {
        setAudio(localStorage.getItem("coc_toast_audio") === "true");
        setError("");
        dialog.current.showModal();
      }}><ShieldUser size={19} /></button>
    <dialog className="warrior-account-card" ref={dialog} aria-labelledby="account-heading">
      <button className="warrior-account-close" aria-label="Close account" onClick={() => dialog.current.close()}><X size={20}/></button>
      <small>{demoMode ? "LOCAL ARENA  /  DEMO" : "WARRIOR ACCOUNT"}</small>
      <h2 id="account-heading">{user?.username || (create ? "Create account" : "Sign in")}</h2>
      <fieldset disabled={busy}>
        {demoMode ? <>
          <p>Switch warriors to play from another account. Saved progress stays with each warrior.</p>
          {["warrior_01", "omega_01", "alpha_leader", "omega_elder"].map(name =>
            <button key={name} aria-pressed={user?.uid === "dev_" + name} onClick={() => change(name)}>
              {name} {user?.uid === "dev_" + name && " · Active"}
            </button>)}
          <form onSubmit={e => {e.preventDefault(); change(new FormData(e.currentTarget).get("handle"));}}>
            <input name="handle" aria-label="Custom warrior handle" placeholder="Custom handle" required maxLength={36}/>
            <button className="btn-primary">Switch warrior</button>
          </form>
        </> : user ? <button onClick={() => change("logout")}>Sign out</button> : <>
          <form onSubmit={e => {e.preventDefault(); change("email",new FormData(e.currentTarget));}}>
            <input type="email" autoComplete="email" name="email" placeholder="Email" aria-label="Email" required />
            <input type="password" autoComplete={create ? "new-password" : "current-password"} name="password" placeholder="Password" aria-label="Password" required minLength={6}/>
            <button className="btn-primary">{create ? "Create account" : "Sign in"}</button>
          </form>
          <button onClick={() => change("google")}>Continue with Google</button>
          <button onClick={() => setCreate(!create)}>{create ? "Use existing account" : "Create an account"}</button>
        </>}
        <label><input type="checkbox" checked={audio} onChange={e => {
          localStorage.setItem("coc_toast_audio", String(e.target.checked));
          setAudio(e.target.checked);
        }}/> Notification sounds</label>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </dialog>
  </>;
}
