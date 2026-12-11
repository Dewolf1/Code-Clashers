"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { ProfileHistory, RecentWars } from "./CompetitiveProfile";
import { RankBadge, RankCrest } from "./RankIdentity";
import { standingUrl } from "./LeaderboardTable";

function WarriorCard({ entry }) {
  const [response, setResponse] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const { uid, name, rank, elo_rating: elo } = entry;

  useEffect(() => {
    let active = true;
    api.getCompetitivePlayer(uid)
      .then((profile) => { if (active) setResponse({ attempt, profile }); })
      .catch(() => { if (active) setResponse({ attempt, error: true }); });
    return () => { active = false; };
  }, [uid, attempt]);

  const current = response?.attempt === attempt ? response : null;

  return <article className="rank-compare__warrior" aria-label={name}>
    <header>
      <RankCrest name={name} elo={elo} />
      <div>
        <h3><Link href={standingUrl(entry, false)}>{name}</Link></h3>
        <p>Rank #{rank} · <strong>{elo} ELO</strong></p>
      </div>
      <RankBadge elo={elo} />
    </header>
    {!current ? <p role="status" className="battle-muted">Loading profile for {name}…</p>
      : current.error ? <p role="alert" className="battle-notice">
        Profile details for {name} are unavailable.{" "}
        <button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
      </p> : <>
        <ProfileHistory heading="h4" history={current.profile.history} rating={elo} />
        <RecentWars heading="h4" wars={current.profile.recent_wars} />
      </>}
  </article>;
}

export default function WarriorComparison({ entries }) {
  const [firstId, setFirstId] = useState("");
  const [secondId, setSecondId] = useState("");
  const first = entries.find(({ uid }) => uid === firstId);
  const second = entries.find(({ uid }) => uid === secondId);
  const gap = first && second ? first.elo_rating - second.elo_rating : null;

  return <details className="rank-panel rank-compare">
    <summary>Compare warriors</summary>
    <div className="rank-compare__controls">
      <label>First warrior
        <select value={first?.uid ?? ""} onChange={(event) => setFirstId(event.target.value)}>
          <option value="">Select a warrior</option>
          {entries.map(({ uid, name, rank }) =>
            <option key={uid} value={uid} disabled={uid === second?.uid}>#{rank} {name}</option>)}
        </select>
      </label>
      <label>Second warrior
        <select value={second?.uid ?? ""} onChange={(event) => setSecondId(event.target.value)}>
          <option value="">Select a warrior</option>
          {entries.map(({ uid, name, rank }) =>
            <option key={uid} value={uid} disabled={uid === first?.uid}>#{rank} {name}</option>)}
        </select>
      </label>
      <button className="btn-secondary" type="button" disabled={!first && !second} onClick={() => {
        setFirstId("");
        setSecondId("");
      }}>Clear comparison</button>
    </div>
    <p className="rank-compare__gap" role="status">
      {gap === null ? "Select two warriors to compare ratings."
        : gap === 0 ? "Tied at the same rating · 0 ELO difference"
        : `${gap > 0 ? first.name : second.name} leads by ${Math.abs(gap)} ELO`}
    </p>
    <div className="rank-compare__grid">
      <div>{first && <WarriorCard key={first.uid} entry={first} />}</div>
      <div>{second && <WarriorCard key={second.uid} entry={second} />}</div>
    </div>
  </details>;
}
