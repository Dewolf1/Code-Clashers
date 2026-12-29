"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { attacksLeft } from "@/lib/battle";

export default function AttackHandoff({ war, target, uid, roster = [], offer, offline, refresh }) {
  const [recipient, setRecipient] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const candidates = roster.filter(member => member.uid !== uid && attacksLeft(war, member.uid) > 0);
  const incoming = offer?.recipient === uid;
  const slot = offer?.slot_position ?? target.slot_position;
  async function respond(action) {
    setBusy(true);
    setNotice("");
    try {
      await api.handoff(war.war_id, {
        action, territory: offer?.territory ?? target.assigned_to_clan, slot_position: slot,
        version: offer?.version ?? target.plan_version ?? 0,
        ...(offer ? {offer_id:offer.id} : {recipient}),
      });
      setNotice({offer:"Offer sent.", cancel:"Offer canceled.", decline:"Offer declined.", accept:"Assignment transferred."}[action]);
    } catch (err) { setNotice(err.message || "Could not update the handoff."); }
    finally { await refresh(); setBusy(false); }
  }
  return <section className="target-plan" aria-label={`Attack handoff for base ${slot}`}>
    <strong>{offer ? `Base ${slot} · Attack handoff` : "Hand off this attack"}</strong>
    <fieldset disabled={busy || offline}>
      {offer ? <>
        <p>{incoming ? `${offer.sender_name} offered you this target.` : `Waiting for ${offer.recipient_name} to respond.`}</p>
        {incoming ? <>
          <button type="button" onClick={() => respond("accept")}>Accept handoff</button>
          <button type="button" onClick={() => respond("decline")}>Decline handoff</button>
        </> : <button type="button" onClick={() => respond("cancel")}>Cancel offer</button>}
      </> : candidates.length ? <>
        <label>Offer to teammate <select value={recipient} onChange={e => setRecipient(e.target.value)}>
          <option value="">Choose a warrior</option>{candidates.map(member =>
            <option key={member.uid} value={member.uid}>{member.name} · {attacksLeft(war,member.uid)} left</option>)}</select></label>
        <button type="button" disabled={!candidates.some(member => member.uid === recipient)} onClick={() => respond("offer")}>Offer target</button>
      </> : <p>No available teammate with attacks remaining.</p>}
    </fieldset>
    {notice && <p role="status">{notice}</p>}
  </section>;
}
