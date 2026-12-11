"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Check, Clock3, Coins, Crown, Flame, Radio, Shield, Swords, Trophy, Users, X } from "lucide-react";
import { api } from "@/lib/api";
import BattleTimer from "@/components/BattleTimer";
import "@/styles/tournaments.css";

const states = {open:"Registration open",live:"Live",ended:"Complete"};
const icons = {sprint:Flame,blitz:Swords,crown:Crown};

function CupArt() {
  return <svg className="cup-art" viewBox="0 0 240 180" aria-hidden="true">
    <defs>
      <linearGradient id="metal"><stop stopColor="#8b4818"/><stop offset=".25" stopColor="#ffdb83"/><stop offset=".47" stopColor="#fff5bd"/><stop offset=".52" stopColor="#d38a29"/><stop offset=".83" stopColor="#f6c562"/><stop offset="1" stopColor="#92501b"/></linearGradient>
    </defs>
    {[false,true].map(flip => <g key={String(flip)} transform={flip ? "translate(240 0) scale(-1 1)" : undefined}>
      <path d="M87 40H50Q48 86 96 88" fill="none" stroke="url(#metal)" strokeWidth="9"/>
      <path d="M97 151Q20 124 22 61" fill="none" stroke="#bb8645" strokeWidth="2"/>
      {Array.from({length:7},(_,i)=><path key={i} transform={`rotate(${-i*10} 113 61)`} d="M22 80Q7 73 10 54Q23 62 22 80M22 80Q23 61 37 58Q36 71 22 80" fill="url(#metal)"/>)}
    </g>)}
    <path fill="url(#metal)" d="M111 100H129L131 127L147 136V144H93V136L109 127Z M75 24H165Q162 101 120 112Q78 101 75 24"/>
    <path fill="#693917" opacity=".55" d="M90 35H150L144 75L120 96L96 75Z"/>
    <path fill="#fff0aa" d="M120 40L127 54L143 57L131 68L134 84L120 76L106 84L109 68L97 57L113 54Z"/>
    <path fill="url(#metal)" d="M70 18H170V29H70Z M87 141H153L161 161H79Z"/>
    <path fill="#3d291b" d="M97 145H143V155H97Z"/>
  </svg>;
}

function BracketMatch({ event, index }) {
  const teams = event.teams;
  const game = event.matches[index];
  const slots = index === 0 ? [0,3] : [1,2];
  const participants = game ? [game.a,game.b] : slots.map(i => index < 2 ? teams[i]?.id : null);
  const active = game && ["battle","preparation"].includes(game.status);
  return <article className="cup-match" data-active={Boolean(active)}>
    <header><b>{index === 2 ? "Grand final" : `Semifinal ${index+1}`}</b>
      <small>{game?.winner ? "Final score" : active ? game.status === "battle" ? "Live" : "Preparation" : "Waiting"}</small></header>
    {participants.map((id,i) => {
      const team = teams.find(t => t.id === id);
      return <div key={i} data-win={Boolean(id && game?.winner === id)}>
        <Shield size={16}/><strong>{team?.name || (index === 2 ? `Winner of semifinal ${i+1}` : `Open seed ${slots[i]+1}`)}</strong>
        {id && event.mine === id && <small>You</small>}
        {id && game?.winner === id && <Crown size={16}/>}
        <b>{game && game.status !== "waiting" ? game.scores[i] : "–"}</b>
      </div>;
    })}
    {game?.tiebreak && <small>Higher seed advances on a draw</small>}
    {game?.war_id && <Link href={`/wars/${game.war_id}`}>{game.winner ? "Match results" : participants.includes(event.mine) ? "Enter War Room" : "Watch match"} <ArrowRight size={14}/></Link>}
  </article>;
}

function Tournaments() {
  const params = useSearchParams();
  const [data,setData] = useState(null);
  const [issue,setIssue] = useState("");
  const [busy,setBusy] = useState(false);
  const [revision,setRevision] = useState(0);
  const [confirm,setConfirm] = useState(null);
  const dialog = useRef(null);
  const operation = useRef({ pending:false, version:0 });

  useEffect(() => {
    const state = operation.current;
    let active = true, loading = false;
    async function refresh() {
      if (document.hidden || loading || state.pending) return;
      loading = true;
      const version = ++state.version;
      try {
        const next = await api.tournaments();
        if (active && version === state.version) { setData(next); setIssue(""); }
      } catch {
        if (active && version === state.version) setIssue("Live updates interrupted. Reconnecting…");
      } finally { loading = false; }
    }
    refresh();
    const timer = setInterval(refresh,5000);
    document.addEventListener("visibilitychange",refresh);
    return () => {active=false;clearInterval(timer);document.removeEventListener("visibilitychange",refresh);};
  },[revision]);

  const notice = issue && <p role="alert" className="battle-notice">{issue} <button onClick={() => setRevision(v=>v+1)}>Refresh</button></p>;
  if (!data) return <div className="arena-container py-12">{notice || <p role="status">Loading tournaments…</p>}</div>;
  const event = data.events.find(e=>e.id===params.get("cup")) || data.events.find(e=>e.mine && e.status==="live") || data.events[0];
  const { mine, solo, status, matches, prize, champion } = event;
  const ongoing = matches.find(m=>["battle","preparation"].includes(m.status) && [m.a,m.b].includes(mine));
  const winner = event.teams.find(team=>team.id===champion);
  const won = Boolean(mine && mine===champion);
  const finalist = matches[2] && [matches[2].a,matches[2].b].includes(mine);
  const rules = solo ? "Simulated rivals · One entry. Submit an accepted solution in 10 minutes to advance. The final timer starts immediately after your first win."
    : `Four clans · Three bases per side · 2 min preparation and ${event.minutes} min battle. Stars decide each ranked match, then destruction, then earlier registration.`;

  function ask(action) {
    setConfirm({action,id:event.id});
    dialog.current.showModal();
  }

  async function submit() {
    const state = operation.current;
    if (state.pending) return;
    state.pending = true;
    state.version++;
    setBusy(true);
    try {
      const next = await api.tournamentAction(confirm.id,confirm.action);
      setData(next);setIssue("");
      if (confirm.action === "claim") setConfirm({...confirm,action:"received"});
      else dialog.current.close();
    } catch (error) {
      setIssue(error.message || "Unable to confirm the action.");
      dialog.current.close();
    } finally { state.pending=false;setBusy(false); }
  }

  return <div className="arena-container cups">
    <header className="cup-hero">
      <div><span className="battle-kicker"><Trophy size={17}/> Championship circuit</span>
        <h1>Tournaments</h1><p>Win the semifinal. Take the crown.</p></div>
      <CupArt/>
    </header>
    <nav className="cup-cards" aria-label="Browse tournaments">
      {data.events.map(cup=>{
        const Icon=icons[cup.id];
        return <Link key={cup.id} href={`/tournaments?cup=${cup.id}`} scroll={false} aria-current={cup===event ? "page" : undefined}>
          <div><Icon size={21}/><small data-status={cup.status}>{states[cup.status]}</small>{cup.mine && <Check size={16}/>}</div>
          <h2>{cup.name}</h2>
          <div><span><Users size={14}/>{cup.solo ? "Solo vs bots" : `${cup.teams.length}/4 clans`}</span>
            <span><Clock3 size={14}/>{cup.minutes} min</span><b><Coins size={14}/>{cup.prize}</b></div>
        </Link>;
      })}
    </nav>
    {notice}
    <section className="cup-panel">
      <header><div><span className="battle-kicker">{status==="live" ? <><Radio size={15}/> Live bracket</> : status==="ended" ? "Championship results" : "Single elimination"}</span>
        <h2>{event.name}</h2></div><span className="cup-prize"><Coins size={20}/>{prize} gold {solo ? "for first place" : "per winning member"}</span></header>
      {status === "ended" ? <div className="cup-victory">
        <Trophy size={46}/><div><small>{won ? "Victory · Champion" : "Champion"}</small><h2>{winner.name}</h2>
          <p>{event.teams.find(t=>t.id===[matches[2].a,matches[2].b].find(id=>id!==champion))?.name} finished second.{mine && !won && (finalist ? " You reached the final." : " You reached the semifinals.")}</p></div>
        {won && (event.claimed ? <Link className="btn-secondary" href="/shop">Prize claimed · Shop →</Link> : <button className="btn-primary" onClick={()=>ask("claim")}>Claim {prize} gold</button>)}
      </div> : <div className="cup-info">
        <div><h3>{ongoing ? ongoing.title || "Your match is live" : mine ? status==="open" ? "Clan registered" : finalist ? "Waiting for the other finalist" : "Semifinal complete" : solo ? "Ready to compete?" : status==="open" ? `${4-event.teams.length} clan spots left` : "Spectating"}</h3>
          <p>{rules}</p></div>
        {ongoing && <BattleTimer targetTime={ongoing.ends} label={ongoing.status==="preparation" ? "Preparation" : "Match clock"}/>}
        {ongoing ? <Link className="btn-primary" href={solo ? `/problems/${ongoing.problem}?cup=sprint` : `/wars/${ongoing.war_id}`}>{solo ? "Open challenge" : "Enter War Room"} <ArrowRight size={16}/></Link>
          : status==="open" && (solo || data.officer ? <button className={mine ? "btn-secondary" : "btn-primary"} onClick={()=>ask(mine ? "leave" : "join")}>{mine ? "Withdraw clan" : solo ? "Join sprint" : "Register clan"}</button>
            : data.clan ? <p>Leaders and elders can register.</p> : <Link className="btn-primary" href="/clans">Join a clan →</Link>)}
      </div>}
      <div className="cup-bracket">
        <div><BracketMatch event={event} index={0}/><BracketMatch event={event} index={1}/></div>
        <BracketMatch event={event} index={2}/>
        <div className="cup-podium"><CupArt/><small>Champion</small><h3>{winner?.name || "To be decided"}</h3></div>
      </div>
      <footer>{solo ? "Scores show round wins against simulated opponents." : "Scores show stars. Registration locks your roster until withdrawal or the end of the final."} Updates every 5 seconds.</footer>
    </section>
    <dialog className="cup-dialog" ref={dialog} aria-labelledby="cup-dialog-title" onCancel={e=>{if(busy)e.preventDefault();}}>
      <button aria-label="Close" disabled={busy} onClick={()=>dialog.current.close()}><X/></button>
      {confirm && <><CupArt/><h2 id="cup-dialog-title">{confirm.action==="received" ? `+${prize} gold` : confirm.action==="claim" ? "Champion’s prize" : confirm.action==="leave" ? "Withdraw clan?" : event.name}</h2>
        <p>{confirm.action==="received" ? `New balance · ${data.gold} gold` : confirm.action==="claim" ? `Collect ${prize} gold for winning ${event.name}.` : confirm.action==="leave" ? "Your spot will reopen and your roster will be released." : solo ? rules : "Your roster locks now. Both semifinals start when four clans register. Withdraw before the bracket fills to release your roster."}</p>
        {confirm.action==="received" ? <button className="btn-primary" onClick={()=>dialog.current.close()}>Continue</button>
          : <button className="btn-primary" disabled={busy} onClick={submit}>{busy ? "Saving…" : confirm.action==="claim" ? "Collect reward" : confirm.action==="leave" ? "Confirm withdrawal" : solo ? "Start timer" : "Confirm registration"}</button>}
      </>}
    </dialog>
  </div>;
}

export default function Page() {
  return <Suspense fallback={<p>Loading tournaments…</p>}><Tournaments/></Suspense>;
}
