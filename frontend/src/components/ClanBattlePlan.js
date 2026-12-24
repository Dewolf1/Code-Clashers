import { useState } from "react";
import ClanPresence, { activityFor, useRosterClock } from "./ClanPresence";
import { api } from "@/lib/api";

export default function ClanBattlePlan({ war, presence, roster, targets, uid, offline, onSelect, onRefresh }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const now = useRosterClock(presence);
  const ready = new Set(war.ready_warriors);
  const assigned = targets.filter((base) => base.assigned_warrior_uid);
  const assignedIds = new Set(assigned.map((base) => base.assigned_warrior_uid));
  const unassignedMembers = roster.filter((member) => !assignedIds.has(member.uid));
  const myAssignment = assignedIds.has(uid);
  const confirmed = ready.has(uid);

  async function toggleReady() {
    setSaving(true);
    setError("");
    try {
      await api.setWarReadiness(war.war_id, !confirmed);
      onRefresh();
    } catch (err) {
      setError(err.message || "Could not update readiness.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="prep-orders prep-plan" aria-labelledby="clan-plan-title">
      <header>
        <div>
          <h2 id="clan-plan-title">Clan battle plan</h2>
          <p className="battle-muted">{targets.length - assigned.length} unassigned · {ready.size} ready</p>
        </div>
        <button type="button" className="btn-secondary" aria-pressed={confirmed}
          disabled={offline || saving || !myAssignment} onClick={toggleReady}>
          {confirmed ? "Ready" : "Mark ready"}
        </button>
      </header>
      {roster.length > 0 && <details className="clan-presence-list">
        <summary>Warrior activity · {roster.length}</summary>
        <ul className="prep-plan__targets">{roster.map(member => <li key={member.uid}>
          <strong>{member.name}</strong>
          <ClanPresence war={war} row={activityFor(presence, member.uid, now)} now={now} />
        </li>)}</ul>
      </details>}
      {!myAssignment && <p className="battle-muted">Get an attack assignment to mark yourself ready.</p>}
      {error && <p role="alert">{error}</p>}
      <ul className="prep-plan__targets">
        {targets.map((base) => {
          const warrior = roster.find((member) => member.uid === base.assigned_warrior_uid);
          return <li key={base.slot_position}>
            <button type="button" onClick={() => onSelect(base)}>Base {base.slot_position} · {base.title}</button>
            <span>{warrior?.name || base.tag || "Unassigned"}</span>
            {ready.has(base.assigned_warrior_uid) && <strong>Ready</strong>}
          </li>;
        })}
      </ul>
      {unassignedMembers.length > 0 && (
        <p className="battle-muted">Awaiting assignments · {unassignedMembers.map((member) => member.name).join(", ")}</p>
      )}
    </section>
  );
}
