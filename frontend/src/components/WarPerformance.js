import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { bestAttack, warComeback } from "@/lib/battle";

export function efficiency(row) {
  return row?.attacks > 0 && Number.isFinite(row.stars) ? (row.stars / row.attacks).toFixed(2) : "—";
}

export function WarHighlights({ war, linkToReplay }) {
  const comeback = warComeback(war);
  const top = Math.max(0, ...(war.contributions || []).map((row) => row.stars ?? 0));
  const leaders = top ? war.contributions.filter((row) => row.stars === top) : [];
  if (!leaders.length && !comeback) return null;
  return <div className="war-highlights">
    {leaders.length > 0 && <div>
      <span className="battle-kicker">{leaders.length > 1 ? "Joint leaders" : "Top contributor"}</span>
      <strong>{leaders.map((row) => row.name).join(" · ")}</strong>
      <span>{top} credited ★{leaders.length > 1 ? " each" : ""}</span>
    </div>}
    {comeback && <div>
      <span className="battle-kicker">Comeback</span>
      <strong>{comeback.name} overcame a {comeback.deficit}-star deficit</strong>
      <Link href={linkToReplay(war.war_id, comeback.id)}>Replay the decisive attack →</Link>
    </div>}
  </div>;
}

export function Opportunities({ war, clanId }) {
  const unused = war.unused_attacks?.[clanId];
  const enemy = war.problems.filter((base) => base.assigned_to_clan !== clanId);
  const available = enemy.map((base) => ({
    slot: base.slot_position, stars: 3 - (bestAttack(base, war)?.stars_earned ?? 0),
  }));
  const total = clanId === war.clan_a_id ? war.clan_a_stars : war.clan_b_stars;
  const complete = enemy.length === war.war_size && available.reduce((sum, base) => sum + 3 - base.stars, 0) === total;
  const open = complete ? available.filter((base) => base.stars > 0) : [];
  if (!Number.isFinite(unused) && !open.length) return null;
  return <details className="war-opportunities">
    <summary>Opportunities at close{Number.isFinite(unused) && ` · ${unused} unused ${unused === 1 ? "attack" : "attacks"}`}</summary>
    {open.length > 0 && <p>Stars still available on enemy bases at the final whistle</p>}
    <div>{open.map(({ slot, stars }) => <span key={slot}>Base {slot} · {stars} ★</span>)}</div>
  </details>;
}

export function PersonalPerformance({ war, personal }) {
  const [history, setHistory] = useState(null);
  const uid = personal.uid;
  const id = war.war_id;
  useEffect(() => {
    let active = true;
    api.getWarPerformance().then((rows) => {
      if (!active) return;
      const current = rows.find((row) => row.war_id === id);
      const end = Date.parse(current?.ended_at);
      const earlier = rows.filter((row) => Date.parse(row.ended_at) < end)
        .sort((a, b) => Date.parse(b.ended_at) - Date.parse(a.ended_at));
      setHistory({ previous: earlier[0], earlier: earlier.slice(0, 5), unavailable: !Number.isFinite(end) });
    }).catch(() => { if (active) setHistory({ unavailable: true }); });
    return () => { active = false; };
  }, [id, uid]);

  const previous = history?.previous;
  const retries = new Map();
  for (const hit of war.attacks) {
    if (hit.attacker_uid !== uid || hit.stars_earned >= 2 || !hit.problem_id) continue;
    const base = war.problems.find((base) => base.problem_id === hit.problem_id);
    retries.set(hit.problem_id, base?.title || hit.problem_id);
  }
  const stats = [
    ["Attempts", personal.attacks, previous?.attacks],
    ["Scoring bases", personal.scoring_bases, previous?.scoring_bases],
    ["Credited stars", personal.stars, previous?.stars],
    ["Stars per attempt", efficiency(personal), efficiency(previous)],
  ];
  return <section className="battle-feed war-performance" aria-label="Your performance">
    <header><h2>Your performance</h2>
      {previous && <Link href={`/wars/${encodeURIComponent(previous.war_id)}`}>Previous war →</Link>}
    </header>
    <dl>{stats.map(([label, value, before]) => <div key={label}>
      <dt>{label}</dt><dd>{value ?? "—"}{previous && <small>Previous {before ?? "—"}</small>}</dd>
    </div>)}</dl>
    {history?.earlier?.length > 0 && <details><summary>Your warrior trend · last {history.earlier.length} earlier wars</summary>
      <p>Final credited stars divided by all recorded attempts in each war.</p>
      <ol>{history.earlier.map(row => <li key={row.war_id}><Link href={`/wars/${encodeURIComponent(row.war_id)}`}>
        {new Date(row.ended_at).toLocaleDateString()} · {row.stars ?? "—"} ★ / {row.attacks ?? "—"} attempts · {efficiency(row)} per attempt
      </Link></li>)}</ol></details>}
    {!previous && <p className="battle-muted">{!history ? "Loading previous war…" : history.unavailable
      ? "Previous performance unavailable." : "No earlier completed war recorded."}</p>}
    {retries.size > 0 && <div className="war-retries">
      <strong>Practice incomplete solves</strong>
      {[...retries].map(([problem, title]) => <Link className="btn-secondary" key={problem}
        href={`/problems/${encodeURIComponent(problem)}?retry=war`}>Practice {title} →</Link>)}
    </div>}
  </section>;
}
