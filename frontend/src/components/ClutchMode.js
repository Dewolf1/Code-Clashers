import { useState } from "react";
import { baseKey } from "@/lib/battle";
import { clutchRoute } from "@/lib/clutch";

export default function ClutchMode({ war, side, user, roster, now, onInspect }) {
  const key = `clutch-dismissed:${war.war_id}:${user.uid}`;
  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem(key) === "1"; } catch { return false; }
  });
  const left = Date.parse(war.battle_end) - now;
  if (dismissed || war.status !== "battle" || !(left > 0 && left <= 60000)) return null;
  const rival = side === "a" ? "b" : "a";
  const gap = war[`clan_${rival}_stars`] - war[`clan_${side}_stars`];
  const damage = war[`clan_${rival}_destruction`];
  const damageMargin = Number((war[`clan_${side}_destruction`] - damage).toFixed(2));
  const tied = gap === 0 && damageMargin === 0;
  const uids = war.war_id === "demo_war" ? [user.uid] : war.planning_members ?? roster?.map(r => r.uid);
  const plan = uids && clutchRoute(war, side, uids, now);
  function openPlanner() {
    const planner = document.getElementById("endgame-planner");
    if (!planner) return;
    planner.closest(".command-drawer").open = true;
    planner.open = true;
    planner.querySelector("summary").focus();
  }
  return <section className="clutch-panel" aria-label="Final-minute tactics">
    <header><h2>Final-minute tactics</h2><button type="button" onClick={() => {
      setDismissed(true);
      try { sessionStorage.setItem(key, "1"); } catch { /* Keep dismissal in memory. */ }
    }}>Dismiss</button></header>
    <p><strong>{gap === 0 ? tied ? "Live draw" : "Stars tied" : `${Math.abs(gap)} ★ ${gap > 0 ? "behind" : "ahead"}`}</strong>
      {" · "}{Math.max(0,gap)} ★ to match or exceed · {Math.max(0,gap+1)} ★ to lead outright</p>
    <p>{gap === 0 && !tied && `${Math.abs(damageMargin)} destruction points ${damageMargin > 0 ? "ahead" : "behind"}. ` }On tied stars, {damage >= 100 ? "100% destruction can only draw." : `${(damage + 0.01).toFixed(2)}% destruction wins.`}</p>
    <strong>{!plan ? "Checking clan roster…" : plan.ahead ? "Protect the lead" :
      plan.wins ? "Reachable comeback" : "No winning route under current orders"}</strong>
    <small>Projection assumes perfect hits and no further enemy gains.</small>
    {plan?.route.slice(0, 3).map(({ base, uid, stars, live }) => <button key={base.slot_position} type="button" onClick={() => onInspect(baseKey(base, war))}>
      {roster?.find(r => r.uid === uid)?.name || uid} → Base {base.slot_position} · +{stars} ★{live && " · In progress"}
    </button>)}
    {plan?.route.length > 3 && <small>{plan.route.length} distinct bases in the full route.</small>}
    {war.planning_revision && <button type="button" onClick={openPlanner}>Open endgame planner</button>}
  </section>;
}
