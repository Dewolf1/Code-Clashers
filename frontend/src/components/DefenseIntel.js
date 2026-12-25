import { activeAttackers, battleActivity, defenseAttempts } from "@/lib/battle";

export function DefensePressure({ war, base, now }) {
  const hits = battleActivity({ ...war, attacks: defenseAttempts(war, base), spells: [] }).filter(e => e.type === "attack" && e.base === base);
  const improved = hits.filter(e => e.starsAdded > 0 || e.destructionChange > 0).length;
  const zero = hits.filter(e => e.data.stars_earned === 0 && !e.starsAdded && !(e.destructionChange > 0)).length;
  return <section className="prep-tool"><h3>Defensive pressure</h3>
    <p>{activeAttackers(war, base, now).length} active · {hits.length} completed</p>
    <p>Zero-star holds · {zero} | Other holds · {hits.length - zero - improved} | Improvements · {improved}</p>
  </section>;
}

export function DefenseReview({ review, roster, war }) {
  const names = [...(roster ?? []), ...(war.contributions ?? [])];
  return <section className="prep-orders prep-plan"><h2>Clan defense review</h2>
    {review.missing > 0 && <p>Trap data unavailable for {review.missing} archived attempts. Counts cover recorded attempts only.</p>}
    <h3>Defense MVP</h3>
    <p className="battle-muted">Most distinct enemy attempts with a failed test on an authored trap. Tied authors share the award.</p>
    <p>{review.winners.length ? review.winners.map(uid => names.find(row => row.uid === uid)?.name || uid).join(" & ") +
      ` · Traps failed on ${review.stops} distinct enemy attempts per defender` : "No qualifying defender in the recorded attempts."}</p>
    <ul className="prep-plan__targets">{review.traps.map((row, i) => <li key={i}>
      <strong>Base {row.slot} · {row.name}</strong>
      <span>{review.missing && !(row.passed + row.failed + row.bypassed + row.unexecuted) ? "Trap data unavailable" : `${row.passed + row.failed} runs · ${row.failed} failed · ${row.bypassed} bypassed · ${row.unexecuted} unexecuted`}</span>
    </li>)}</ul>
  </section>;
}
