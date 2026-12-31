import Link from "next/link";
import { baseKey, bestAttack, spellsForBase, WAR_SPELLS } from "@/lib/battle";

export default function TargetComparison({ war, bases, slots, changeSlot, attackFor, onInspect }) {
  return <section className="target-comparison" aria-label="Enemy target comparison">
    {slots.map((key, index) => {
      const base = bases.find(item => baseKey(item, war) === key);
      const best = base && bestAttack(base, war);
      const stars = best?.stars_earned ?? 0;
      const destruction = best?.destruction_pct ?? 0;
      const attack = base && attackFor(base);
      const spells = base ? spellsForBase(war, base).filter(s => s.spell_type !== "recon")
        .map(s => WAR_SPELLS[s.spell_type]?.name).filter(Boolean) : [];
      return <div key={index} className="target-comparison__base">
        <label>Target {index + 1}
          <select value={base ? key : ""} onChange={event => changeSlot(index, event.target.value)}>
            <option value="">Choose enemy base</option>
            {bases.map(item => {
              const id = baseKey(item, war);
              return <option key={id} value={id} disabled={slots[1-index] === id}>Base {item.slot_position} · {item.title}</option>;
            })}
          </select>
        </label>
        {base && <>
          <dl>
            <dt>Best attack</dt><dd>{best ? `${stars}★ · ${destruction}% destruction` : "Unattacked"}</dd>
            <dt>Clan stars available</dt><dd>{stars === 3 ? "All 3 stars earned" : `3★ adds ${3-stars} clan ${stars === 2 ? "star" : "stars"}`}</dd>
            <dt>Equal-star tiebreak</dt><dd>{destruction === 100 ? "Destruction already at 100%" : `Beat ${destruction}% at ${stars}★`}</dd>
            <dt>Public spells</dt><dd>{spells.join(", ") || "None"}</dd>
            <dt>Orders and claims</dt><dd>{[base.battle_order, base.tag ? `Assigned to ${base.tag}` : base.assigned_warrior_uid && `Assigned to ${base.assigned_warrior_uid}`, attack.claim?.label].filter(Boolean).join(" · ") || "Unclaimed"}</dd>
            <dt>Attacking now</dt><dd>{attack.attackers.map(a => a.attacker_name || a.attacker_uid).join(", ") || "No active attacks"}</dd>
          </dl>
          <button type="button" className="battle-text-link" onClick={() => onInspect(key)}>Inspect base {base.slot_position}</button>
          {attack.canAttack ? <Link className="btn-primary" href={attack.attackUrl} onClick={attack.checkTarget}>Prepare attack</Link>
            : <button className="btn-primary" disabled>Prepare attack</button>}
        </>}
      </div>;
    })}
  </section>;
}
