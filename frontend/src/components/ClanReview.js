"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { battleActivity, replayUrl } from "@/lib/battle";

function PinAssignment({pin, item, warId, clan, uid, members, leader, onAssign}) {
  const [goal,setGoal] = useState("");
  const [assignee,setAssignee] = useState("");
  const [busy,setBusy] = useState(false);
  const task = pin.assignment;
  const result = task?.result;
  return <>
    {task && <div><strong>Practice goal · {task.name}</strong><p>{task.goal}</p>
      {result ? <p>Completed · {result.status.replaceAll("_"," ")} · {result.stars_earned}★ · {result.destruction_pct}% destruction · {result.total_time_ms} ms · {result.language}</p>
        : <p>The first judged submission completes this assignment.</p>}
      {task.uid === uid && <Link className="battle-text-link" href={`/wars/${encodeURIComponent(warId)}/replay/practice?${new URLSearchParams({event:pin.event,clan,assignment:task.id})}`}>Open assigned rematch</Link>}
    </div>}
    {leader && (item?.type === "attack" && item.data.problem_id ? <details><summary>{task ? "Update rematch assignment" : "Assign practice rematch"}</summary>
      <form onSubmit={async e => {e.preventDefault();setBusy(true);try {await onAssign({author:pin.uid,event:pin.event,assignee,goal});} finally {setBusy(false);}}}>
        <fieldset disabled={busy}><label>Clanmate<select required value={assignee} onChange={e => setAssignee(e.target.value)}>
          <option value="">Choose a member</option>{members.map(id => <option key={id}>{id}</option>)}</select></label>
          <label>Practice goal<textarea required maxLength={200} value={goal} onChange={e => setGoal(e.target.value)}/></label>
          <button className="btn-primary" disabled={!assignee || !goal.trim()}>Assign rematch</button></fieldset>
      </form></details> : <p>This moment has no linked practice attack.</p>)}
  </>;
}

export default function ClanReview({ war, uid, clan, leader }) {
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
  const [members,setMembers] = useState([]);
  useEffect(() => {
    if (!leader) return;
    let active = true;
    api.getClan(clan).then(data => {if (active) setMembers(data.member_uids);})
      .catch(err => {if (active) setError(err.message);});
    return () => {active = false;};
  }, [leader,clan,retry]);
  async function assign(payload) {
    try { setPins(await api.assignReview(war.war_id,clan,payload)); setError(""); }
    catch (err) {setError(err.message); if (err.status === 403) setPins(null);}
  }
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
      <button type="button" className="battle-text-link" disabled={busy} onClick={() => setRetry(n => n+1)}>Refresh clan review</button>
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
        <PinAssignment pin={pin} item={events.find(item => item.id === pin.event)} warId={war.war_id}
          clan={clan} uid={uid} members={members} leader={leader} onAssign={assign} />
      </li>)}</ul> : <p>No moments pinned yet.</p>}
    </>}
  </section>;
}
