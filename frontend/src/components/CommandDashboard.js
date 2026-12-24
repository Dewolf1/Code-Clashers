import EndgamePlanner from "./EndgamePlanner";
import { Crosshair, Flag } from "lucide-react";
import { attacksLeft, baseKey, bestAttack, reservationAt } from "@/lib/battle";

function clanOutlook(war, side, unused) {
  const enemy = side === "a" ? "b" : "a";
  const targets = war.problems.filter((base) => base.assigned_to_clan === war[`clan_${enemy}_id`])
    .map((base) => ({ base, gain: 3 - (bestAttack(base, war)?.stars_earned ?? 0) }))
    .filter(({ gain }) => gain > 0)
    .sort((a, b) => b.gain - a.gain || a.base.slot_position - b.base.slot_position);
  // Each perfect hit can improve one base, even when some attempts are repeats.
  const possible = targets.slice(0, unused ?? targets.length).reduce((sum, target) => sum + target.gain, 0);
  return {
    side, unused, possible, targets,
    name: war[`clan_${side}_name`],
    stars: war[`clan_${side}_stars`] ?? 0,
    destruction: war[`clan_${side}_destruction`] ?? 0,
  };
}

function objective(ours, rival) {
  const gap = rival.stars - ours.stars;
  const lead = gap + 1;
  if (gap < 0) {
    if (-gap > rival.possible) return "Star lead secured. Their best possible score falls short.";
    const secure = rival.possible + gap + 1;
    const ahead = `Ahead by ${-gap} ${gap === -1 ? "star" : "stars"}.`;
    if (secure <= ours.possible) {
      return `${ahead} Earn ${secure} more ${secure === 1 ? "star" : "stars"} to beat their maximum score.`;
    }
    return `${ahead} Hold the lead until time runs out.`;
  }
  if (gap > ours.possible) return "The remaining stars cannot close the gap.";
  const tied = gap === 0;
  const tie = tied ? "Stars tied." : `Add ${gap} ${gap === 1 ? "star" : "stars"} to tie.`;
  const required = (rival.destruction + 0.01).toFixed(2);
  let tiebreak = `Reach at least ${required}% clan destruction to win on tied stars.`;
  if (ours.destruction > rival.destruction) tiebreak = "Your clan currently leads on destruction.";
  else if (ours.destruction === 100) tiebreak = "Both clans have 100% destruction. Tied stars mean a draw.";
  else if (!ours.possible && tied) tiebreak = ours.destruction === rival.destruction
    ? "Level on destruction. The current result is a draw." : "The opponent leads on destruction.";
  else if (rival.destruction === 100) tiebreak = "With the opponent at 100%, match that for a draw.";
  if (ours.possible < lead) return `${tie} ${tiebreak}`;
  return `Earn ${lead} more ${lead === 1 ? "star" : "stars"} to lead. ${tie} ${tiebreak}`;
}

export default function CommandDashboard({ war, side, user, roster, now, onInspect }) {
  const enemy = side === "a" ? "b" : "a";
  const demo = war.war_id === "demo_war";
  const unused = demo ? attacksLeft(war, user.uid) : war.unused_attacks?.[war[`clan_${side}_id`]]
    ?? (roster?.length ? roster.reduce((sum, member) => sum + attacksLeft(war, member.uid), 0) : null);
  const ours = clanOutlook(war, side, unused);
  const rival = clanOutlook(war, enemy, war.unused_attacks?.[war[`clan_${enemy}_id`]]);
  const open = ours.targets.filter(({ base }) => !base.assigned_warrior_uid && !base.tag && !reservationAt(base, now));

  return <section className="war-command" aria-label="Command dashboard">
    <div className="war-command__goal">
      <h2 className="battle-kicker"><Flag size={15} aria-hidden="true" /> Command dashboard</h2>
      <p>{objective(ours, rival)}</p>
    </div>
    {[ours, rival].map((team) => <div key={team.side} data-side={team.side} className="war-command__clan">
      <strong>{team.name}</strong>
      <span>{team.unused == null ? "Map potential" : `${team.unused} unused ${team.unused === 1 ? "attack" : "attacks"}`}</span>
      <b>+{team.possible} ★ possible</b>
    </div>)}
    <details className="war-command__open">
      <summary>{open.length} unclaimed {open.length === 1 ? "target" : "targets"}</summary>
      {open.length ? <div>{open.map(({ base, gain }) =>
        <button key={base.slot_position} type="button" onClick={() => onInspect(baseKey(base, war))}>
          <Crosshair size={14} aria-hidden="true" /> Base {base.slot_position} · {base.title} · +{gain} ★
          {base.battle_order && ` · ${base.battle_order}`}
        </button>)}</div> : <p>No unassigned bases have stars left.</p>}
    </details>
    {war.planning_revision && <EndgamePlanner key={war.war_id} war={war} side={side}
      roster={roster} onInspect={onInspect} />}
  </section>;
}
