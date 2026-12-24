import { useEffect, useState } from "react";

export function useRosterClock(snapshot) {
  const [tick, setTick] = useState(Date.now);
  const running = Boolean(snapshot);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return snapshot ? snapshot.server_time + Math.max(0, tick - snapshot.received) / 1000 : tick / 1000;
}

export function activityFor(snapshot, uid, now) {
  if (!snapshot) return { status: "unknown" };
  const row = snapshot.members.find(item => item.uid === uid);
  if (!row || row.expires_at <= now) return { status: "offline" };
  if (row.idle_at <= now) return { status: "idle" };
  return row;
}

const labels = { unknown: "Presence unavailable", online: "Online", offline: "Offline", idle: "Idle", coding: "Coding", scouting: "Scouting" };

export default function ClanPresence({ war, row, now }) {
  const seconds = Math.max(0, Math.floor(now - row.started_at));
  return <span className="clan-activity" data-state={row.status}>
    {labels[row.status]}
    {row.target && <> · {war[`clan_${row.target[0]}_name`]} · Base {row.target.slice(2)}</>}
    {row.status === "coding" && <time aria-live="off"> · {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</time>}
  </span>;
}
