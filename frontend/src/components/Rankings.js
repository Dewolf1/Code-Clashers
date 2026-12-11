"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Search, Trophy, UserRound } from "lucide-react";
import { api } from "@/lib/api";
import { useUser } from "@/context/UserContext";
import WarriorComparison from "./WarriorComparison";
import LeaderboardTable, { standingUrl } from "./LeaderboardTable";
import { RankBadge, RankCrest } from "./RankIdentity";
import "@/styles/competition.css";

export default function Rankings({ clans }) {
  const [response, setResponse] = useState(null);
  const { user: me, loading } = useUser();
  const [search, setSearch] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (loading) return;
    let active = true;
    const request = clans ? api.getClanLeaderboard : api.getUserLeaderboard;
    request().then((entries) => { if (active) setResponse({ entries, retry }); }).catch(() => {
      if (active) setResponse({ error: true, retry });
    });
    return () => { active = false; };
  }, [clans, retry, loading]);

  const current = response?.retry === retry ? response : null;
  const query = search.trim().toLowerCase();
  const entries = current?.entries || [];
  const filtered = query ? entries.filter((entry) => entry.name.toLowerCase().includes(query)) : entries;
  const currentId = clans ? me?.clan_id : me?.uid;
  const own = currentId && entries.find((entry) => (clans ? entry.clan_id : entry.uid) === currentId);

  return (
    <div className="arena-container competition-page">
      <header className="competition-hero">
        <div><span className="battle-kicker"><Trophy size={17} aria-hidden="true" /> Competitive Standings</span>
          <h1>Global Rankings</h1>
          <p>Clans and players ranked by ELO. Equal ratings share a rank.</p>
        </div>
        {me && <Link href={`/profile/${encodeURIComponent(me.uid)}`} className="btn-secondary"><UserRound size={16} aria-hidden="true" /> My profile</Link>}
      </header>
      <nav className="rank-switch" aria-label="Rankings category">
        <Link href="/leaderboard" aria-current={clans ? "page" : undefined}>Clans</Link>
        <Link href="/leaderboard?view=players" aria-current={!clans ? "page" : undefined}>Players</Link>
      </nav>
      {!current ? <p className="rank-panel battle-muted" role="status">Loading rankings…</p>
        : current.error ? <p className="battle-notice" role="alert">Rankings are unavailable. <button onClick={() => setRetry((value) => value + 1)}>Retry</button></p>
        : <>
          {!query && entries.length > 0 && <ol className="rank-podium" aria-label="Top standings">
            {entries.slice(0, 3).map((entry) => <li key={clans ? entry.clan_id : entry.uid} data-top={entry.rank === 1}>
              <Link href={standingUrl(entry, clans)}><div><span>#{entry.rank}</span><RankBadge elo={entry.elo_rating} /></div>
                <RankCrest name={entry.name} elo={entry.elo_rating} large />
                <h2>{entry.name}</h2><p><b>{entry.elo_rating}</b> ELO</p></Link>
            </li>)}
          </ol>}
          {!clans && entries.length >= 2 && <WarriorComparison entries={entries} />}
          <section className="rank-panel">
            <div className="rank-section-head">
              <div><h2>{clans ? "Clan Rankings" : "Player Rankings"}</h2>
                {own && <p className="battle-muted">{clans ? "Your clan" : "Your position"} · #{own.rank} · {own.elo_rating} ELO</p>}
              </div>
              {entries.length > 0 && <label className="rank-search"><Search size={16} aria-hidden="true" />
                <input type="search" aria-label="Search ranked entries" placeholder={`Search top ${entries.length}`} value={search} onChange={(event) => setSearch(event.target.value)} />
              </label>}
            </div>
            {filtered.length ? <LeaderboardTable entries={filtered} clans={clans} currentId={currentId} />
              : <p className="battle-muted">{query ? "No ranked entries match your search." : "No rankings have been recorded yet."}</p>}
          </section>
        </>}
    </div>
  );
}
