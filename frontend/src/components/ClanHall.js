"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Castle, Crown, Flag, Flame, Trophy } from "lucide-react";
import { api } from "@/lib/api";
import { replayUrl } from "@/lib/battle";
import "@/styles/clan-hall.css";

const results = { win:"Victory", draw:"Draw", loss:"Defeat" };

function Citadel({ outfit, label }) {
  return <div className="clan-hall__scene" role="img" aria-label={label}
    data-castle={outfit.castle} data-banner={outfit.banner}>
    <div className="clan-hall__fort" aria-hidden="true">
      <Flag className="clan-hall__flag" />
      {outfit.castle === "citadel" && <Crown className="clan-hall__crown" />}
      <Castle className="clan-hall__keep" />
      {outfit.decoration === "brazier" && <Flame className="clan-hall__flame" />}
      {outfit.trophy && <Trophy className="clan-hall__cup" />}
    </div>
  </div>;
}

export default function ClanHall({ clanId, user }) {
  const [hall, setHall] = useState(null);
  const [choice, setChoice] = useState("");
  const [season, setSeason] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    api.getClanHall(clanId).then(value => { if (active) { setHall(value); setStatus(""); } })
      .catch(() => { if (active) setStatus("Clan honors could not be loaded."); });
    return () => { active = false; };
  }, [clanId,retry]);
  const officer = user?.clan_id === clanId && ["leader","elder"].includes(user.clan_role);
  const item = hall?.items.find(i => i.id === choice);
  async function equip() {
    setBusy(true);
    try {
      const updated = await api.equipClanHonor(clanId, item.id);
      setHall(updated); setChoice(""); setStatus(`${item.name} equipped.`);
    } catch (error) { setStatus(error.message || "Could not equip honor."); }
    finally { setBusy(false); }
  }
  const seasons = [...new Set(hall?.records.map(row => row.season))];
  return <section id="hall-of-fame" className="rank-panel clan-hall" aria-labelledby="clan-hall-title">
    <div className="rank-section-head"><h2 id="clan-hall-title"><Trophy aria-hidden="true"/> Hall of Fame</h2>
      {hall && <strong>Clan level {hall.level}</strong>}</div>
    {status && <p role="status">{status} {!hall && <button onClick={() => setRetry(retry+1)}>Retry</button>}</p>}
    {!hall ? !status && <p>Loading clan honors…</p> : <>
      <div className="clan-hall__armory"><Citadel outfit={item ? {...hall.equipped,[item.slot]:item.id} : hall.equipped}
        label={item ? `Preview of ${item.name}` : "Equipped clan stronghold"}/>
        <div><h3>{item ? item.name : "Clan stronghold"}</h3>
          <p>{hall.xp} lifetime XP · {hall.war_trophies} war trophies</p>
          <progress max={hall.level_step} value={hall.xp % hall.level_step} aria-label="Progress to next clan level"/>
          <p>{hall.level_step - hall.xp % hall.level_step} XP to level {hall.level+1}</p>
          <p>Win streak {hall.streak} · Clan best {hall.best_streak}</p>
          {item && <p>{item.goal} · {item.unlocked ? "Unlocked" : "Locked"}</p>}
          {item && officer && item.unlocked && hall.equipped[item.slot] !== item.id &&
            <button type="button" className="btn-primary" disabled={busy} onClick={equip}>Equip {item.name}</button>}
          {item && <button type="button" className="btn-secondary" disabled={busy} onClick={() => setChoice("")}>Close preview</button>}
        </div></div>
      <div className="clan-hall__items" role="group" aria-label="Preview clan honors">{hall.items.map(i =>
        <button type="button" key={i.id} aria-pressed={choice === i.id} disabled={busy}
          onClick={() => {setChoice(i.id); setStatus("");}}>
          <strong>{i.name}</strong><small>{hall.equipped[i.slot] === i.id ? "Equipped" : i.unlocked ? "Available" : i.goal}</small>
        </button>)}</div>
      <h3>Campaign record</h3>
      <p>Wins earn 100 XP and 3 trophies. Draws earn 75 XP and 1 trophy. Losses earn 50 XP. Each campaign awards a cup for its first victory.</p>
      {seasons.length > 0 && <label>Campaign starting <select value={season} onChange={e => setSeason(e.target.value)}>
        <option value="">All campaigns</option>{seasons.map(s => <option key={s}>{s}</option>)}</select></label>}
      <ol className="clan-hall__records">{hall.records.filter(r => !season || season === r.season).map(r => <li key={r.war_id}>
        <div><strong>{results[r.outcome]} · {r.opponent}</strong><small>{r.ended_at?.slice(0,10) || "Date unavailable"} · {r.stars ?? "—"} – {r.enemy_stars ?? "—"}</small></div>
        <div>{r.mvps.length ? <span>{r.mvps.length > 1 ? "Joint MVPs" : "MVP"} · {r.mvps.map(m => m.name).join(", ")} · {r.mvps[0].stars} credited ★</span> : <span>No scoring MVP recorded</span>}
          <small>+{r.xp} XP · +{r.trophies} trophies</small></div>
        {r.replay ? <Link href={replayUrl(r.war_id,r.replay)}>Replay finish →</Link> : <small>Replay unavailable</small>}
      </li>)}</ol>
      {!hall.records.length && <p>Complete a clan war to earn your first honors.</p>}
    </>}
  </section>;
}
