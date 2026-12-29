"use client";

import { useEffect, useRef, useState } from "react";
import { Crown, Maximize, Minimize, Radio } from "lucide-react";
import BattleEnvironment from "@/components/BattleEnvironment";
import BattleTerritory from "./BattleTerritory";
import BattleTimer from "./BattleTimer";
import SoundToggle from "./SoundToggle";
import { WarResults } from "./BattleDay";
import { ReplayPlayer } from "./WarReplay";
import { api } from "@/lib/api";
import { sounds } from "@/lib/sounds";
import { watchWarSnapshot } from "@/lib/war-sync";
import { baseKey, battleActivity, battleImpact, bestAttack, spellsForBase, WAR_SPELLS } from "@/lib/battle";
import "@/styles/battle-day.css";
import "@/styles/broadcast.css";

function broadcastPath(id) {
  return `/wars/${encodeURIComponent(id)}/broadcast`;
}

function replayPath(id, event) {
  const query = new URLSearchParams({ replay: "1" });
  if (event) query.set("event", event);
  return `${broadcastPath(id)}?${query}`;
}

function Controls({ warId, root }) {
  const [full, setFull] = useState(false);
  const [notice, setNotice] = useState("");
  const [manual, setManual] = useState("");
  useEffect(() => {
    const changed = () => setFull(document.fullscreenElement === root.current);
    function escape(event) {
      if (event.key === "Escape" && document.fullscreenElement === root.current) void document.exitFullscreen();
    }
    document.addEventListener("fullscreenchange", changed);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("fullscreenchange", changed);
      document.removeEventListener("keydown", escape);
    };
  }, [root]);

  async function toggle() {
    setNotice("");
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await root.current.requestFullscreen();
    } catch {
      setNotice("Full screen unavailable. Watching in this window.");
    }
  }

  async function copy() {
    const url = new URL(broadcastPath(warId), window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setManual("");
      setNotice("Broadcast link copied.");
    } catch {
      setManual(url);
      setNotice("Select and copy the broadcast link.");
    }
  }

  return <header className="cast-controls">
    <h1><Radio size={19} /> Broadcast</h1>
    <SoundToggle />
    <button onClick={copy}>Copy link</button>
    <button onClick={toggle}>{full ? <Minimize size={16} /> : <Maximize size={16} />}
      {full ? "Exit full screen" : "Full screen"}</button>
    <a href={`/wars/${encodeURIComponent(warId)}`}>Exit broadcast</a>
    {notice && <p role="status">{notice}</p>}
    {manual && <input readOnly aria-label="Broadcast link" value={manual} onFocus={(event) => event.target.select()} />}
  </header>;
}

function liveAttacks(war, now) {
  if (war.status !== "battle") return [];
  return (war.active_attacks || []).filter((item) => item.expires_at * 1000 > now)
    .map((item) => ({
      key: `${item.attacker_clan_id === war.clan_a_id ? "b" : "a"}-${item.target_position}`,
      id: `${item.started_at}-${item.attacker_uid}`, name: item.attacker_name, start: item.started_at,
    }))
    .sort((a, b) => b.start - a.start || a.key.localeCompare(b.key) || a.id.localeCompare(b.id));
}

function useBroadcast(warId) {
  const [war, setWar] = useState(null);
  const [status, setStatus] = useState("Connecting");
  const [impact, setImpact] = useState(null);
  const [focus, setFocus] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let last;
    let recovering = true;
    let stream;
    let timer;
    const interrupt = () => {
      recovering = true;
      setImpact(null);
      setStatus("Reconnecting");
    };
    const watcher = watchWarSnapshot(() => api.getBroadcast(warId), (next) => {
      if (navigator.onLine === false) return interrupt();
      const now = Date.now();
      const activity = battleActivity(next);
      const active = liveAttacks(next, now);
      const fresh = last && !recovering && !document.hidden && last.war.status === "battle" &&
        next.status === "battle" && last.war.battle_end === next.battle_end;
      if (fresh) {
        const results = activity.filter((event) => event.type === "attack" && event.base && !last.ids.has(event.id));
        const start = active.find((item) => !last.active.has(item.id));
        // A result wins over simultaneous starts. Recorded attack order breaks result ties.
        if (results.length) setFocus(baseKey(results.at(-1).base, next));
        else if (start) setFocus(start.key);
        const feedback = battleImpact(last.war, next, results);
        if (feedback) {
          setImpact(feedback);
          clearTimeout(timer);
          timer = setTimeout(() => setImpact(null), 4200);
          if (feedback.leader) sounds.playBattleCue("lead");
          else if (feedback.stars) sounds.playBattleCue("stars", feedback.stars);
        }
      } else {
        setImpact(null);
        setFocus(active[0]?.key || null);
      }
      last = { war: next, ids: new Set(activity.map((event) => event.id)), active: new Set(active.map((item) => item.id)) };
      recovering = document.hidden;
      setWar(next);
      setStatus("Live");
      if (next.status === "ended") {
        watcher.stop();
        stream?.close();
      }
    }, (error) => {
      interrupt();
      if (error.status === 404 || !last) {
        setWar(null);
        setStatus("Broadcast unavailable");
        watcher.stop();
        stream?.close();
      }
    });
    const refresh = () => void watcher.refresh();
    const visibility = () => document.hidden ? interrupt() : refresh();
    if (typeof EventSource === "function") {
      stream = api.warEvents(warId);
      stream.onopen = refresh;
      stream.onerror = interrupt;
      stream.onmessage = refresh;
    }
    refresh();
    window.addEventListener("online", refresh);
    window.addEventListener("offline", interrupt);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      watcher.stop();
      stream?.close();
      clearTimeout(timer);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", interrupt);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [warId, retry]);
  return { war, status, impact, focus, reconnect: () => setRetry((value) => value + 1) };
}

function territory(war, key) {
  return `${war[`clan_${key[0]}_name`]} · Base ${key.slice(2)}`;
}

function Battlefield({ war, status, impact, focus }) {
  const [follow, setFollow] = useState(false);
  const [manual, setManual] = useState(null);
  const [now, setNow] = useState(Date.now);
  const map = useRef(null);
  const live = war.status === "battle";
  const active = liveAttacks(war, now);
  const selected = follow ? focus || active[0]?.key || manual : manual;
  const base = war.problems.find((item) => baseKey(item, war) === selected);
  const best = base && bestAttack(base, war);
  const events = battleActivity(war).filter((entry) => entry.base)
    .sort((a, b) => b.at - a.at).slice(0, 3);

  useEffect(() => {
    if (!war.active_attacks?.length) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [war.active_attacks]);
  useEffect(() => {
    if (follow && selected) map.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [follow, selected]);

  function inspect(key) {
    setManual(key);
    setFollow(false);
  }

  return <>
    {war.status !== "ended" && <section className="battle-scoreboard" aria-label="Broadcast score">
      {["a", "b"].map((team) => <div className="battle-score" data-side={team} key={team}>
        <div><strong>{war[`clan_${team}_name`]}</strong><small>{war[`clan_${team}_destruction`]}% destruction</small></div>
        <b key={war[`clan_${team}_stars`]} data-scored={impact?.scoringSides.includes(team)}>{war[`clan_${team}_stars`]} ★</b>
      </div>)}
      <div className="battle-clock"><span className="battle-kicker">{status} · {live ? "Battle Day" : "Preparation"}</span>
        <BattleTimer key={war.status} battleDay={live} targetTime={live ? war.battle_end : war.preparation_end}
          label={live ? "Battle ends in" : "Battle begins in"} />
      </div>
    </section>}
    {impact?.leader && <div key={impact.id} className="battle-lead" data-side={impact.leader} role="status">
      <Crown /><strong>{war[`clan_${impact.leader}_name`]} takes the lead</strong>
    </div>}
    <section id="final-battlefield" className="battle-field cast-map" aria-label="Public battlefield">
      <div className="cast-strip">
        {live && <button aria-pressed={follow} onClick={() => {
          setManual(selected);
          setFollow(!follow);
        }}>{follow ? "Pause auto-follow" : manual ? "Resume auto-follow" : "Auto-follow"}</button>}
        <div role="status">{base ? <>
          <strong>{territory(war, selected)}</strong> · {base.title} · {best?.stars_earned ?? 0} ★ · {best?.destruction_pct ?? 0}%
          {spellsForBase(war, base).map((spell) => <span key={spell.spell_id}> · {WAR_SPELLS[spell.spell_type]?.name}</span>)}
        </> : "Select a base to inspect"}</div>
      </div>
      <BattleEnvironment war={war}>
        <div ref={map} className="battle-field__terrain">
          {["a", "b"].map((side) => <BattleTerritory key={side} side={side} war={war} now={now} impact={impact}
            selected={selected} onSelect={inspect} showBattleIntel territoryName={war[`clan_${side}_name`]} />)}
        </div>
      </BattleEnvironment>
      <aside className="cast-events" aria-label="Recent action">
        {active.slice(0, 2).map((item) => <button key={item.id} onClick={() => inspect(item.key)}>
          <strong>{item.name} attacking</strong> {territory(war, item.key)}
        </button>)}
        {events.map(({ id, title, type, base, data }) => <button key={id} onClick={() => inspect(baseKey(base, war))}>
          <strong>{title}{type === "attack" && ` · ${data.stars_earned} ★ · ${data.destruction_pct}%`}</strong>
          {territory(war, baseKey(base, war))}
        </button>)}
        {!active.length && !events.length && <p>Waiting for the first action</p>}
      </aside>
    </section>
  </>;
}

export default function WarBroadcast({ warId, replay, eventId }) {
  const root = useRef(null);
  const state = useBroadcast(warId);
  const { war, status, reconnect } = state;
  return <div className="battle-page broadcast" ref={root}>
    <Controls warId={warId} root={root} />
    {!war ? <section className="cast-empty" role="status"><h2>{status}</h2>
      {status !== "Connecting" && <button onClick={reconnect}>Retry</button>}
    </section> : war.status === "ended" && replay ? <>
      <a className="battle-text-link" href={broadcastPath(warId)}>← Public recap</a>
      <ReplayPlayer broadcast key={eventId} war={war} warId={warId} eventId={eventId} linkToReplay={replayPath} />
    </> : <>
      {war.status === "ended" && <WarResults war={war} broadcast linkToReplay={replayPath} />}
      <Battlefield {...state} />
    </>}
  </div>;
}
