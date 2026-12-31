"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Crosshair, Film, Link2, Pause, Play, SkipBack, SkipForward, Sparkles, Swords } from "lucide-react";
import { api } from "@/lib/api";
import { baseKey, bestAttack, replayTimeline, battleMapUrl, replayFrame, replayUrl, spellsForBase, WAR_SPELLS } from "@/lib/battle";
import BattleEnvironment from "@/components/BattleEnvironment";
import BattleTerritory from "./BattleTerritory";
import StarRating from "./StarRating";
import "@/styles/war-archive.css";

function formatTime(at) {
  return at ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : null;
}

function ReplayScore({ war, score }) {
  return <section className="replay-score" aria-label="Score at selected action">
    {["a", "b"].map((side) => <div key={side} data-side={side}>
      <span>{war[`clan_${side}_name`]}</span><strong>{score[side].stars} ★</strong>
      <small>{score[side].destruction}% destruction</small>
    </div>)}
  </section>;
}

function RematchLink({ warId, eventId, broadcast }) {
  const [state, setState] = useState("loading");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    api.getReplayRematch(warId,eventId).then(() => { if (active) setState("ready"); })
      .catch(err => { if (active) setState(err.status === 404 ? "missing" : "error"); });
    return () => { active = false; };
  }, [warId,eventId,retry]);
  if (state === "missing") return <p className="battle-muted">Practice challenge unavailable.</p>;
  if (state === "error") return <button type="button" className="battle-text-link" onClick={() => {
    setState("loading"); setRetry(value => value+1);
  }}>Retry practice availability check</button>;
  if (state !== "ready") return null;
  const query = new URLSearchParams({event:eventId});
  if (broadcast) query.set("from","broadcast");
  return <Link className="btn-secondary" href={`/wars/${encodeURIComponent(warId)}/replay/practice?${query}`}>Retry attack in practice →</Link>;
}

function ActionDetails({ event, war, children }) {
  if (!event) return <div className="replay-action"><h2>Opening position</h2><p className="battle-muted">No recorded action has played yet.</p></div>;
  const side = event.clan === war.clan_a_id ? "a" : "b";
  const attack = event.type === "attack";
  return <div className="replay-action" data-side={side}>
    <span className="battle-kicker">{attack ? "Attack" : "Spell"} · {formatTime(event.at)}</span>
    {event.highlight && <strong className="replay-highlight">{event.highlight}</strong>}
    <h2>{event.title}</h2>
    <p>{war[`clan_${side}_name`]}{event.base && ` · Base ${event.base.slot_position} · ${event.base.title}`}</p>
    {attack ? <><StarRating stars={event.data.stars_earned} size={23} />
      <dl className="replay-attack-stats">
        <div><dt>Destruction</dt><dd>{event.data.destruction_pct}%</dd></div>
        <div><dt>Runtime</dt><dd>{event.data.time_taken_ms} ms</dd></div>
        {typeof event.data.war_stars_added === "number" && <div><dt>Clan score</dt><dd>+{event.data.war_stars_added}</dd></div>}
      </dl>{children}</> : <p className="battle-muted">{event.data.effect_summary || WAR_SPELLS[event.data.spell_type]?.description}</p>}
  </div>;
}

function Timeline({ events, step, onStep }) {
  const [filter, setFilter] = useState("all");
  const list = useRef(null);

  useEffect(() => {
    const container = list.current;
    const selected = container?.querySelector('[aria-current="step"]');
    if (!selected) return;
    const bounds = container.getBoundingClientRect();
    const item = selected.getBoundingClientRect();
    if (item.top < bounds.top) container.scrollTop -= bounds.top - item.top;
    else if (item.bottom > bounds.bottom) container.scrollTop += item.bottom - bounds.bottom;
  }, [step, filter]);

  const visible = events.map((event, index) => ({ ...event, ordinal: index + 1 }))
    .filter((event) => filter === "all" || filter === event.type || (filter === "turning" && event.highlight));
  return <section className="replay-timeline" aria-labelledby="timeline-title">
    <header><h2 id="timeline-title">Timeline</h2>
      <div className="battle-feed__filters" aria-label="Show timeline actions">
        {[["all", "All"], ["attack", "Attacks"], ["spell", "Spells"], ["turning", "Turning points"]].map(([id, label]) =>
          <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
      </div>
    </header>
    {visible.length ? <ol ref={list}>{visible.map((event) => {
      const Icon = event.type === "attack" ? Swords : Sparkles;
      return <li key={event.id}>
        <button type="button" aria-current={step === event.ordinal ? "step" : undefined} onClick={() => onStep(event.ordinal)}>
          <Icon size={17} aria-hidden="true" /><span><strong>{event.title}</strong>
            <small>{event.base ? `Base ${event.base.slot_position} · ${event.base.title}` : "Battlefield"}
              {event.type === "attack" ? ` · ${event.data.stars_earned}★` : ""}</small>
            {event.highlight && <strong className="replay-highlight">{event.highlight}</strong>}
          </span>
          <time dateTime={new Date(event.at).toISOString()}>{formatTime(event.at)}</time>
        </button>
      </li>;
    })}</ol> : <p className="battle-muted">No recorded actions match this filter.</p>}
  </section>;
}

function ReplayShare({ path }) {
  const [status, setStatus] = useState(null);

  async function copyLink() {
    const url = new URL(path, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setStatus({ message: "Replay link copied." });
    } catch {
      setStatus({ message: "Select and copy the replay link below.", url });
    }
  }

  return <div className="replay-share">
    <button className="btn-secondary" type="button" onClick={copyLink}>
      <Link2 size={16} aria-hidden="true" /> Copy replay link
    </button>
    <span className="battle-muted" role="status">{status?.message}</span>
    {status?.url && <input aria-label="Replay link" type="url" readOnly value={status.url}
      onFocus={(event) => event.currentTarget.select()} />}
  </div>;
}

export function ReplayPlayer({ war, warId, eventId, baseId, linkToReplay = replayUrl, broadcast = false }) {
  const timeline = useMemo(() => replayTimeline(war), [war]);
  const followed = baseId && war.problems.find(base => baseKey(base, war) === baseId);
  const events = baseId ? timeline.events.filter(item => followed && item.base === followed) : timeline.events;
  const undated = baseId ? timeline.undated.filter(item => followed && item.base === followed) : timeline.undated;
  const [step, setStep] = useState(() => eventId ? events.findIndex((event) => event.id === eventId) + 1 : 0);
  const [speed, setSpeed] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [selection, setSelection] = useState(null);
  const event = events[step - 1];
  const selected = selection?.step === step ? selection.key : event?.base ? baseKey(event.base, war) : baseId;
  const target = war.problems.find((base) => baseKey(base, war) === selected);
  const { frame, score } = replayFrame(war, timeline.events, baseId && event ? timeline.events.indexOf(event) + 1 : step);
  const best = target && bestAttack(target, frame);
  const spells = target ? spellsForBase(frame, target) : [];
  const atEnd = step === events.length;
  const sharePath = baseId ? replayUrl(warId, event?.id, baseId) : linkToReplay(warId, event?.id);
  const missingEvent = eventId && !events.some((entry) => entry.id === eventId);

  useEffect(() => {
    if (!playing || atEnd) return;
    const timer = setTimeout(() => {
      setStep((current) => current + 1);
      if (step + 1 === events.length) setPlaying(false);
    }, 1500 / speed);
    return () => clearTimeout(timer);
  }, [playing, step, speed, atEnd, events.length]);

  function goTo(next) {
    setPlaying(false);
    setStep(next);
  }

  return <>
    {baseId && <section className="prep-orders" aria-label="Base replay">
      <h2>{followed ? `${war[`clan_${baseId[0]}_name`]} · Base ${followed.slot_position} · ${followed.title}` : "Base unavailable"}</h2>
      <p>Follow attacks and spells on this base. Scores include all dated war actions up to the selected moment.</p>
      <Link className="battle-text-link" href={replayUrl(warId,event?.id)}>Open full timeline</Link>
    </section>}
    {missingEvent && <p className="battle-notice" role="status">That replay action is unavailable. Replay opened at the beginning.</p>}
    {undated.length > 0 && <details className="replay-undated">
      <summary>{undated.length} recorded {undated.length === 1 ? "action has" : "actions have"} no timestamp</summary>
      <p className="battle-muted">Playback scores use dated actions only. The match recap shows the official final score.</p>
      <ul>{undated.map((item) => <li key={item.id}>{item.title}{item.base ? ` · Base ${item.base.slot_position}` : ""}
        {item.type === "attack" ? ` · ${item.data.stars_earned} stars, ${item.data.destruction_pct}% destruction` : ""}</li>)}</ul>
    </details>}
    {events.length ? <>
      <ReplayScore war={war} score={score} />
      <section className="replay-controls" aria-label="Replay controls">
        <div className="replay-controls__buttons">
          <button className="btn-secondary" type="button" aria-label="Previous action" disabled={step === 0} onClick={() => goTo(step - 1)}><SkipBack size={17} /></button>
          <button className="btn-primary" type="button" onClick={() => {
            if (playing) setPlaying(false);
            else {
              if (atEnd) setStep(0);
              setPlaying(true);
            }
          }}>{playing ? <><Pause size={16} aria-hidden="true" /> Pause</> : <><Play size={16} aria-hidden="true" /> {atEnd ? "Replay" : "Play"}</>}</button>
          <button className="btn-secondary" type="button" aria-label="Next action" disabled={atEnd} onClick={() => goTo(step + 1)}><SkipForward size={17} /></button>
        </div>
        <label className="replay-controls__seek"><span>Replay position <b>{step} / {events.length}</b></span>
          <input type="range" min="0" max={events.length} value={step}
            aria-valuetext={step ? `Action ${step} of ${events.length}, ${event.title}` : "Before the first action"}
            onChange={(change) => goTo(Number(change.target.value))} />
        </label>
        <label className="replay-controls__speed">Speed<select aria-label="Speed" value={speed} onChange={(change) => setSpeed(Number(change.target.value))}>
          {[1, 2, 4].map((value) => <option key={value} value={value}>{value}×</option>)}
        </select></label>
        <ReplayShare key={sharePath} path={sharePath} />
      </section>
      <div className="replay-layout">
        <section className="battle-field" aria-label="Replay battlefield">
          <div className="battle-field__bar"><strong>Battlefield</strong><span>{step ? `Action ${step}` : "Opening position"}</span></div>
          <BattleEnvironment war={war} replayAt={event?.at ?? (Date.parse(war.battle_start || war.preparation_end) || 0)}>
            <div className="battle-field__terrain">
              {["a", "b"].map((side) => <BattleTerritory key={side} war={frame} side={side} selected={selected}
                latest={event?.base && baseKey(event.base, war)} onSelect={(key) => setSelection({ step, key })} />)}
            </div>
          </BattleEnvironment>
        </section>
        <aside className="replay-intel">
          <ActionDetails event={event} war={war}>
            {!playing && event?.type === "attack" && <RematchLink key={event.id} eventId={event.id} warId={warId} broadcast={broadcast} />}
          </ActionDetails>
          {target && <section className="replay-base" aria-label="Selected base status">
            <h3><Crosshair size={16} aria-hidden="true" /> Base {target.slot_position} · {target.title}</h3>
            <p className="battle-muted">Best attack at this point</p>
            <StarRating stars={best?.stars_earned ?? 0} size={19} />
            <p>{best?.destruction_pct ?? 0}% destruction</p>
            {spells.length > 0 && <p>{spells.map((item) => WAR_SPELLS[item.spell_type]?.name || "Spell").join(" · ")}</p>}
          </section>}
        </aside>
        <Timeline events={events} step={step} onStep={goTo} />
      </div>
    </> : <p className="battle-muted archive-empty">{baseId ? "No dated attacks or spells for this base." : "No timed battle actions are available for this war."}</p>}
  </>;
}

export default function WarReplay({ warId, eventId, baseId, fromReview }) {
  const [response, setResponse] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    api.getWar(warId).then((war) => { if (active) setResponse({ war, retry }); })
      .catch((error) => { if (active) setResponse({ error, retry }); });
    return () => { active = false; };
  }, [warId, retry]);
  const current = response?.retry === retry ? response : null;
  const war = current?.war;

  return <div className="arena-container archive-page">
    <Link href={war ? battleMapUrl(warId) + (fromReview ? "#clan-review" : "") : "/wars/history"} className="battle-text-link"><ArrowLeft size={16} aria-hidden="true" /> {war ? (fromReview ? "Return to clan review" : "Match recap") : "War History"}</Link>
    <header className="archive-hero"><div>
      <span className="battle-kicker"><Film size={16} aria-hidden="true" /> War History</span>
      <h1>Battle Replay</h1>
      {war && <p>{war.clan_a_name} vs {war.clan_b_name} · {war.war_size}v{war.war_size}</p>}
    </div></header>
    {!current ? <p className="battle-muted archive-empty" role="status">Loading replay…</p>
      : !war ? <p className="battle-notice" role="alert">{current.error.status === 404 ? "This war is unavailable." : "The replay could not load."}
        {current.error.status !== 404 && <> <button onClick={() => setRetry((value) => value + 1)}>Retry</button></>}</p>
      : war.status !== "ended" ? <p className="battle-muted archive-empty">Replay opens after the war ends. <Link href={battleMapUrl(warId)} className="battle-text-link">Open live War Room</Link></p>
      : <ReplayPlayer war={war} warId={warId} eventId={eventId} baseId={baseId} />}
  </div>;
}
