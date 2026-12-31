"use client";

import { useEffect, useState } from "react";
import { baseKey, bestAttack, defenseAttempts, spellsForBase, WAR_SPELLS } from "@/lib/battle";

const sessionLists = new Map();

function readList(key) {
  if (sessionLists.has(key)) return sessionLists.get(key);
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return Object.fromEntries(Object.entries(parsed).filter(([slot, entry]) =>
      /^[ab]-\d+$/.test(slot) && entry && Number.isFinite(entry.attacks) && Number.isFinite(entry.stars)
      && Number.isFinite(entry.destruction) && Array.isArray(entry.spells)
      && entry.spells.every(spell => typeof spell === "string")));
  } catch {
    return {};
  }
}

function snapshot(war, base) {
  const best = bestAttack(base, war);
  return {
    attacks: defenseAttempts(war, base).length,
    stars: best?.stars_earned ?? 0,
    destruction: best?.destruction_pct ?? 0,
    spells: spellsForBase(war, base).map(s => s.spell_type).filter(kind => kind !== "recon" && Object.hasOwn(WAR_SPELLS, kind)),
  };
}

function changes(before, after) {
  const messages = [];
  const attacks = after.attacks - before.attacks;
  if (attacks > 0) messages.push(`${attacks} new attack${attacks === 1 ? "" : "s"}`);
  if (after.stars !== before.stars) messages.push(`Stars: ${before.stars} → ${after.stars}`);
  if (after.destruction !== before.destruction) messages.push(`Best destruction: ${before.destruction}% → ${after.destruction}%`);
  for (const kind of new Set([...before.spells, ...after.spells])) {
    const delta = after.spells.filter(s => s === kind).length - before.spells.filter(s => s === kind).length;
    if (delta && WAR_SPELLS[kind]) messages.push(`${WAR_SPELLS[kind].name} · ${delta > 0 ? "cast" : "removed"}${Math.abs(delta) > 1 ? " ×" + Math.abs(delta) : ""}`);
  }
  return messages;
}

export default function TargetWatchlist({ war, uid, target, onInspect, offline, onCompare, comparisonSlots = [], enemyClan }) {
  const key = "coc:watchlist:" + JSON.stringify([uid,war.war_id]);
  const [list, setList] = useState(() => readList(key));
  const [temporary, setTemporary] = useState(() => sessionLists.has(key));
  useEffect(() => {
    function sync(event) {
      if (event.key === key || event.key === null) {
        sessionLists.delete(key);
        setList(readList(key));
      }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  function update(slot, checkpoint) {
    const next = {...(temporary ? list : readList(key))};
    if (checkpoint) next[slot] = checkpoint;
    else delete next[slot];
    setList(next);
    try { localStorage.setItem(key, JSON.stringify(next)); sessionLists.delete(key); setTemporary(false); }
    catch { sessionLists.set(key, next); setTemporary(true); }
  }
  const selected = target && baseKey(target,war);
  const rows = war.problems.flatMap(base => {
    const slot = baseKey(base, war);
    if (!Object.hasOwn(list, slot)) return [];
    const current = snapshot(war,base);
    return [{slot,base,current,updates:changes(list[slot],current)}];
  });
  const unread = rows.filter(row => row.updates.length).length;
  return <section className="prep-orders target-watchlist" aria-label="Private target watchlist">
    <h2>Target watchlist</h2>
    {target && <button type="button" className="btn-secondary" disabled={offline}
      onClick={() => update(selected, list[selected] ? null : snapshot(war,target))}>
      {list[selected] ? "Unwatch" : "Watch"} base {target.slot_position} · {target.title}</button>}
    {temporary && <p role="status">Browser storage is unavailable. Your watchlist is kept for this session.</p>}
    <details><summary>Watched bases ({rows.length}) · {unread} changed</summary>
      {rows.length ? <ul>{rows.map(({slot,base,current,updates}) => <li key={slot}>
        <button type="button" className="battle-text-link" onClick={() => onInspect(slot)}>Inspect {war[`clan_${slot[0]}_name`]} base {base.slot_position} · {base.title}</button>
        {onCompare && base.assigned_to_clan === enemyClan && <button type="button" className="battle-text-link"
          onClick={() => onCompare(slot)}>{comparisonSlots.includes(slot) ? "View comparison for" :
            comparisonSlots.length === 2 && comparisonSlots.every(Boolean) ? "Replace target 2 with" : "Compare"} base {base.slot_position} · {base.title}</button>}
        <p>{updates.length ? updates.join(" · ") : "No changes since last review."}</p>
        {updates.length > 0 && <button type="button" disabled={offline} aria-label={`Mark reviewed: ${base.title}`} onClick={() => update(slot,current)}>Mark reviewed</button>}
      </li>)}</ul> : <p>Watch a base before coding to see what changed when you return.</p>}
    </details>
  </section>;
}
