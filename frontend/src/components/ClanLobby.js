"use client";

import { toast } from "@/context/ToastContext";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Crown, Flag, KeyRound, Radio, Search, Shield, Swords, Users } from "lucide-react";
import { api } from "@/lib/api";
import { battleMapUrl } from "@/lib/battle";
import "@/styles/lobby.css";

const BRACKETS = [5, 10, 15];
const PHASE = { preparation: "Preparation Day", battle: "Battle Day" };

function Crest({ name, className = "" }) {
  return <span aria-hidden="true" className={`lobby-crest ${className}`}><Shield /><b>{name.trim().slice(0, 2).toUpperCase()}</b></span>;
}

function QueueClock({ startedAt }) {
  const [seconds, setSeconds] = useState(null);
  useEffect(() => {
    const started = Date.parse(startedAt);
    if (!Number.isFinite(started)) return;
    const update = () => setSeconds(Math.floor(Math.max(0, Date.now() - started) / 1000));
    const timer = setInterval(update, 500);
    return () => clearInterval(timer);
  }, [startedAt]);

  if (seconds === null) return null;
  return <span className="lobby-clock">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>;
}

function ClanDirectory({ clans, onJoin, working }) {
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const filtered = clans.filter((clan) => `${clan.name} ${clan.tag}`.toLowerCase().includes(search));
  return (
    <section className="lobby-panel" aria-labelledby="directory-title">
      <div className="lobby-panel__top">
        <h2 id="directory-title">Find a Clan</h2>
        <label className="lobby-search"><Search size={16} aria-hidden="true" />
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name or tag" aria-label="Search clans" />
        </label>
      </div>
      {filtered.length ? <ul className="lobby-directory">
        {filtered.map((clan) => {
          const full = clan.member_count >= clan.max_members;
          return <li key={clan.clan_id}>
            <Crest name={clan.name} />
            <div className="lobby-directory__name"><strong>{clan.name}</strong><small>{clan.tag} · {clan.clan_elo} ELO · {clan.member_count}/{clan.max_members} members</small>
              {clan.description && <p>{clan.description}</p>}
            </div>
            <button className="btn-secondary" type="button" onClick={() => onJoin(clan.clan_id)} disabled={working || full || Boolean(clan.current_war_id || clan.tournament_id)} aria-label={full || clan.current_war_id || clan.tournament_id ? undefined : `Join ${clan.name}`}>
              {full ? "Full" : clan.tournament_id ? "Tournament" : clan.current_war_id ? "Deployed" : "Join"}
            </button>
          </li>;
        })}
      </ul> : <p className="battle-muted">{search ? "No clans match that search." : "No clans in the directory yet. Found a clan or join with an invite code."}</p>}
    </section>
  );
}

function JoinActions({ invite, busy, onInvite, onCreate }) {
  return (
    <aside className="lobby-panel lobby-stack">
      <form className="lobby-form" onSubmit={(event) => {
        event.preventDefault();
        onInvite(new FormData(event.currentTarget).get("code").trim());
      }}>
        <h2><KeyRound size={20} aria-hidden="true" /> Join by Invite</h2>
        <label htmlFor="invite-code">Invite code</label>
        <div className="lobby-form__inline">
          <input id="invite-code" name="code" defaultValue={invite} required minLength={8} maxLength={8} autoComplete="off" />
          <button className="btn-secondary" disabled={busy}>Join</button>
        </div>
      </form>
      <form className="lobby-form" onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        onCreate({ name: data.get("name").trim(), description: data.get("description").trim() });
      }}>
        <h2><Flag size={20} aria-hidden="true" /> Found a Clan</h2>
        <label htmlFor="clan-name">Clan name</label>
        <input id="clan-name" name="name" required minLength={3} maxLength={30} />
        <label htmlFor="clan-description">Description <small>(optional)</small></label>
        <textarea id="clan-description" name="description" rows={2} maxLength={200} />
        <button className="btn-primary" disabled={busy}>Create clan</button>
      </form>
    </aside>
  );
}

function InviteLink({ invite }) {
  const [copyStatus, setCopyStatus] = useState("");

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(invite);
      setCopyStatus("Link copied");
    } catch {
      setCopyStatus("Select and copy the link above.");
    }
  }

  return <div className="lobby-invite">
    <input aria-label="Clan invite link" readOnly value={invite} onFocus={(event) => event.target.select()} />
    <button className="btn-secondary" type="button" onClick={copyInvite}>Copy</button>
    <span className="battle-muted" role="status">{copyStatus || "Invite valid for 24 hours."}</span>
  </div>;
}

function ClanRoster({ lobby, working, onInvite }) {
  const { clan, roster, player } = lobby;
  const [invite, setInvite] = useState("");
  return (
    <section className="lobby-panel" aria-labelledby="roster-title">
      <div className="lobby-panel__top">
        <div><h2 id="roster-title">Roster</h2><p className="battle-muted">{roster.length} / {clan.max_members} members</p></div>
        <button className="btn-secondary" type="button" disabled={working} onClick={() => onInvite(setInvite)}>Get invite link</button>
      </div>
      {invite && <InviteLink key={invite} invite={invite} />}
      <ul className="lobby-roster">
        {roster.map((member) => <li key={member.uid}>
          <span className="lobby-avatar" aria-hidden="true">{member.name.slice(0, 2).toUpperCase()}</span>
          <div><strong>{member.name}{member.uid === player.uid && <small> · You</small>}</strong>
            <span className="lobby-role">{member.role === "leader" && <Crown size={13} aria-hidden="true" />}{member.role}</span></div>
          <span className="lobby-elo">{member.elo} ELO</span>
        </li>)}
      </ul>
    </section>
  );
}

function Matchmaking({ lobby, pending, working, onSearch, onCancel }) {
  const [size, setSize] = useState(5);
  const { clan, roster, player, queue, war } = lobby;
  const canManage = ["leader", "elder"].includes(player.clan_role);
  const opponent = war && (war.clan_a_id === clan.clan_id ? war.clan_b_name : war.clan_a_name);
  return (
    <section className="lobby-panel lobby-match" aria-labelledby="matchmaking-title">
      <h2 id="matchmaking-title"><Swords size={22} aria-hidden="true" /> Matchmaking</h2>
      {clan.tournament_id && <Link className="battle-text-link" href={`/tournaments?cup=${clan.tournament_id}`}>Tournament bracket →</Link>}
      {war ? <div className="lobby-match__result lobby-match__result--found">
        <p className="battle-kicker" role="status">Opponent found · {war.war_size}v{war.war_size}</p>
        <div className="lobby-versus"><Crest name={clan.name} /><span>VS</span><Crest name={opponent} className="lobby-crest--enemy" /></div>
        <h3>{opponent}</h3>
        <p className="battle-muted">{PHASE[war.status] || war.status}{war.status === "preparation" && " · Scout bases and set your defenses"}</p>
        <Link className="btn-primary" href={battleMapUrl(war.war_id)}>Enter War Room <ArrowRight size={17} aria-hidden="true" /></Link>
      </div> : clan.tournament_id ? <p className="battle-muted">Registered for a tournament. Your roster is locked until withdrawal or the final.</p> : queue ? <div className="lobby-match__result">
        <span className="lobby-radar"><Radio size={32} aria-hidden="true" /></span>
        <h3>Searching for an Opponent</h3>
        <p className="battle-muted" role="status">{queue.war_size}v{queue.war_size} · Looking for a similarly rated clan</p>
        <QueueClock key={queue.started_at} startedAt={queue.started_at} />
        <p className="battle-muted">Your clan stays queued when you leave this screen.</p>
        {canManage && <button className="btn-secondary" type="button" disabled={working} onClick={onCancel}>{pending === "cancel" ? "Cancelling…" : "Cancel search"}</button>}
      </div> : <>
        <fieldset className="lobby-brackets" disabled={working || !canManage}>
          <legend>War bracket</legend>
          <div>
            {BRACKETS.map((bracket) => <label key={bracket}>
              <input type="radio" name="bracket" value={bracket} checked={size === bracket} onChange={() => setSize(bracket)} />
              <span>{bracket}v{bracket}</span>
            </label>)}
          </div>
        </fieldset>
        <p className="battle-muted">{canManage
          ? roster.length < size ? `Recruit ${size - roster.length} more to queue for ${size}v${size}.` : "Your roster is ready to queue."
          : "Your leader or an elder can start matchmaking."}</p>
        <button className="btn-primary" type="button" onClick={() => onSearch(size)} disabled={working || !canManage || roster.length < size}>
          <Search size={17} aria-hidden="true" /> {pending === "search" ? "Joining queue…" : "Find match"}
        </button>
      </>}
    </section>
  );
}

function RecentWars({ clanId, wins, losses, draws }) {
  const [wars, setWars] = useState([]);
  useEffect(() => {
    let active = true;
    api.getWarHistory().then(history => {
      if (active) setWars(history.filter(war => war.status === "ended" && war.can_view &&
        [war.clan_a_id, war.clan_b_id].includes(clanId)).slice(0, 3));
    }).catch(() => { if (active) setWars([]); });
    return () => { active = false; };
  }, [clanId, wins, losses, draws]);
  if (!wars.length) return null;
  return <section className="lobby-membership" aria-label="Recent clan wars">
    <h2 className="battle-kicker">Recent clan wars</h2>
    {wars.map(war => <Link key={war.war_id} href={battleMapUrl(war.war_id)}
      className="flex flex-wrap items-center justify-between gap-2 py-2 hover:underline">
      <span>{war.clan_a_name} vs {war.clan_b_name}</span>
      <strong className="text-amber-300">{war.clan_a_stars} ★ · {war.clan_b_stars} ★</strong>
    </Link>)}
  </section>;
}

export default function ClanLobby() {
  const params = useSearchParams();
  const invite = params.get("invite") || "";
  const [lobby, setLobby] = useState(null);
  const [clans, setClans] = useState([]);
  const [pending, setPending] = useState("");
  const [syncError, setSyncError] = useState("");
  const [revision, setRevision] = useState(0);
  const inFlight = useRef(false);

  useEffect(() => {
    let active = true;
    let timer;
    async function sync() {
      try {
        if (inFlight.current) return;
        const next = await api.getWarLobby();
        if (!active || inFlight.current) return;
        setLobby(next);
        if (!next.clan) {
          const directory = await api.listClans();
          if (!active || inFlight.current) return;
          setClans(directory);
        }
        setSyncError("");
      } catch (err) {
        if (active) setSyncError(err.message || "Unable to connect to the clan lobby.");
      } finally {
        if (active) timer = setTimeout(sync, 4000);
      }
    }
    sync();
    return () => { active = false; clearTimeout(timer); };
  }, [revision]);

  async function perform(action, request, after) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(action);
    try {
      const result = await request();
      after?.(result);
      if (action !== "invite-link") {
        const state = await api.getWarLobby();
        setLobby(state);
        if (!state.clan) setClans(await api.listClans());
      }
    } catch (err) {
      toast.error(err.message || "The request could not be completed.");
    } finally {
      setPending("");
      inFlight.current = false;
    }
  }

  const clan = lobby?.clan;
  const busy = Boolean(pending || syncError);
  return (
    <div className="arena-container lobby-page">
      <header className="lobby-hero">
        <div className="lobby-hero__heading">
          {clan && <Crest name={clan.name} className="lobby-crest--hero" />}
          <div><span className="battle-kicker">{clan ? "Clan Lobby" : "Clan Wars"}</span>
            <h1>{clan ? clan.name : "Clan Headquarters"}</h1>
            {clan ? <p>{clan.tag} · {clan.description || "Clan headquarters"}</p>
              : <p>Join a clan, rally your roster, and deploy into Clan War.</p>}</div>
        </div>
        <Link className="btn-secondary" href="/wars/demo_war">Training War <ArrowRight size={16} aria-hidden="true" /></Link>
      </header>
      {syncError && <p className="battle-notice" role="alert">{syncError} {syncError && <button onClick={() => setRevision((value) => value + 1)}>Retry</button>}</p>}
      {!lobby ? !syncError && <p className="battle-muted" role="status">Loading clan lobby…</p> : clan ? <>
        <div className="lobby-stats">
          <div><small>Clan rating</small><strong>{clan.clan_elo} ELO</strong></div>
          <div><small>War record</small><strong>{clan.wars_won}W · {clan.wars_lost}L · {clan.wars_drawn}D</strong></div>
          <div><small>Your role</small><strong>{lobby.player.clan_role}</strong></div>
          <Link className="battle-text-link" href={`/clans/${encodeURIComponent(clan.clan_id)}#hall-of-fame`}>Hall of Fame →</Link>
          <Link className="battle-text-link" href="/wars/history"><Flag size={16} aria-hidden="true" /> War history</Link>
        </div>
        <div className="lobby-layout">
          <ClanRoster key={clan.clan_id} lobby={lobby} working={busy} onInvite={(setLink) =>
            perform("invite-link", () => api.generateInviteLink(clan.clan_id), (result) =>
              setLink(new URL(result.invite_url, window.location.origin).href))} />
          <Matchmaking lobby={lobby} pending={pending} working={busy}
            onSearch={(size) => perform("search", () => api.searchWar(size))}
            onCancel={() => perform("cancel", api.cancelWarSearch)} />
        </div>
        <RecentWars key={clan.clan_id} clanId={clan.clan_id} wins={clan.wars_won} losses={clan.wars_lost} draws={clan.wars_drawn} />
      </> : <div className="lobby-layout">
        <ClanDirectory clans={clans} working={busy} onJoin={(id) => perform("join", () => api.joinClan(id))} />
        <JoinActions key={invite} invite={invite} busy={busy}
          onInvite={(code) => perform("join", () => api.joinViaInvite(code))}
          onCreate={(clanDetails) => perform("create", () => api.createClan(clanDetails))} />
      </div>}
      {clan && !clan.tournament_id && !lobby.queue && !lobby.war && (clan.leader_uid !== lobby.player.uid || lobby.roster.length === 1) && (
        <details className="lobby-membership">
          <summary><Users size={16} aria-hidden="true" /> Membership</summary>
          <p className="battle-muted">{lobby.roster.length === 1 ? "Leaving as the last member disbands this clan." : "Leaving removes you from the clan roster."}</p>
          <button className="btn-secondary" type="button" disabled={busy}
            onClick={() => perform("leave", () => api.leaveClan(clan.clan_id))}>{lobby.roster.length === 1 ? "Disband clan" : "Leave clan"}</button>
        </details>
      )}
    </div>
  );
}
