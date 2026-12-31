import { Shield } from "lucide-react";
import StarRating from "./StarRating";
import { activeAttackers, baseKey, bestAttack, defenseAttempts, reservationAt, spellsForBase, WAR_SPELLS } from "@/lib/battle";

export function matchesTacticalFilter(base, war, { filter, side, playerSide, playerUid }) {
  if (filter === "stars") {
    return (bestAttack(base, war)?.stars_earned ?? 0) < 3;
  }
  if (filter === "assigned") {
    return Boolean(playerSide && playerUid && side !== playerSide && base.assigned_warrior_uid === playerUid);
  }
  if (filter === "spells") {
    return spellsForBase(war, base).some(
      (spell) => spell.spell_type !== "recon" && Boolean(WAR_SPELLS[spell.spell_type]?.name),
    );
  }
  return false;
}

export function BattleCastle({ destruction = 0, size = 23 }) {
  const damage = destruction >= 100 ? "ruined" : destruction >= 50 ? "burning" : destruction > 0 ? "cracked" : undefined;
  return <span className="battle-castle" data-damage={damage} style={{ "--castle-size": `${size * 2}px` }} aria-hidden="true" />;
}

export default function BattleTerritory({ war, onCompare, comparisonSlots, keyboardNavigation = false, listView = false, pings = [], territoryName, now, impact, side, playerSide, viewSide = playerSide, selected, latest, recentBases, onSelect, selectable = true, showBattleIntel = false, filter = "all", playerUid }) {
  const clanId = war[`clan_${side}_id`];
  const relation = viewSide ? (side === viewSide ? "Allied territory" : "Enemy territory") : `Clan ${side.toUpperCase()}`;
  const territoryLabel = territoryName || (viewSide && !playerSide ? `${relation} · ${war[`clan_${side}_name`]}` : relation);
  const preparing = war.status === "preparation";
  const bases = war.problems.filter((base) => base.assigned_to_clan === clanId)
    .sort((a, b) => a.slot_position - b.slot_position);

  function navigate(event) {
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const node = event.target.closest("[data-base-key]");
    if (!node) return;
    const section = event.currentTarget;
    const nodes = [...section.querySelectorAll("[data-base-key]")];
    const index = nodes.indexOf(node);
    let next;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      next = nodes[Math.max(0, Math.min(nodes.length - 1, index + (event.key === "ArrowUp" ? -1 : 1)))];
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const other = section.parentElement.querySelector(`.battle-territory[data-side="${side === "a" ? "b" : "a"}"]`);
      const targets = other?.querySelectorAll("[data-base-key]");
      if (targets?.length) next = targets[Math.min(index, targets.length - 1)];
    } else return;
    event.preventDefault();
    next?.focus();
  }

  return (
    <section className="battle-territory" data-side={side} aria-label={territoryLabel} onKeyDown={keyboardNavigation ? navigate : undefined}>
      <header><Shield size={15} aria-hidden="true" /> {territoryLabel}</header>
      <div className="battle-nodes" role={listView ? "list" : undefined}>
        {bases.map((base) => {
          const key = baseKey(base, war);
          const signals = pings.filter(item => item.target === key);
          const ping = signals.at(-1);
          const signalText = signals.map(item => `${item.sender} · ${item.text}`).join(", ");
          const hit = impact?.hits.get(key);
          const best = bestAttack(base, war);
          const stars = best?.stars_earned ?? 0;
          const intel = showBattleIntel && war.status === "battle";
          const destruction = best?.destruction_pct;
          const spellNames = intel ? spellsForBase(war, base)
            .filter((spell) => spell.spell_type !== "recon")
            .map((spell) => WAR_SPELLS[spell.spell_type]?.name)
            .filter(Boolean) : [];
          const enemy = playerSide && side !== playerSide;
          const assignment = enemy && base.tag;
          const claim = enemy && intel && reservationAt(base, now);
          const attackers = intel ? activeAttackers(war, base, now) : [];
          const attempts = intel && side === playerSide ? defenseAttempts(war, base).length : 0;
          const details = intel ? [
            `${stars} earned · ${3 - stars} available`,
            ...attackers.map((entry) => {
              const seconds = Math.max(0, Math.floor(now / 1000 - entry.started_at));
              return `Under attack · ${entry.attacker_name} · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
            }),
            attempts > 0 && `${attempts} completed ${attempts === 1 ? "attempt" : "attempts"}`,
            playerSide && side !== playerSide && base.battle_order,
            assignment && `Assigned to ${assignment}`,
            enemy && base.assignment_status && `Assignment ${base.assignment_status}`,
            claim?.label,
            ...spellNames,
            destruction != null && destruction < 100 && `${destruction}% destruction · Tiebreak room`,
          ].filter(Boolean) : [];
          const filtering = intel && filter !== "all";
          const matches = filtering && matchesTacticalFilter(base, war, { filter, side, playerSide, playerUid });
          const marker = side === playerSide
            ? base.defense_traps.length ? `${base.defense_traps.length} armed` : "Unarmed"
            : assignment ? "Assigned" : playerSide ? "Open" : "Base";
          const button = (
            <button key={key} data-base-key={key} data-enchanted={spellNames.length > 0} className="battle-node" type="button" disabled={!selectable} aria-pressed={selected === key} data-recent={latest === key || recentBases?.has(key)}
              data-attacked={attackers.length > 0} data-filter-match={filtering ? Boolean(matches) : undefined}
              aria-label={`Base ${base.slot_position}, ${base.title}, ${preparing ? marker : intel ? details.join(", ") : `${stars} of 3 stars`}${ping ? `, ${signalText}` : ""}${matches ? ", filter match" : ""}${keyboardNavigation ? `, ${territoryLabel}` : ""}`}
              onClick={() => onSelect(key)}>
              <span key={hit?.id ?? "rest"} className="battle-node__crest" data-impact={hit ? "hit" : undefined}>
                <BattleCastle destruction={destruction} />
                <small>{selected === key && <span aria-hidden="true">◆ </span>}{String(base.slot_position).padStart(2, "0")}</small>
              </span>
              {listView && <strong>Base {base.slot_position} · {base.title}</strong>}
              {preparing ? <span className="prep-node-label" data-ready={side === playerSide ? base.defense_traps.length > 0 : Boolean(assignment)}>{marker}</span> : <StarRating stars={stars} size={12} animate={hit?.gained > 0} animateFrom={hit?.from} />}
              {ping && <span key={ping.id} className="map-ping" title={signalText} aria-hidden="true">
                <span><span className="ping-initial">{ping.sender.slice(0, 1)}</span>
                  <span className="ping-name">{ping.sender}</span>{signals.length > 1 && <b>+{signals.length - 1}</b>}
                </span>
                {ping.text}
              </span>}
              {matches && <span className="battle-node__match" aria-hidden="true">Match</span>}
              {intel && <span className="battle-node__intel">
                {details.map((detail, index) => <span key={index} data-order={detail === base.battle_order ? detail : undefined} className={index > 0 && index <= attackers.length ? "battle-attacker" : undefined}>{detail}</span>)}
              </span>}
            </button>
          );
          if (onCompare) return <div key={key} className="battle-node-pick" role={listView ? "listitem" : undefined}>
            {button}
            <button type="button" className="battle-text-link" disabled={comparisonSlots.includes(key)}
              aria-label={`Compare base ${base.slot_position}, ${base.title}`} onClick={() => onCompare(key)}>
              {comparisonSlots.includes(key) ? "Added" : comparisonSlots.every(Boolean) ? "Replace target 2" : "Compare"}
            </button>
          </div>;
          return listView ? <div key={key} role="listitem">{button}</div> : button;
        })}
        {bases.length === 0 && <p className="battle-muted">No bases deployed.</p>}
      </div>
    </section>
  );
}
