"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Flag, Trophy } from "lucide-react";
import { api } from "@/lib/api";
import { battleMapUrl } from "@/lib/battle";
import { competitiveDate, rankProgress } from "@/lib/rank";
import { Regalia, Insignia } from "./Regalia";
import { useUser } from "@/context/UserContext";
import ClanHall from "./ClanHall";
import EloChart from "./EloChart";
import { RankBadge, RankCrest, RatingDelta } from "./RankIdentity";
import "@/styles/competition.css";

const OUTCOMES = { win: "Victory", loss: "Defeat", draw: "Draw", unknown: "Complete" };

function NextRank({ profile }) {
  const rank = rankProgress(profile.elo_rating, profile.elo_floor);
  return <section className="rank-panel rank-progress" aria-labelledby="progress-title" style={{ "--rank-tone": rank.color }}>
    <div className="rank-section-head"><h2 id="progress-title">Rank Progress</h2><RankBadge elo={profile.elo_rating} /></div>
    {rank.next ? <>
      <p><strong>{rank.next.min - profile.elo_rating} ELO</strong> to {rank.next.label}</p>
      <progress value={rank.percent} max={100} aria-label={`Progress from ${rank.label} to ${rank.next.label}`} />
      <div className="rank-progress__labels"><span>{profile.elo_rating} ELO</span><span>{rank.next.min} ELO</span></div>
    </> : <p><Trophy size={20} aria-hidden="true" /> Highest rank reached</p>}
  </section>;
}

export function ProfileHistory({ history, rating, heading: Heading = "h2" }) {
  const titleId = useId();
  const recorded = history?.filter((row) => Number.isFinite(row.elo) && competitiveDate(row.timestamp)) ?? [];
  const first = recorded[0];
  const timeline = first ? [{ timestamp: null, elo: first.elo - (first.delta ?? 0), delta: null }, ...recorded] : [];
  return <section className="rank-panel rank-history" aria-labelledby={titleId}>
    <div className="rank-section-head"><Heading id={titleId}>ELO History</Heading><span className="battle-muted">{rating} ELO</span></div>
    {timeline.length ? <>
      <EloChart history={timeline} />
      <details className="rank-rating-log"><summary>Rating log</summary>
        <ul>{recorded.slice().reverse().map((row, index) => <li key={`${row.war_id}-${index}`}>
          <span>{competitiveDate(row.timestamp)}</span>
          <span>{row.elo} ELO</span><RatingDelta value={row.delta} />
        </li>)}</ul>
      </details>
    </> : <p className="battle-muted">No recorded rating history.</p>}
  </section>;
}

export function RecentWars({ wars, heading: Heading = "h2" }) {
  const titleId = useId();
  return <section className="rank-panel rank-recent-wars" aria-labelledby={titleId}>
    <div className="rank-section-head"><Heading id={titleId}><Flag size={19} aria-hidden="true" /> Recent War Results</Heading></div>
    {wars?.length ? <ul className="rank-war-list">{wars.map((war) => {
      const details = <>
        <span className="rank-outcome" data-outcome={war.outcome}>{OUTCOMES[war.outcome]}</span>
        <div className="rank-war-list__teams">
          <strong>{war.clan_a_name} <small>vs</small> {war.clan_b_name}</strong>
          {war.ended_at && <time dateTime={war.ended_at}>{competitiveDate(war.ended_at)}</time>}
        </div>
        <strong className="rank-war-list__score">{war.clan_a_stars} – {war.clan_b_stars}</strong>
        <span className="rank-war-list__delta"><RatingDelta value={war.elo_delta} /> <small>ELO</small></span>
      </>;
      return <li key={war.war_id}>
        {war.can_view
          ? <Link href={battleMapUrl(war.war_id)} className="rank-war-row">{details}<ArrowRight size={17} aria-hidden="true" /></Link>
          : <div className="rank-war-row">{details}</div>}
      </li>;
    })}</ul> : <p className="battle-muted">{wars ? "No completed ranked wars to show." : "Recent war results are unavailable."}</p>}
  </section>;
}

export default function CompetitiveProfile({ identity, clan = false }) {
  const { user } = useUser();
  const [state, setState] = useState(null);
  const [retry, setRetry] = useState(0);
  const back = clan ? "/leaderboard" : "/leaderboard?view=players";

  useEffect(() => {
    let active = true;
    const getProfile = clan ? api.getCompetitiveClan : api.getCompetitivePlayer;
    getProfile(identity).then((profile) => {
      if (active) setState({ retry, profile });
    }).catch((error) => {
      if (active) setState({ retry, missing: error.status === 404, error: true });
    });
    return () => { active = false; };
  }, [identity, clan, retry]);

  const current = state?.retry === retry ? state : null;
  const profile = current?.profile;
  return <div className="arena-container competition-page">
    <Link className="battle-text-link" href={back}><ArrowLeft size={16} aria-hidden="true" /> {clan ? "Clan rankings" : "Player rankings"}</Link>
    {!current ? <p className="rank-panel battle-muted" role="status">Loading competitive profile…</p>
      : !profile ? <p className="battle-notice" role="alert">{current.missing ? "This profile was not found." : "The profile could not be loaded."}
        {!current.missing && <> <button onClick={() => setRetry((value) => value + 1)}>Retry</button></>}</p>
      : <>
        <header className="competition-hero rank-profile-hero">
          <div className="rank-profile-hero__identity">
            {profile.cosmetics ? <Regalia outfit={profile.cosmetics} /> : <RankCrest name={profile.name} elo={profile.elo_rating} large />}
            <div>
              <span className="battle-kicker">{clan ? "Clan Profile" : "Player Profile"}</span>
              <h1>{profile.name}</h1>
              {profile.cosmetics && <div className="reg-title"><Insignia badge={profile.cosmetics.badge} />{profile.cosmetics.title.name}</div>}
              {!clan && user && user.uid !== identity && <Link className="battle-text-link" href={`/social?player=${encodeURIComponent(identity)}`}>Open in Social Hub →</Link>}
              {!clan && user?.uid === identity && <Link href="/shop?view=inventory" className="battle-text-link">Edit loadout</Link>}
              {clan ? <p>{profile.clan_tag}</p> : profile.clan_id ? <Link className="battle-text-link" href={`/clans/${encodeURIComponent(profile.clan_id)}`}>{profile.clan_name} {profile.clan_tag}</Link>
                : <p>Unaffiliated player</p>}
            </div>
          </div>
          <div className="rank-profile-hero__rating"><RankBadge elo={profile.elo_rating} /><strong>{profile.elo_rating} <small>ELO</small></strong></div>
        </header>
        <dl className="rank-profile-stats">
          <div><dt>Wars played</dt><dd>{profile.wars_played}</dd></div>
          <div><dt>War wins</dt><dd>{profile.wars_won}</dd></div>
          <div><dt>{clan ? "Clan members" : "Stars earned"}</dt><dd>{clan ? profile.member_count : profile.total_stars}</dd></div>
        </dl>
        {clan && <ClanHall key={identity} clanId={identity} user={user} />}
        <div className="rank-profile-layout">
          <ProfileHistory history={profile.history} rating={profile.elo_rating} />
          <NextRank profile={profile} />
          <RecentWars wars={profile.recent_wars} />
        </div>
      </>}
  </div>;
}
