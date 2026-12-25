"use client";

import { useEffect, useRef, useState } from "react";
import { Shield } from "lucide-react";
import { sounds } from "@/lib/sounds";

const seen = new Set();

function claim(key) {
  if (seen.has(key)) return false;
  seen.add(key);
  try {
    if (localStorage.getItem(key)) return false;
    localStorage.setItem(key, "1");
  } catch { /* Memory covers repeat visits while storage is unavailable. */ }
  return true;
}

function Banner({ name, info, side }) {
  const [failed, setFailed] = useState(false);
  const names = info?.names || [];
  return <div className="war-banner" data-side={side}>
    {info?.badge && !failed ? <img src={info.badge} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : <Shield aria-hidden="true" />}
    <h3>{name}</h3>
    <p>ELO {info?.elo ?? "—"} · Win streak {info?.streak ?? "—"}</p>
    <small>{names.length ? names.join(" · ") : "Roster unavailable"}{names.length > 0 && info.count > names.length && ` +${info.count - names.length}`}</small>
  </div>;
}

export default function WarIntro({ war, uid, bypass, map }) {
  const phase = war.status;
  const key = JSON.stringify(["war-intro", uid, war.war_id, phase]);
  const start = Date.parse(phase === "battle" ? war.battle_start : war.preparation_start);
  const end = Date.parse(phase === "battle" ? war.battle_end : war.preparation_end);
  const [cue, setCue] = useState(null);
  const dialog = useRef(null);
  const last = useRef(null);
  const playing = useRef(false);
  useEffect(() => {
    if (last.current === key) return;
    last.current = key;
    const fresh = Date.now() >= start && Date.now() - start <= 60000 && end > Date.now();
    const editing = document.activeElement?.matches("input, textarea, select, [contenteditable=true]");
    const eligible = claim(key) && !editing && !bypass && fresh && !document.hidden && !(phase === "battle" && end - Date.now() <= 60000);
    if (playing.current || !eligible) {
      if (playing.current) map.current?.focus({ preventScroll: true });
      playing.current = false;
      setCue(null);
      return;
    }
    playing.current = true;
    setCue(key);
  }, [key, start, end, phase, bypass, map]);

  const active = cue === key && !bypass && (phase !== "battle" || end - Date.now() > 60000) && Date.now() < end;
  useEffect(() => {
    if (!active) return;
    const element = dialog.current;
    if (element.showModal) element.showModal();
    else element.open = true;
    element.querySelector("button").focus();
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    sounds.playBattleCue("tick");
    const timer = setTimeout(finish, reduced ? 1400 : 3200);
    return () => { clearTimeout(timer); element.close?.(); };
  }, [active]);

  function finish() {
    playing.current = false;
    dialog.current?.close?.();
    setCue(null);
    map.current?.focus({ preventScroll: true });
    map.current?.scrollIntoView?.({ block: "nearest" });
  }
  if (!active) return null;
  return <dialog ref={dialog} className="war-intro" data-phase={phase} aria-labelledby="war-intro-title"
    onCancel={event => { event.preventDefault(); finish(); }}
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); finish(); } }}>
    <button type="button" onClick={finish}>Skip intro</button>
    <h2 id="war-intro-title">{phase === "battle" ? "Battle Day begins" : "Preparation Day begins"}</h2>
    <div className="war-intro-teams"><Banner name={war.clan_a_name} info={war.matchup?.a} side="a" />
      <b aria-hidden="true">VS</b><Banner name={war.clan_b_name} info={war.matchup?.b} side="b" /></div>
  </dialog>;
}
