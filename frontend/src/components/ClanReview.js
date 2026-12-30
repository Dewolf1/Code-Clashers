"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { battleActivity, replayUrl } from "@/lib/battle";

export default function ClanReview({ war, uid, clan }) {
  const events = battleActivity(war).filter(item => item.at !== null).sort((a,b) => a.at-b.at);
  const [event, setEvent] = useState(events[0]?.id || "");
  const [pins, setPins] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (window.location.hash === "#clan-review") document.getElementById("clan-review")?.focus();
  }, []);
  useEffect(() => {
    let active = true;
    api.clanReview(war.war_id, clan).then(rows => {
      if (active) { setPins(rows); setError(""); }
    }).catch(err => { if (active) { setPins(null); setError(err.message); } });
    return () => { active = false; };
  }, [war.war_id, clan, retry]);
  const own = pins?.find(pin => pin.event === event && pin.uid === uid);
  const note = draft ?? own?.note ?? "";
  const label = item => item ? `${new Date(item.at).toLocaleString()} · ${item.type} · ${item.title}` : "Unavailable event";
  async function save(value) {
    setBusy(true);
    try {
      setPins(await api.clanReview(war.war_id, clan, {event,note:value}));
      setDraft(null);
      setError("");
    } catch (err) {
      if ([401,403,404].includes(err.status)) setPins(null);
      setError(err.message);
    } finally { setBusy(false); }
  }
  return <section className="prep-orders" id="clan-review" tabIndex={-1} aria-label="Clan after-action review">
    <h2>Clan after-action review</h2>
    {error && <p role="alert">{error} <button onClick={() => setRetry(n => n+1)}>Reload review</button></p>}
    {!pins && !error && <p role="status">Loading clan review…</p>}
    {pins && <>
      {events.length ? <fieldset disabled={busy}>
        <label>Replay moment <select value={event} onChange={e => {setEvent(e.target.value); setDraft(null);}}>
          {events.map(item => <option key={item.id} value={item.id}>{label(item)}</option>)}</select></label>
        <label>Your clan note <textarea maxLength={280} value={note} onChange={e => setDraft(e.target.value)} /></label>
        <button className="btn-primary" disabled={!note.trim()} onClick={() => save(note)}>{own ? "Save changes" : "Pin moment"}</button>
        {own && <button className="btn-secondary" onClick={() => save(null)}>Remove pin</button>}
      </fieldset> : <p>No dated replay moments.</p>}
      {pins.length ? <ul>{pins.map(pin => <li key={JSON.stringify([pin.uid,pin.event])}>
        <Link className="battle-text-link" href={replayUrl(war.war_id,pin.event) + "&from=review"}>{label(events.find(item => item.id === pin.event))}</Link>
        <p><strong>{pin.author}</strong> · {pin.note}</p>
      </li>)}</ul> : <p>No moments pinned yet.</p>}
    </>}
  </section>;
}
