"use client";

import { useEffect, useState } from "react";
import { sounds } from "@/lib/sounds";
import "@/styles/battle-environment.css";

const landscapes = [
  ["volcanic", "Cinder Caldera", "Drifting ash", 210],
  ["frozen", "Frostbound Peaks", "Snowfall", 1150],
  ["forest", "Evergreen Reach", "Fireflies", 630],
  ["desert", "Amber Dunes", "Blowing sand", 850],
];

export function landscapeFor(id = "") {
  let hash = 5381;
  for (const character of id) hash = (Math.imul(hash, 33) ^ character.charCodeAt(0)) >>> 0;
  return landscapes[hash % landscapes.length];
}

export function battlefieldLight(phase, at) {
  if (phase === "ended") return "Afterglow";
  if (phase === "preparation") return "First light";
  const hour = new Date(at).getUTCHours();
  if (hour < 6 || hour >= 20) return "Moonlight";
  if (hour >= 17) return "Dusk";
  return "Daylight";
}

export default function BattleEnvironment({ war, replayAt, children }) {
  const [theme, name, weather, frequency] = landscapeFor(war.war_id);
  const [low, setLow] = useState(false);
  const [ambient, setAmbient] = useState(false);
  const [clock, setClock] = useState(null);
  const replay = replayAt !== undefined;
  const archived = war.status === "ended";
  useEffect(() => {
    try { setLow(localStorage.getItem("coc:low-environment-effects") === "true"); } catch {}
  }, []);
  useEffect(() => {
    if (replay || archived) return;
    const received = performance.now();
    const server = Date.parse(war.server_now);
    const start = Number.isFinite(server) ? server : Date.now();
    const tick = () => setClock(start + performance.now() - received);
    tick();
    const timer = setInterval(tick, 15000);
    return () => clearInterval(timer);
  }, [war.server_now, replay, archived]);
  useEffect(() => {
    if (!ambient) return;
    let stop;
    const sync = () => {
      stop?.();
      stop = undefined;
      if (!document.hidden && !sounds.getMuted()) stop = sounds.startWind(frequency);
    };
    sync();
    window.addEventListener("coc:sound-change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      stop?.();
      window.removeEventListener("coc:sound-change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [ambient, frequency]);

  const light = battlefieldLight(replay ? "battle" : war.status, replay ? replayAt : clock ?? Date.parse(war.server_now));
  return <div className="war-landscape" data-theme={theme} data-light={light} data-low={low}>
    <div className="landscape-strip">
      <div><strong>{name}</strong><small>{light} · {light === "Afterglow" || light === "First light" ? "Calm" : weather}</small></div>
      <button type="button" aria-pressed={low} onClick={() => {
        setLow(!low);
        try { localStorage.setItem("coc:low-environment-effects", String(!low)); } catch {}
      }}>Low effects</button>
      <button type="button" aria-pressed={ambient} onClick={() => setAmbient(!ambient)}>Ambience</button>
    </div>
    {children}
  </div>;
}
