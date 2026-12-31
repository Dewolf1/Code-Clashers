"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import "@/styles/strategy-board.css";

function Board({ warId, uid, roster, targets, onPublish, onInspect }) {
  const [board, setBoard] = useState(null);
  const [edit, setEdit] = useState(null);
  const [review, setReview] = useState(null);
  const [warrior, setWarrior] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const request = useRef(0);

  useEffect(() => {
    async function load() {
      const sequence = ++request.current;
      try {
        const next = await api.getStrategy(warId);
        if (sequence !== request.current) return;
        setBoard(next);
        if (!next.officer) { setEdit(null); setReview(null); }
      } catch (err) {
        if (sequence !== request.current) return;
        if ([401, 403, 404, 409].includes(err.status)) {
          setBoard(null);
          setEdit(null);
          setReview(null);
        }
        setNotice(err.message);
      }
    }
    load();
    const timer = setInterval(load, 15000);
    window.addEventListener("online", load);
    return () => { request.current++; clearInterval(timer); window.removeEventListener("online", load); };
  }, [warId]);

  const nameOf = id => roster.find(member => member.uid === id)?.name || id;
  const routeList = routes => <ol>{routes.map(route =>
    <li key={route.slot}>{nameOf(route.uid)} → Base {route.slot}</li>)}</ol>;
  const selected = review?.draft;
  function openDraft(draft) {
    setEdit({ id: "", name: "", notes: "", routes: [], ...draft, revision: draft ? review.revision : board.revision });
    setReview(null);
    setNotice("");
  }
  function assign(base, id) {
    if (!roster.some(member => member.uid === id)) return;
    const route = { slot: base.slot_position, uid: id, version: base.plan_version || 0 };
    setEdit(current => ({ ...current, routes: [...current.routes.filter(r => r.slot !== route.slot), route] }));
  }
  async function submit(payload) {
    setBusy(true);
    try {
      const next = await api.updateStrategy(warId, payload);
      request.current++;
      setBoard(next);
      setEdit(null);
      setReview(null);
      if (payload.action === "publish") onPublish();
      setNotice({ save:"Draft saved.", publish:"Assignments published to Clan Comms.", delete:"Draft removed.", acknowledge:"Plan acknowledged." }[payload.action]);
    } catch (err) {
      setNotice(err.message);
      if (err.status === 403) { setBoard(null); setEdit(null); }
      if (err.status === 409) {
        onPublish();
        try { setBoard(await api.getStrategy(warId)); } catch { setBoard(null); }
        setReview(null);
      }
    } finally { setBusy(false); }
  }

  const published = board?.published;
  return <div className="strategy-body">
    {notice && <p role="status">{notice}</p>}
    {!board && !notice && <p role="status">Loading clan strategy…</p>}
    {board && <fieldset disabled={busy}>
      <legend>Published plan</legend>
      {published ? <>
        <strong>{published.name}</strong>{routeList(published.routes)}
        {published.notes && <p className="strategy-notes">{published.notes}</p>}
        <section aria-label="Your assignment changes">
          <h3>Your assignments · Revision {published.revision}</h3>
          {board.personal_changes == null ? <p>Earlier assignment history is unavailable.</p>
            : board.personal_changes.length === 0 ? <p>No changes to your targets in this plan.</p>
            : <ul>{board.personal_changes.map(change => {
              const base = targets.find(item => item.slot_position === change.slot);
              const added = change.current === uid;
              return <li key={change.slot}>
                <strong>Base {change.slot}{base && ` · ${base.title}`}</strong>{" · "}
                {added ? (change.previous ? `Reassigned to you from ${nameOf(change.previous)}` : "Added to your plan")
                  : change.current ? `Reassigned to ${nameOf(change.current)}` : "Removed from your plan"}
                {added && base && <button type="button" onClick={() => onInspect(base)}>Inspect base {change.slot}</button>}
              </li>;
            })}</ul>}
        </section>
        <p>{published.acknowledged.length} acknowledged</p>
        <button disabled={published.acknowledged.includes(uid)} onClick={() =>
          submit({ action:"acknowledge", revision:published.revision })}>
          {published.acknowledged.includes(uid) ? "Acknowledged" : "Acknowledge plan"}</button>
      </> : <p>No plan published yet.</p>}
    </fieldset>}
    {board?.officer && <fieldset disabled={busy}>
      <legend>Officer drafts</legend>
      <div className="strategy-actions">{board.drafts.map(draft =>
        <button key={draft.id} aria-pressed={review?.draft.id === draft.id} onClick={() => {
          setReview({draft, revision:board.revision}); setEdit(null); setNotice("");
        }}>{draft.name}</button>)}
        <button onClick={() => openDraft(null)} disabled={board.drafts.length >= 6}>New draft</button>
      </div>
      {selected && <>
        <h3>Review {selected.name}</h3>{routeList(selected.routes)}
        {selected.notes && <p className="strategy-notes">{selected.notes}</p>}
        <div className="strategy-actions">
          <button onClick={() => openDraft(selected)}>Edit draft</button>
          <button onClick={() => submit({ action:"publish", draft_id:selected.id, revision:review.revision })}>Publish assignments</button>
          <button onClick={() => submit({ action:"delete", draft_id:selected.id, revision:review.revision })}>Remove draft</button>
        </div>
      </>}
      {edit && <>
        <label>Draft name<input maxLength={60} value={edit.name} onChange={e => setEdit({...edit, name:e.target.value})} /></label>
        <label>Notes<textarea maxLength={1000} value={edit.notes} onChange={e => setEdit({...edit, notes:e.target.value})} /></label>
        <p>Choose or drag a warrior, then assign a base. Routes run in the order you add them.</p>
        <div className="strategy-actions">{roster.map(member =>
          <button key={member.uid} draggable aria-pressed={warrior === member.uid} onClick={() => setWarrior(member.uid)}
            onDragStart={e => e.dataTransfer.setData("text/plain", member.uid)}>{member.name}</button>)}</div>
        <div className="strategy-targets">{targets.map(base => <button key={base.slot_position}
          aria-disabled={!warrior} onClick={() => assign(base, warrior)} onDragOver={e => e.preventDefault()}
          onDrop={e => { e.preventDefault(); assign(base, e.dataTransfer.getData("text/plain")); }}>
          Base {base.slot_position} · {base.title}<small>Current assignment · {base.tag || "Unassigned"}</small>
        </button>)}</div>
        <ol>{edit.routes.map(route => <li key={route.slot}>{nameOf(route.uid)} → Base {route.slot}{" "}
          <button aria-label={`Remove route to base ${route.slot}`} onClick={() =>
            setEdit({...edit, routes:edit.routes.filter(r => r.slot !== route.slot)})}>Remove</button></li>)}</ol>
        <div className="strategy-actions">
          <button disabled={!edit.name.trim() || !edit.routes.length} onClick={() => submit({ action:"save",
            revision:edit.revision, draft_id:edit.id, name:edit.name, notes:edit.notes,
            routes:edit.routes.map(r => ({...r, version:targets.find(b => b.slot_position === r.slot)?.plan_version || 0})) })}>Save draft</button>
          <button onClick={() => setEdit(null)}>Cancel editing</button>
        </div>
      </>}
    </fieldset>}
  </div>;
}

export default function StrategyBoard(props) {
  const [open, setOpen] = useState(false);
  return <section className="prep-orders strategy-board" aria-label="Clan strategy board">
    <button className="strategy-heading" aria-expanded={open} onClick={() => setOpen(!open)}>
      Clan strategy board <span>{open ? "Close" : "Open"}</span></button>
    {open && <Board {...props} />}
  </section>;
}
