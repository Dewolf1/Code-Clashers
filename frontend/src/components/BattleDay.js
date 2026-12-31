"use client";

import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { Activity, Binoculars, Clock3, Film, Flag, Shield, Snowflake, Sparkles, Swords, Trophy, Zap } from "lucide-react";
import WarAnalytics from "./WarAnalytics";
import { efficiency, Opportunities, PersonalPerformance, WarHighlights } from "./WarPerformance";
import ClanPresence, { activityFor, useRosterClock } from "./ClanPresence";
import StarRating from "./StarRating";
import { sounds } from "@/lib/sounds";
import { api } from "@/lib/api";
import { attacksLeft, battleActivity, baseKey, replayUrl, reservationAt, spellInfo, spellsForBase, WAR_SPELLS } from "@/lib/battle";

const SPELL_ICONS = { recon: Binoculars, time_warp: Clock3, rage: Zap, freeze: Snowflake, defensive_wall: Shield };
const MEDALS = ["a", "b"];

function ratingText(delta) {
  return delta > 0 ? `+${delta}` : String(delta);
}

function RatingChange({ rating }) {
  return rating ? <span className="war-rating">
    <strong data-change={Math.sign(rating.delta)}>{ratingText(rating.delta)} ELO</strong>
    <small>{rating.before} → {rating.after}</small>
  </span> : <span className="battle-muted">—</span>;
}

function useSpellClock(arsenal) {
  const [now, setNow] = useState(0);
  const serverTime = arsenal?.server_time;
  useEffect(() => {
    if (!serverTime) return;
    const start = Date.now();
    const timer = setInterval(() => setNow(serverTime + (Date.now() - start) / 1000), 1000);
    return () => clearInterval(timer);
  }, [serverTime]);
  return Math.max(now, serverTime || 0);
}

export function BattleSpells({ war, base, clanId, officer, offline, onRefresh }) {
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState(null);
  const [sent, setSent] = useState(null);
  const arsenal = war.arsenal;
  const now = useSpellClock(arsenal);
  const castSpells = spellsForBase(war, base);
  const enemy = base.assigned_to_clan !== clanId;
  const territory = base.assigned_to_clan === war.clan_a_id ? war.clan_a_name : war.clan_b_name;
  const options = enemy ? ["recon", "time_warp", "rage", "freeze"] : ["defensive_wall"];
  const wall = castSpells.some(spell => spell.spell_type === "defensive_wall");
  const revision = arsenal?.revision;
  const stale = preview && preview.revision !== revision;

  async function cast(spell) {
    if (busy || stale) return;
    setBusy(spell);
    setNotice("");
    try {
      const result = await api.castSpell(war.war_id, { spell_type: spell, target_slot: base.slot_position, revision });
      setSent({ spell, revision });
      setNotice(result.effect_summary);
      sounds.playBattleCue("tick");
    } catch (err) {
      setNotice(err.message || "The spell could not be confirmed.");
    } finally {
      setPreview(null);
      setBusy("");
      onRefresh();
    }
  }

  return <section className="battle-arsenal" aria-label="Spells for selected base">
    <h3><Sparkles size={17} aria-hidden="true" /> Tactical Spells</h3>
    {arsenal && <div className="spell-mana">
      <strong>Clan mana · {arsenal.mana} / {arsenal.capacity}</strong>
      <meter aria-label="Clan mana" min="0" max={arsenal.capacity} value={arsenal.mana} />
      <small>Shared through Battle Day · No refill</small>
    </div>}
    {enemy && wall && <p className="battle-muted">Enemy Defensive Wall active · 60% required for the first star.</p>}
    {stale && <p role="status" className="prep-feedback">Spells changed. Preview again before casting.</p>}
    {options.map(spell => {
      const Icon = SPELL_ICONS[spell];
      const active = castSpells.some(item => item.cast_by_clan === clanId && item.spell_type === spell);
      const rule = arsenal?.rules[spell];
      const seconds = Math.ceil((rule?.ready_at || 0) - now);
      const { name, description } = spellInfo(war, castSpells, spell);
      const blocked = war.spell_version === 1 && wall && spell === "freeze";
      const reason = offline ? "Casting unavailable" : war.spell_version && !rule ? "Waiting for clan mana"
        : !enemy && !officer ? "Leader or elder required"
        : rule && !rule.phases.includes(war.status) ? "Unlocks on Battle Day"
        : blocked ? "Blocked by Defensive Wall"
        : rule && !rule.charges ? "No charges left"
        : seconds > 0 ? `Cooldown · ${seconds}s`
        : rule && arsenal.mana < rule.cost ? "Not enough mana"
        : sent && sent.revision === revision && (arsenal || sent.spell === spell) ? "Refreshing spells…" : "";
      const selected = preview?.spell === spell && !stale && !active;
      return <div key={spell} className="battle-spell" data-preview={selected}>
        <Icon size={18} aria-hidden="true" />
        <div><strong>{name}</strong>
          {rule && <small className="spell-price">{rule.cost} mana · {rule.charges} {rule.charges === 1 ? "charge" : "charges"}{active && seconds > 0 && ` · ${seconds}s`}</small>}
          <small>{blocked ? "Blocked by Defensive Wall" : description}</small>
          {!active && reason && !blocked && <small className="spell-reason">{reason}</small>}
        </div>
        {active ? <span className="battle-spell__active">{blocked ? "Blocked" : spell === "recon" ? "Scouted" : "Active"}</span> :
          <button type="button" className="btn-secondary" aria-label={`Preview ${name}`} aria-expanded={selected}
            disabled={Boolean(reason || busy)} onClick={() => {
              setNotice("");
              setPreview(selected ? null : { spell, revision });
              sounds.playBattleCue("tick");
            }}>Preview</button>}
        {selected && <div className="spell-preview">
          <strong>{name} → {territory} · Base {base.slot_position}</strong>
          <p>{rule?.effects?.[base.slot_position] || description}</p>
          {rule && <>
            <b>Clan mana · {arsenal.mana} → {arsenal.mana - rule.cost}</b>
            <small>{rule.charges - 1} {rule.charges === 2 ? "charge" : "charges"} left after cast · {rule.cooldown}s cooldown</small>
          </>}
          <div><button type="button" className="btn-primary" disabled={Boolean(reason || busy)}
            onClick={() => cast(spell)}>{busy ? "Casting…" : `Cast ${name}`}</button>
            <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => setPreview(null)}>Cancel</button>
          </div>
        </div>}
      </div>;
    })}
    {notice && <p className="prep-feedback" role="status">{notice}</p>}
  </section>;
}

export function ClanAttackAvailability({ war, roster, targets, onSelect, onRetry, leader, presence }) {
  const [availableOnly, setAvailableOnly] = useState(false);
  const now = useRosterClock(presence);
  const members = (roster ?? []).map(member => ({
    ...member, remaining: attacksLeft(war, member.uid), row: activityFor(presence, member.uid, now),
    attacking: war.active_attacks?.find(hit => hit.attacker_uid === member.uid && hit.expires_at > now),
  }));
  const remaining = members.filter(member => member.remaining > 0);
  const total = remaining.reduce((sum, member) => sum + member.remaining, 0);
  const available = remaining.filter(member => !member.attacking && ["online", "scouting"].includes(member.row.status));
  const filtered = leader && availableOnly;
  const spent = members.filter(member => !member.remaining);

  function warrior(member) {
    const assigned = targets.filter(base => base.assigned_warrior_uid === member.uid);
    const reserved = targets.filter(base => reservationAt(base, now * 1000)?.uid === member.uid);
    return <li key={member.uid}>
      <strong>{member.name}</strong>
      <ClanPresence war={war} row={member.row} now={now} />
      <span>{member.remaining} {member.remaining === 1 ? "attack" : "attacks"} left</span>
      {member.attacking && <span className="clan-attacking">Attacking · Base {member.attacking.target_position}</span>}
      {reserved.map(base => <button key={`reserved-${base.slot_position}`} type="button" onClick={() => onSelect(base)}>
        Reserved · Base {base.slot_position}
      </button>)}
      {assigned.length ? assigned.map(base => <button key={base.slot_position} type="button" onClick={() => onSelect(base)}>
        Base {base.slot_position} · {base.title}
      </button>) : <span className="battle-muted">No assigned target</span>}
    </li>;
  }

  return <section className="prep-orders prep-plan" aria-labelledby="clan-attacks-title">
    <header>
      <h2 id="clan-attacks-title">Clan attacks remaining</h2>
      {Boolean(roster?.length) && <strong>{total} {total === 1 ? "attack" : "attacks"} left</strong>}
    </header>
    {leader && Boolean(roster?.length) && <button type="button" className="btn-secondary presence-filter"
      aria-pressed={availableOnly} onClick={() => setAvailableOnly(!availableOnly)}>
      Available warriors · {available.length}
    </button>}
    {roster === null ? <p role="status">Loading clan roster…</p>
      : !roster.length ? <p role="status">Clan roster unavailable. <button type="button" onClick={onRetry}>Retry</button></p>
      : !remaining.length ? <p className="battle-muted">Every warrior has used their attacks.</p>
      : filtered && !available.length ? <p className="battle-muted">No warriors available right now.</p>
      : <ul className="prep-plan__targets">{(filtered ? available : remaining).map(warrior)}</ul>}
    {presence && !filtered && spent.length > 0 && <details className="clan-presence-list">
      <summary>All attacks used · {spent.length}</summary>
      <ul className="prep-plan__targets">{spent.map(warrior)}</ul>
    </details>}
  </section>;
}

export function BaseAttackHistory({ war, base, best }) {
  const attempts = battleActivity(war).filter((event) => event.type === "attack" && event.base === base);
  return <section className="base-attack-history" aria-label="Base attack history">
    <h3>Attack history</h3>
    {war.status === "ended" && <Link className="battle-text-link" href={replayUrl(war.war_id, null, baseKey(base, war))}>
      Follow this base in replay</Link>}
    {attempts.length ? <ol>{attempts.map(({ data, id, title, at }, index) => (
      <li key={id}>
        <strong>{index + 1}. {title}</strong>
        <span>{data.stars_earned}/3 stars · {data.destruction_pct}% destruction</span>
        {data === best && (data.stars_earned > 0 || data.destruction_pct > 0) &&
          <small>Counts toward clan score</small>}
        {war.status === "ended" && at !== null &&
          <Link className="battle-text-link" href={replayUrl(war.war_id, id)}
            aria-label={`Replay attack ${index + 1} by ${title}`}>Replay attack</Link>}
      </li>
    ))}</ol> : <p className="battle-muted">No attacks recorded on this base.</p>}
  </section>;
}

export function SpectatorSpellEffects({ war, base }) {
  const spells = spellsForBase(war, base)
    .filter((spell) => spell.spell_type !== "recon" && WAR_SPELLS[spell.spell_type]);
  return <section className="battle-arsenal" aria-label="Public spell effects">
    <h3><Sparkles size={17} aria-hidden="true" /> Public spell effects</h3>
    {spells.length ? spells.map((spell) => {
      const { name, description } = spellInfo(war, spells, spell.spell_type);
      const clan = spell.cast_by_clan === war.clan_a_id ? war.clan_a_name : war.clan_b_name;
      return <div key={spell.spell_id} className="battle-spell">
        <Sparkles size={17} aria-hidden="true" />
        <div><strong>{name} · {clan}</strong><small>{description}</small></div>
      </div>;
    }) : <p className="battle-muted">No public spells on this base.</p>}
  </section>;
}

export function BattleFeed({ war, live, onSelect, spectator = false, catchUp, onDismiss }) {
  const [filter, setFilter] = useState("all");
  const activity = battleActivity(war)
    .filter((event) => event.data.spell_type !== "recon" || (!spectator && war.status === "ended"))
    .sort((a, b) => (b.at ?? -Infinity) - (a.at ?? -Infinity));
  const [revealed, setRevealed] = useState(null);
  const firstIndex = catchUp ? activity.findIndex(({ type, id }) => `${type}:${id}` === catchUp.first) : -1;
  const limit = catchUp && revealed === catchUp.first ? Math.max(20, firstIndex + 1) : 20;
  const latest = activity[0];
  const rows = activity.filter((entry) => filter === "all" || entry.type === filter).slice(0, limit);

  return (
    <section className="battle-feed" aria-labelledby="battle-feed-title">
      <header>
        <h2 id="battle-feed-title"><Activity size={20} aria-hidden="true" /> Battle Feed</h2>
        <span className="battle-feed__status" data-live={live}>{war.status === "ended" ? "Final log" : live ? "Live" : "Polling updates"}</span>
      </header>
      {firstIndex >= 0 && <section className="battle-notice" aria-label="While you were away">
        <h3>While you were away</h3>
        <p role="status">{catchUp.attacks} {catchUp.attacks === 1 ? "attack" : "attacks"} · {catchUp.spells} {catchUp.spells === 1 ? "spell" : "spells"}
          {" · "}{catchUp.changes.join(" · ") || "No score change"}</p>
        <a className="battle-text-link" href={`#feed-${encodeURIComponent(catchUp.first)}`} onClick={() => {
          flushSync(() => { setFilter("all"); setRevealed(catchUp.first); });
          document.getElementById(`feed-${catchUp.first}`)?.focus();
        }}>First missed action</a>{" · "}<button type="button" onClick={onDismiss}>Dismiss</button>
      </section>}
      <span className="sr-only" role="status">{live && latest && (latest.type === "attack"
        ? `${latest.data.attacker_name || latest.data.attacker_uid} earned ${latest.data.stars_earned} stars on base ${latest.data.target_position}`
        : `${WAR_SPELLS[latest.data.spell_type]?.name || "Spell"} cast on base ${latest.data.target_slot}`)}</span>
      <div className="battle-feed__filters" aria-label="Filter battle feed">
        {[["all", "All actions"], ["attack", "Attacks"], ["spell", "Spells"]].map(([value, label]) =>
          <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}
      </div>
      {rows.length ? <ul aria-label="Recent battle activity">
        {rows.map(({ type, data, id, at, clan, base, title, starsAdded, destructionChange }) => {
          const isAttack = type === "attack";
          const side = clan === war.clan_a_id ? "a" : "b";
          const Icon = isAttack ? Swords : SPELL_ICONS[data.spell_type] || Sparkles;
          return <li key={`${type}:${id}`} id={`feed-${type}:${id}`} tabIndex={-1} data-side={side}>
            <Icon size={17} aria-hidden="true" />
            <div className="battle-feed__entry">
              <strong>{title}</strong>
              <span>{war[`clan_${side}_name`]} · {base ? `Base ${base.slot_position} · ${base.title}` : "Battlefield"}</span>
              {isAttack && <span>{data.destruction_pct}% destruction</span>}
              {isAttack && <span className="battle-feed__score-change">
                {starsAdded > 0 && `+${starsAdded} ${starsAdded === 1 ? "star" : "stars"} to clan score`}
                {starsAdded > 0 && destructionChange !== 0 && " · "}
                {destructionChange !== 0 && `${destructionChange > 0 ? "+" : ""}${destructionChange} pts base destruction`}
                {starsAdded === 0 && destructionChange === 0 && "No score change"}
              </span>}
            </div>
            <div className="battle-feed__result">
              {isAttack && <StarRating stars={data.stars_earned} size={14} />}
              {at > 0 && <time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>}
            </div>
            {war.status === "ended" && at !== null
              ? <Link href={replayUrl(war.war_id, id)} className="battle-feed__inspect" aria-label={`Replay ${title}`}>Replay</Link>
              : base && <button type="button" className="battle-feed__inspect" onClick={() => onSelect(baseKey(base, war))} aria-label={`Inspect ${base.title} on the battlefield`}>Inspect</button>}
          </li>;
        })}
      </ul> : <p className="battle-muted">{filter === "all" ? "Attack and spell updates will appear here." : "No entries for this filter."}</p>}
    </section>
  );
}

export function WarResults({ war, playerSide, playerUid, linkToReplay = replayUrl, broadcast = false }) {
  const [selection, setSelection] = useState(null);
  const winner = war.winner_clan_id;
  const winnerSide = winner ? winner === war.clan_a_id ? "a" : "b" : null;
  const personal = war.contributions?.find((row) => row.uid === playerUid);
  const historicalSide = personal ? (personal.clan_id === war.clan_a_id ? "a" : "b") : playerSide;
  const side = selection || historicalSide || winnerSide || "a";
  const clanId = war[`clan_${side}_id`];
  const contributions = war.contributions || [];
  const ratings = war.clan_ratings || {};
  const rows = contributions.filter((row) => row.clan_id === clanId)
    .sort((a, b) => b.stars - a.stars || b.scoring_bases - a.scoring_bases || b.attacks - a.attacks);
  const outcome = !winner ? "Draw" : historicalSide ? winnerSide === historicalSide ? "Victory" : "Defeat" : `${war[`clan_${winnerSide}_name`]} wins`;
  const tiebreak = winner && war.clan_a_stars === war.clan_b_stars;
  const replayable = battleActivity(war).filter((event) => event.at !== null);
  const canReplay = replayable.length > 0;
  const attacksByWarrior = new Map();
  for (const event of replayable) {
    if (event.type !== "attack" || event.clan !== clanId) continue;
    const uid = event.data.attacker_uid;
    if (!attacksByWarrior.has(uid)) attacksByWarrior.set(uid, []);
    attacksByWarrior.get(uid).push(event);
  }

  return (
    <div className="war-results">
      <section className="war-results__hero" aria-labelledby="war-results-title">
        <div className="war-results__headline">
          <Trophy size={34} aria-hidden="true" />
          <div><p className="battle-kicker">Final War Results</p><h2 id="war-results-title">{outcome}</h2>
            <p>{winner ? `${war[`clan_${winnerSide}_name`]} won by ${tiebreak ? "destruction tiebreak" : "stars"}.` : "Both clans finished level on stars and destruction."}</p></div>
        </div>
        <div className="war-results__score">
          {MEDALS.map((team) => <div data-side={team} key={team}>
            <span className="battle-kicker">{team === winnerSide ? "Winner" : team === historicalSide ? "Your clan" : "Clan score"}</span>
            <h3>{war[`clan_${team}_name`]}</h3>
            <p><strong>{war[`clan_${team}_stars`]} ★</strong> <span>{war[`clan_${team}_destruction`]}% destruction</span></p>
            <RatingChange rating={ratings[war[`clan_${team}_id`]]} />
          </div>)}
        </div>
        <WarHighlights war={war} linkToReplay={linkToReplay} />
        {war.war_id === "demo_war" ? <p className="battle-muted">Training wars do not change ratings.</p>
          : Object.keys(ratings).length === 0 && <p className="battle-muted">Rating changes are unavailable for this archived war.</p>}
        <div className="war-results__actions">
          {!broadcast && <Link className="btn-primary" href="/clans"><Flag size={17} aria-hidden="true" /> Back to Clan Lobby</Link>}
          {canReplay && <Link className="btn-secondary" href={linkToReplay(war.war_id)}><Film size={17} aria-hidden="true" /> Watch replay</Link>}
          <a className="btn-secondary" href="#final-battlefield">Review battlefield</a>
        </div>
      </section>
      {personal && war.war_id !== "demo_war" &&
        <PersonalPerformance key={personal.uid} personal={personal} war={war} />}
      <section className="battle-feed war-ledger" aria-labelledby="war-ledger-title">
        <header><h2 id="war-ledger-title">Clan Contributions</h2>
          {personal?.rating && <span className="battle-muted">Your rating <strong>{ratingText(personal.rating.delta)} ELO</strong></span>}
        </header>
        <p className="battle-muted">An attack can add stars immediately. A stronger hit takes final credit for that base. Stars per attempt divides final credit by every attempt, including misses.</p>
        <div className="battle-feed__filters" aria-label="Select clan contributions">
          {MEDALS.map((team) => <button key={team} type="button" aria-pressed={team === side} onClick={() => setSelection(team)}>
            {war[`clan_${team}_name`]}
          </button>)}
        </div>
        <WarAnalytics war={war} side={side} linkToReplay={linkToReplay} />
        <Opportunities war={war} clanId={clanId} />
        {rows.length ? <div className="war-ledger__scroll"><table>
          <thead><tr><th scope="col">Warrior</th><th scope="col">Attacks</th><th scope="col">Credited stars</th><th scope="col">Scoring bases</th><th scope="col">Stars / attempt</th><th scope="col">Rating change</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={row.uid} data-player={row.uid === playerUid}>
            <th scope="row">{row.name}{row.uid === playerUid && <small> · You</small>}</th>
            <td>{row.attacks ?? "—"}
              {attacksByWarrior.has(row.uid) && <ul className="war-ledger__replays">
                {attacksByWarrior.get(row.uid).map(({ id, data }, index) => (
                  <li key={id}><Link className="battle-text-link" href={linkToReplay(war.war_id, id)}
                    aria-label={`Replay ${row.name} attack ${index + 1} on base ${data.target_position}, ${data.stars_earned} stars`}>
                    Replay base {data.target_position} · {data.stars_earned} ★{Number.isFinite(data.war_stars_added) && ` (+${data.war_stars_added} then)`}
                  </Link></li>
                ))}
              </ul>}
            </td><td>{row.stars ?? "—"}</td><td>{row.scoring_bases ?? "—"}</td><td>{efficiency(row)}</td>
            <td><RatingChange rating={row.rating} /></td>
          </tr>)}</tbody>
        </table></div> : <p className="battle-muted">No contributions recorded for this clan.</p>}
      </section>
    </div>
  );
}
