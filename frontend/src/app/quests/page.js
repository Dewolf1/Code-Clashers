"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, BadgeCheck, Braces, Check, ChevronsUp, Clock3, Crown, Flame, Gift, Medal, Shield, Sparkles, Swords, Target, Trophy, Zap } from "lucide-react";
import { api } from "@/lib/api";
import "@/styles/quests.css";

const icons = { deploy: Braces, solve: Target, double: Swords, first: Medal, triple: Flame,
  polyglot: Braces, war: Shield, five: Crown, week: Trophy };
const ready = item => item.current === item.goal && !item.claimed;

function Level({ value }) {
  return <div className="q-level" aria-label={`Level ${value}`}><ChevronsUp size={23} />{value}</div>;
}

function Reward({ item, claim, busy, daily }) {
  const Icon = icons[item.icon];
  const unlocked = item.current === item.goal;
  return <article className={daily ? "q-mission" : "q-medal"} data-state={item.claimed ? "claimed" : unlocked ? "ready" : "locked"}>
    <div className="q-emblem"><Icon size={daily ? 24 : 30} /></div>
    <div className="q-copy">
      <h3>{item.name}</h3><p>{item.description}</p>
      <div className="q-progress"><progress aria-label={item.name} value={item.current} max={item.goal} />{item.current}/{item.goal}</div>
    </div>
    <div className="q-action">
      <strong><Zap size={14} fill="currentColor" /> {item.xp} XP</strong>
      {item.claimed ? <span><BadgeCheck size={16} /> Claimed</span>
        : unlocked ? <button className="btn-primary" disabled={busy} aria-label={`Claim ${item.name}`} onClick={() => claim([item])}>Claim</button>
        : <Link href={item.icon === "war" ? "/wars" : "/problems"} aria-label={`Start ${item.name}`}>{item.icon === "war" ? "War Room" : "Practice"} <ArrowRight size={14} /></Link>}
    </div>
  </article>;
}

function Receipt({ receipt, close }) {
  const dialog = useRef(null);
  useEffect(() => {
    dialog.current.showModal();
  }, []);
  const { result, items, previous } = receipt;
  return <dialog className="q-receipt" ref={dialog} onClose={close} aria-labelledby="reward-title">
    <div className="q-rays"><Level value={result.level} /></div>
    <h2 id="reward-title">{result.level > previous ? `Level up! Level ${result.level}` : "Rewards claimed"}</h2>
    <strong>+{result.gained} XP</strong>
    <p>+{result.gained} gold for the shop</p>
    {items.map(item => <p key={item.id}><Check size={15} /> {item.name}</p>)}
    <progress aria-label="Level progress" max={result.level_size} value={result.level_xp} />
    <small>{result.level_size - result.level_xp} XP to level {result.level + 1}</small>
    <button className="btn-primary" onClick={() => dialog.current.close()}>Continue <ArrowRight size={18} /></button>
  </dialog>;
}

export default function Quests() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState(null);
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  const claiming = useRef(false);
  const refresh = useCallback(async () => {
    if (claiming.current) return;
    const id = ++version.current;
    try {
      const next = await api.getQuests();
      if (id === version.current) { setData(next); setError(""); }
    } catch {
      if (id === version.current) setError("Could not load your rewards.");
    }
  }, []);
  useEffect(() => {
    const timer = setTimeout(refresh, 0);
    return () => clearTimeout(timer);
  }, [refresh]);
  useEffect(() => {
    const midnight = new Date();
    midnight.setUTCHours(24, 0, 1, 0);
    const reset = setTimeout(refresh, midnight.getTime() - Date.now());
    window.addEventListener("focus", refresh);
    return () => {
      clearTimeout(reset);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh, data?.day]);

  async function claim(items) {
    if (claiming.current) return;
    claiming.current = true;
    ++version.current;
    setBusy(true);
    setError("");
    try {
      const result = await api.claimRewards(items.map(item => item.id));
      setData(result);
      if (result.gained) setReceipt({ result, previous: data.level, items: items.filter(item => result.awarded.includes(item.id)) });
      else setError("Already claimed. Your XP is up to date.");
    } catch {
      setError("Claim could not be confirmed. Refresh to check your balance.");
    } finally {
      setBusy(false);
      claiming.current = false;
    }
  }

  const alert = error && <div className="battle-notice" role="alert">{error} <button onClick={refresh}>Refresh</button></div>;
  if (!data) return <div className="arena-container py-12">{alert || <p role="status">Loading quests…</p>}</div>;
  const available = [...data.quests, ...data.achievements].filter(ready);
  const total = available.reduce((sum, item) => sum + item.xp, 0);
  const active = data.week.at(-1).active;
  return <div className="arena-container quests">
    <header className="q-hero">
      <div><span className="battle-kicker"><Sparkles size={16} /> Player progression</span>
        <h1>Quests &amp; rewards</h1>
        <div className="q-rank"><Level value={data.level} />
          <div><h2>Level {data.level} <small>{data.xp} total XP</small></h2>
            <progress aria-label="Level progress" value={data.level_xp} max={data.level_size} />
            <p>{data.level_size - data.level_xp} XP to level {data.level + 1}</p>
          </div>
        </div>
      </div>
      <aside><h2><Flame fill="currentColor" /> {data.streak} day streak <small>Best {data.best}</small></h2>
        <div className="q-week">{data.week.map(({ date, active: done }) =>
          <div key={date} data-lit={done} title={date} aria-label={`${date} ${done ? "solved" : "no solves"}`}>
            {date === data.day ? "Today" : new Date(date).toLocaleDateString("en-US", {weekday:"short", timeZone:"UTC"})}
            <span>{done ? <Check size={16} /> : date.slice(-2)}</span>
          </div>)}</div>
        <p>{active ? "Streak secured. Solve again tomorrow." : `Solve today to ${data.streak ? "keep" : "start"} your streak.`}</p>
      </aside>
    </header>
    {alert}
    <section className="q-daily">
      <div className="q-heading"><h2><Target /> Daily quests</h2>
        <span><Clock3 size={15} /> Claim before the 00:00 UTC reset</span>
        {total > 0 && <button className="btn-primary" disabled={busy} onClick={() => claim(available)}><Gift size={18} /> {busy ? "Claiming…" : `Claim all · ${total} XP`}</button>}
      </div>
      {data.quests.map(item => <Reward key={item.id} item={item} daily claim={claim} busy={busy} />)}
    </section>
    <section><div className="q-heading"><h2><Trophy /> Achievements</h2>
      <span>{data.achievements.filter(item => item.current === item.goal).length} / {data.achievements.length} unlocked</span></div>
      <div className="q-grid">{data.achievements.map(item => <Reward key={item.id} item={item} claim={claim} busy={busy} />)}</div>
    </section>
    {receipt && <Receipt receipt={receipt} close={() => setReceipt(null)} />}
  </div>;
}
