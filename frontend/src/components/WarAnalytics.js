import { useMemo, useState } from "react";
import Link from "next/link";
import { WAR_SPELLS } from "@/lib/battle";
import { warAnalytics } from "@/lib/war-analytics";
import "@/styles/war-analytics.css";

function ScoreChart({ war, points, linkToReplay }) {
  if (!points.length) return <p>No dated attacks to chart.</p>;
  const max = Math.max(1, ...Object.values(points.at(-1).score));
  const x = index => 10 + 580 * index / points.length;
  const y = stars => 100 - 90 * stars / max;
  return <figure className="war-score-chart">
    <figcaption>Clan stars after each dated attack · {points.length} attacks</figcaption>
    <svg viewBox="0 0 600 110" role="group" aria-label="Score progression in attack order">
      {["a","b"].map(side => <path key={side} data-team={side}
        d={"M10 100" + points.map((hit,i) => ` H${x(i+1)} V${y(hit.score[side])}`).join("")} />)}
      {points.map((hit,i) => <a key={hit.id} href={linkToReplay(war.war_id,hit.id)}
        aria-label={`Replay attack ${i+1}, score ${hit.score.a} to ${hit.score.b}`}>
        <circle data-team={hit.side} cx={x(i+1)} cy={y(hit.score[hit.side])} r="4" /></a>)}
    </svg>
    <div>{["a","b"].map(side => <span data-team={side} key={side}>{war[`clan_${side}_name`]} · {points.at(-1).score[side]} ★</span>)}</div>
  </figure>;
}

function AnalyticsContent({ war, side, linkToReplay }) {
  const data = useMemo(() => warAnalytics(war), [war]);
  const clan = war[`clan_${side}_id`];
  const own = data.hits.filter(hit => hit.side === side);
  const incoming = data.hits.filter(hit => hit.side !== side);
  const privateSpells = war.defense_review?.spells;
  const officialDamage = war[`clan_${side}_destruction`];
  const incomplete = data.totals[side] !== war[`clan_${side}_stars`] ||
    (Number.isFinite(officialDamage) && Math.abs(data.destruction[side] - officialDamage) > 0.01);
  const unused = war.unused_attacks?.[clan];
  const slots = [...new Set([...war.problems.filter(base => base.assigned_to_clan === clan).map(base => base.slot_position),
    ...incoming.map(hit => hit.data.target_position)])].sort((a,b) => a-b);
  return <>
    <ScoreChart war={war} points={data.ordered} linkToReplay={linkToReplay} />
    {data.undated > 0 && <p>{data.undated} undated attempts are excluded from the chart and repeat-hit analysis on affected bases.</p>}
    {data.duplicates > 0 && <p>{data.duplicates} duplicate submission records excluded.</p>}
    <p>Recorded final credit {data.totals[side]} ★ · Official score {war[`clan_${side}_stars`]} ★
      {incomplete && " · Incomplete attack ledger"}</p>
    {Number.isFinite(officialDamage) && <p>Best-hit destruction averaged across {war.war_size} bases · {data.destruction[side] ?? "—"}% recorded · {officialDamage}% official</p>}
    <div className="war-analytics__metrics">
      <div><b>{own.length ? (data.totals[side]/own.length).toFixed(2) : "—"}</b>Final credited stars per recorded attempt</div>
      <div><b>{own.filter(hit => hit.repeatHold).length}</b>Repeat hits with no star or destruction gain in known order</div>
      <div><b>{unused ?? "Unavailable"}</b>Unused attempts at close</div>
    </div>
    <h3>Defensive pressure</h3>
    <p>Incoming attempts per defending base, out of {incoming.length} recorded enemy attacks.</p>
    <div className="war-heatmap">{slots.map(slot => {
      const hits = incoming.filter(hit => hit.data.target_position === slot);
      return <div key={slot} style={{"--heat":incoming.length ? hits.length/incoming.length : 0}}>
        <strong>Base {slot}</strong><b>{hits.length} {hits.length === 1 ? "hit" : "hits"}</b>
        <small>{hits.reduce((sum,hit) => sum+hit.credit,0)} ★ conceded</small></div>;
    })}</div>
    {!slots.length && <p>Base records unavailable.</p>}
    {privateSpells?.clan_id === clan && <section><h3>Clan spell ledger</h3>
      <p>{privateSpells.mana_spent == null ? "Mana unavailable for this ruleset." :
        `${privateSpells.mana_spent} / ${privateSpells.capacity} clan mana spent, including recon.`}</p>
      <p>Observed raw stars per attempt while each modifier was active at judging. Wall counts incoming attacks. Overlapping modifiers share observations.</p>
      {Object.entries(privateSpells.outcomes).map(([kind,row]) => <p key={kind}>{WAR_SPELLS[kind]?.name || kind} · {row.stars} ★ / {row.attempts} attempts</p>)}
      {!Object.keys(privateSpells.outcomes).length && <p>No recorded attempts with an active clan modifier.</p>}
      {privateSpells.missing > 0 && <p>Modifier snapshots unavailable for {privateSpells.missing} war attempts.</p>}
    </section>}
    <h3>Attack ledger</h3>
    <p>Added stars measure the score change at the time. Final credit belongs to the best hit on each base.</p>
    {own.length ? <div className="war-ledger__scroll"><table><thead><tr><th>Attack</th><th>Base</th><th>Added ★</th><th>Final credit ★</th></tr></thead>
      <tbody>{own.map((hit,i) => <tr key={hit.id}><th scope="row">{hit.at !== null ?
        <Link href={linkToReplay(war.war_id,hit.id)}>{hit.title} · Attack {i+1}</Link> : `${hit.title} · Undated`}</th>
        <td>{hit.data.target_position}</td><td>{hit.gain ?? hit.data.war_stars_added ?? "—"}</td><td>{hit.credit}</td></tr>)}</tbody></table></div>
      : <p>No recorded attacks for this clan.</p>}
  </>;
}

export default function WarAnalytics(props) {
  const [open, setOpen] = useState(false);
  return <details className="war-analytics" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>War analytics · {props.war[`clan_${props.side}_name`]}</summary>
    {open && <AnalyticsContent {...props} />}
  </details>;
}
