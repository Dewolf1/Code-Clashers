"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Film, Flag, Search, Shield, Swords } from "lucide-react";
import { useUser } from "@/context/UserContext";
import { api } from "@/lib/api";
import { battleMapUrl, replayUrl } from "@/lib/battle";
import { competitiveDate } from "@/lib/rank";
import "@/styles/war-archive.css";

const DAY_MS = 86400000;

function outcomeFor(war, clan) {
  if (!war.winner_clan_id && !war.winner_name) return "draw";
  if (!clan) return "decided";
  return war.winner_clan_id === clan ? "win" : "loss";
}

function ArchiveClan({ war, side }) {
  return <div className="archive-clan" data-side={side}>
    <Shield size={23} aria-hidden="true" />
    <div><strong>{war[`clan_${side}_name`]}</strong><small>{war[`clan_${side}_destruction`]}% destruction</small></div>
    <b>{war[`clan_${side}_stars`]}<small> ★</small></b>
  </div>;
}

export default function WarArchive() {
  const params = useSearchParams();
  const { user, loading } = useUser();
  const [response, setResponse] = useState(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    api.getWarHistory().then((wars) => {
      if (active) setResponse({ wars, fetchedAt: Date.now(), retry });
    }).catch(() => {
      if (active) setResponse({ error: true, retry });
    });
    return () => { active = false; };
  }, [retry]);

  const query = params.get("q") || "";
  const scope = params.get("scope") === "mine" ? "mine" : "";
  const size = ["5", "10", "15"].includes(params.get("size")) ? params.get("size") : "";
  const days = ["7", "30"].includes(params.get("days")) ? params.get("days") : "";
  const outcomes = scope ? ["win", "loss", "draw"] : ["decided", "draw"];
  const outcome = outcomes.includes(params.get("outcome")) ? params.get("outcome") : "";
  const clan = scope ? user?.clan_id : null;
  const current = response?.retry === retry ? response : null;
  const archived = (current?.wars || []).filter((war) => war.status === "ended" && war.war_id !== "demo_war");
  const filtered = archived.filter((war) =>
    (!scope || (clan && [war.clan_a_id, war.clan_b_id].includes(clan))) &&
    (!size || String(war.war_size) === size) &&
    (!days || Date.parse(war.ended_at || war.created_at) >= current.fetchedAt - Number(days) * DAY_MS) &&
    (!outcome || outcomeFor(war, clan) === outcome) &&
    `${war.clan_a_name} ${war.clan_b_name}`.toLowerCase().includes(query.trim().toLowerCase()),
  );

  function setFilter(key, value) {
    const next = new URLSearchParams(window.location.search);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === "scope") next.delete("outcome");
    window.history.replaceState(null, "", `/wars/history${next.size ? `?${next}` : ""}`);
  }

  return <div className="arena-container archive-page">
    <header className="archive-hero">
      <div><span className="battle-kicker"><Flag size={16} aria-hidden="true" /> Clan Wars</span>
        <h1>War History</h1><p>Browse completed matches, review results, and replay recorded battle actions.</p></div>
      <Link href="/clans" className="btn-secondary">Clan Lobby <ArrowRight size={16} aria-hidden="true" /></Link>
    </header>
    <section className="archive-filters" aria-label="Filter archived wars">
      <label className="archive-search"><Search size={16} aria-hidden="true" />
        <input type="search" placeholder="Search clan names" aria-label="Search clan names" value={query}
          onChange={(event) => setFilter("q", event.target.value)} />
      </label>
      <label>Clans<select aria-label="Clans" value={scope} onChange={(event) => setFilter("scope", event.target.value)}>
        <option value="">All clans</option><option value="mine">Your clan</option>
      </select></label>
      <label>Bracket<select aria-label="Bracket" value={size} onChange={(event) => setFilter("size", event.target.value)}>
        <option value="">All brackets</option>{[5, 10, 15].map((n) => <option key={n} value={n}>{n}v{n}</option>)}
      </select></label>
      <label>Outcome<select aria-label="Outcome" value={outcome} onChange={(event) => setFilter("outcome", event.target.value)}>
        <option value="">All outcomes</option>
        {scope ? <><option value="win">Victory</option><option value="loss">Defeat</option></> : <option value="decided">Decisive result</option>}
        <option value="draw">Draw</option>
      </select></label>
      <label>Period<select aria-label="Period" value={days} onChange={(event) => setFilter("days", event.target.value)}>
        <option value="">All time</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option>
      </select></label>
      {(query || scope || size || outcome || days) && <button type="button" className="battle-text-link"
        onClick={() => window.history.replaceState(null, "", "/wars/history")}>Clear filters</button>}
    </section>
    {!current || (scope && loading) ? <p className="battle-muted archive-empty" role="status">Loading war archive…</p>
      : current.error ? <p className="battle-notice" role="alert">War history is unavailable. <button onClick={() => setRetry((value) => value + 1)}>Retry</button></p>
      : <>
        <p className="battle-muted" role="status">{filtered.length} {filtered.length === 1 ? "completed war" : "completed wars"}</p>
        {filtered.length ? <ul className="archive-list">{filtered.map((war) => {
          const result = outcomeFor(war, clan);
          return <li key={war.war_id} className="archive-card">
            <header><span data-result={result} className="archive-outcome">{result === "win" ? "Victory" : result === "loss" ? "Defeat" : result === "draw" ? "Draw" : war.winner_name ? `${war.winner_name} wins` : "Completed"}</span>
              <span>{war.war_size ? `${war.war_size}v${war.war_size} · ` : ""}{competitiveDate(war.ended_at || war.created_at) || "Date unavailable"}</span></header>
            <div className="archive-score"><ArchiveClan war={war} side="a" /><ArchiveClan war={war} side="b" /></div>
            <footer><div><Swords size={15} aria-hidden="true" /> {war.attack_count} attacks · {war.spell_count ?? 0} public spells</div>
              <nav aria-label={`${war.clan_a_name} versus ${war.clan_b_name} match actions`}>
                {war.can_view && <Link className="btn-secondary" href={battleMapUrl(war.war_id)}>Match recap <ArrowRight size={15} aria-hidden="true" /></Link>}
                {war.can_replay && <Link className="btn-primary" href={replayUrl(war.war_id)}><Film size={16} aria-hidden="true" /> Replay</Link>}
                {!war.can_view && <span className="battle-muted">Score record only</span>}
              </nav>
            </footer>
          </li>;
        })}</ul> : <p className="battle-muted archive-empty">{scope && !clan
          ? "Join a clan to filter for its wars."
          : archived.length ? "No completed wars match these filters." : "No completed ranked wars yet."}</p>}
      </>}
  </div>;
}
