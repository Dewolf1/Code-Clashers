import { Castle, Shield } from "lucide-react";
import StarRating from "./StarRating";
import { baseKey, bestAttack } from "@/lib/battle";

export default function BattleTerritory({ war, side, playerSide, selected, latest, onSelect, selectable = true }) {
  const clanId = war[`clan_${side}_id`];
  const relation = playerSide ? (side === playerSide ? "Allied territory" : "Enemy territory") : `Clan ${side.toUpperCase()}`;
  const preparing = war.status === "preparation";
  const bases = war.problems.filter((base) => base.assigned_to_clan === clanId)
    .sort((a, b) => a.slot_position - b.slot_position);

  return (
    <section className="battle-territory" data-side={side} aria-label={relation}>
      <header><Shield size={15} aria-hidden="true" /> {relation}</header>
      <div className="battle-nodes">
        {bases.map((base) => {
          const key = baseKey(base, war);
          const stars = bestAttack(base, war)?.stars_earned ?? 0;
          const marker = side === playerSide
            ? base.defense_traps.length ? `${base.defense_traps.length} armed` : "Unarmed"
            : base.tag ? "Assigned" : "Open";
          return (
            <button key={key} className="battle-node" type="button" disabled={!selectable} aria-pressed={selected === key} data-recent={latest === key}
              aria-label={`Base ${base.slot_position}, ${base.title}, ${preparing ? marker : `${stars} of 3 stars`}`}
              onClick={() => onSelect(key)}>
              <span className="battle-node__crest">
                <Castle size={23} aria-hidden="true" />
                <small>{String(base.slot_position).padStart(2, "0")}</small>
              </span>
              {preparing ? <span className="prep-node-label" data-ready={side === playerSide ? base.defense_traps.length > 0 : Boolean(base.tag)}>{marker}</span> : <StarRating stars={stars} size={12} />}
            </button>
          );
        })}
        {bases.length === 0 && <p className="battle-muted">No bases deployed.</p>}
      </div>
    </section>
  );
}
