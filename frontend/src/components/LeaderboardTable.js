"use client";

import { useCountUp } from "@/hooks/useCountUp";
import Link from "next/link";
import { RankBadge, RankCrest, RatingDelta } from "./RankIdentity";

function Rating({ value }) {
  const rating = useCountUp(value, 500);
  return <strong>{rating}</strong>;
}

export function standingUrl(entry, clans) {
  return clans ? `/clans/${encodeURIComponent(entry.clan_id)}` : `/profile/${encodeURIComponent(entry.uid)}`;
}

export default function LeaderboardTable({ entries, clans, currentId }) {
  return <div className="rank-table-wrap" tabIndex={0} role="region" aria-label="Standings table">
    <table className="rank-table">
      <thead><tr><th scope="col">Rank</th><th scope="col">{clans ? "Clan" : "Player"}</th>
        <th scope="col">Rating</th><th scope="col">Last change</th><th scope="col">War wins</th></tr></thead>
      <tbody>{[...entries].sort((a,b) => a.rank - b.rank).map((entry) => {
        const id = clans ? entry.clan_id : entry.uid;
        return <tr key={id} data-own={id === currentId}>
          <td className="rank-table__place">#{entry.rank}</td>
          <th scope="row"><Link href={standingUrl(entry, clans)} className="rank-table__identity">
            <RankCrest name={entry.name} elo={entry.elo_rating} />
            <span><strong>{entry.name}</strong><RankBadge elo={entry.elo_rating} /></span>
          </Link></th>
          <td><Rating value={entry.elo_rating} /><small> ELO</small></td>
          <td><RatingDelta value={entry.elo_delta} /></td>
          <td>{entry.wars_won}<small> / {entry.wars_played}</small></td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}
