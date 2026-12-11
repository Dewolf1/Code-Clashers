"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Check, Clock3, Coins, Crosshair, Flag, Radio, Swords, Trophy, Users } from "lucide-react";
import { api } from "@/lib/api";
import { toast } from "@/context/ToastContext";
import { useSocial } from "@/context/SocialContext";
import { Regalia } from "@/components/Regalia";
import BattleTimer from "@/components/BattleTimer";
import ChallengeBrief from "@/components/ChallengeBrief";
import CodeEditor from "@/components/CodeEditor";
import "@/styles/practice.css";
import "@/styles/duels.css";

const lengths = {easy:5,medium:10,hard:15};
const duration = (start,end) => {
  const seconds = Math.max(0,Math.floor((Date.parse(end)-Date.parse(start))/1000));
  return [Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,"0")).join(":");
};

function Fighter({row,own,game}) {
  return <div className="duel-fighter" data-own={own}>
    {row.outfit && <Regalia outfit={row.outfit}/>}
    <div><small>{own ? "You" : row.online ? "Opponent · Online" : "Opponent · Offline"}</small>
      <h2>{row.name}</h2>
      <div className="duel-pips" aria-hidden="true">{Array.from({length:game.total},(_,i)=><i key={i} data-lit={i<row.best}/>)}</div>
      <p>{row.best}/{game.total} tests · {row.attempts} {row.attempts===1?"attempt":"attempts"}</p>
    </div>
  </div>;
}

function Battle({state,act,busy,refresh}) {
  const {game,uid}=state;
  const me=game.players.find(p=>p.uid===uid);
  const rival=game.players.find(p=>p.uid!==uid);
  const ended=game.status==="ended";
  const won=game.winner===uid;
  const [problem,setProblem]=useState(null);
  const [report,setReport]=useState(null);
  const [failure,setFailure]=useState("");
  const [submitting,setSubmitting]=useState(false);
  const [loadError,setLoadError]=useState(false);
  const [retry,setRetry]=useState(0);
  const lock=useRef(false);
  const confirm=useRef(null);
  const top=useRef(null);

  useEffect(()=>{
    let active=true;
    api.getProblem(game.problem_id).then(p=>{if(active)setProblem(p);}).catch(()=>{if(active)setLoadError(true);});
    return ()=>{active=false;};
  },[game.problem_id,retry]);

  useEffect(()=>{
    if(!me.submission || me.submission===report?.submission_id) return;
    let active=true;
    api.getSubmission(me.submission).then(r=>{if(active)setReport(r);}).catch(()=>{if(active)setFailure("Could not restore the last test report.");});
    return ()=>{active=false;};
  },[me.submission,report?.submission_id]);

  useEffect(()=>{
    if(ended) {
      confirm.current?.close();
      top.current?.scrollIntoView({block:"start"});
    }
  },[ended]);

  async function submit({code,language,telemetry}) {
    if(lock.current || ended) return;
    lock.current=true;
    setSubmitting(true);setFailure("");
    try {
      const result=await api.submitCode({duel_id:game.id, problem_id:game.problem_id,source_code:code,language,telemetry});
      setReport(result);
    } catch(err) {setFailure(err.message || "Could not confirm the submission.");}
    finally {lock.current=false; setSubmitting(false);refresh();}
  }

  return <div className="duel-battle" ref={top}>
    <div className="duel-line">
      <span className="battle-kicker"><Radio size={16}/>{ended?"Match results":"Live duel"} · {game.difficulty} · {game.title}</span>
      {!ended && <button className="battle-text-link" onClick={()=>confirm.current.showModal()}><Flag size={15}/> Forfeit</button>}
    </div>
    <section className="duel-score" aria-label="Match scoreboard" aria-live="polite">
      <Fighter row={me} own game={game}/>
      <div className="duel-clock"><Swords size={24}/>{ended ? <strong>{duration(game.started,game.finished)}</strong> : <BattleTimer warningSeconds={60} targetTime={game.ends} label="Time left"/>}</div>
      <Fighter row={rival} own={false} game={game}/>
    </section>
    {ended ? <section className="duel-result" data-won={won}>
      <Trophy size={48}/>
      <div><span className="battle-kicker">{game.reason==="solved"?"First accepted solution":game.reason==="timeout"?"Time expired":"Forfeit"}</span>
        <h1>{!game.winner?"Draw":won?"Victory":"Defeat"}</h1>
        <p>{!game.winner?"Equal test scores at the deadline.":`${won?"You":rival.name} won in ${duration(game.started,game.finished)}.`}</p>
        {won && <strong>{game.reward ? `+${game.reward} gold added to your wallet` : game.reason==="forfeit" ? "Forfeits award no gold." : "Daily reward limit reached."}</strong>}
      </div>
      <div className="duel-next">
        <button disabled={busy} className="btn-primary" onClick={()=>act("dismiss",{id:game.id})}>Back to duels <ArrowRight size={17}/></button>
        {game.reward>0 && won && <Link href="/shop" className="battle-text-link">Visit shop →</Link>}
      </div>
    </section> : <p className="duel-hint">First accepted solution wins. At timeout, the best single submission wins on tests passed. Your code stays private.</p>}
    {problem ? <div className="practice-workspace__grid">
      <ChallengeBrief problem={problem} practice/>
      <div className="practice-workspace__editor">
        <CodeEditor problem={problem} onSubmit={submit} isSubmitting={submitting} submissionResult={report}
          submissionError={failure} attackDisabled={ended} draftKey={`coc:duel:${uid}:${game.id}`}/>
      </div>
    </div> : loadError ? <p role="alert">Challenge unavailable. <button onClick={()=>setRetry(n=>n+1)}>Retry</button></p> : <p role="status">Preparing challenge…</p>}
    <dialog className="duel-dialog" ref={confirm}>
      <h2>Forfeit this duel?</h2><p>Your opponent wins immediately. Neither player earns gold.</p>
      <div className="duel-line"><button className="btn-secondary" onClick={()=>confirm.current.close()}>Keep playing</button>
        <button disabled={busy} className="btn-primary" onClick={()=>{confirm.current.close();act("forfeit",{id:game.id});}}>Confirm forfeit</button></div>
    </dialog>
  </div>;
}

function Lobby({state,act,busy}) {
  const params=useSearchParams();
  const preferred=params.get("friend");
  const {data}=useSocial();
  const [difficulty,setDifficulty]=useState("easy");
  const [friends,setFriends]=useState([]);
  const [error,setError]=useState(false);
  const {ticket,incoming}=state;
  useEffect(()=>{
    if(!data) return;
    let active=true;
    api.socialPlayers("").then(rows=>{
      if(!active)return;
      setFriends(rows.filter(row=>data.friends.includes(row.uid)).sort((a,b)=>Number(b.uid===preferred)-Number(a.uid===preferred)));
      setError(false);
    }).catch(()=>{if(active)setError(true);});
    return ()=>{active=false;};
  },[data,preferred]);

  const opponent=friends.find(p=>p.uid===ticket?.peer);
  return <>
    <header className="duel-hero">
      <div><span className="battle-kicker"><Swords size={17}/> Single combat</span><h1>1v1 Coding Duels</h1>
        <p>Same challenge. Same clock. First accepted solution wins.</p></div>
      <div className="duel-reward"><Coins size={25}/><div><strong>+{state.prize} gold</strong><p>First {state.cap} eligible wins per UTC day</p></div></div>
    </header>
    {!ticket && incoming.map(offer=><section className="duel-invite" key={offer.id}>
      <div><span className="battle-kicker">Incoming challenge</span><h2>{offer.name}</h2>
        <p>{offer.difficulty} · {lengths[offer.difficulty]} min · Starts on acceptance</p></div>
      <BattleTimer warningSeconds={15} targetTime={offer.expires} label="Expires in"/>
      <button className="btn-secondary" disabled={busy} onClick={()=>act("decline",{id:offer.id})}>Decline</button>
      <button className="btn-primary" disabled={busy} onClick={()=>act("accept",{id:offer.id})}>Accept duel</button>
    </section>)}
    {ticket ? <section className="duel-wait">
      <span className="duel-radar"><Crosshair size={46}/></span>
      <h2>{ticket.peer ? `Waiting for ${opponent?.name || "your friend"}` : "Finding an opponent"}</h2>
      <p>{ticket.difficulty} · {lengths[ticket.difficulty]} minutes · Your match starts automatically.</p>
      <BattleTimer warningSeconds={15} label={ticket.peer ? "Invite expires in" : "Search expires in"} targetTime={ticket.expires}/>
      <button disabled={busy} className="btn-secondary" onClick={()=>act("cancel",{id:ticket.id})}>{ticket.peer?"Cancel challenge":"Cancel search"}</button>
    </section> : <div className="duel-grid">
      <section className="duel-box">
        <h2><Crosshair/> Match settings</h2><p>Choose a difficulty for matchmaking or a friend challenge.</p>
        <div className="duel-levels">{Object.entries(lengths).map(([id,time])=><button key={id} aria-pressed={difficulty===id} onClick={()=>setDifficulty(id)}>
          <span>{id}{difficulty===id && <Check size={17}/>}</span><small><Clock3 size={14}/>{time} min</small>
        </button>)}</div>
        <button className="btn-primary" disabled={busy} onClick={()=>act("queue",{difficulty})}><Swords size={18}/> Find opponent</button>
        <p>Pairs you with another player at this difficulty. The clock starts when you match.</p>
      </section>
      <section className="duel-box">
        <h2><Users/> Challenge a friend</h2><p>Invitations expire after two minutes.</p>
        {error ? <p role="alert">Friend list unavailable. Reconnecting…</p> : friends.length ? <div className="duel-friends">{friends.map(p=><div className="duel-friend" key={p.uid} data-preferred={preferred===p.uid}>
          <Regalia outfit={p.outfit}/><div><strong>{p.name}</strong><small data-online={p.online}>{p.online?"Online":"Offline"} · {p.elo} ELO</small></div>
          <button className="btn-secondary" disabled={busy} aria-label={`Challenge ${p.name}`} onClick={()=>act("invite",{peer:p.uid,difficulty})}>Challenge</button>
        </div>)}</div> : <p className="duel-empty">Add a friend in the Social Hub to invite them here.</p>}
        <Link className="battle-text-link" href="/social">Social Hub →</Link>
      </section>
    </div>}
    <section className="duel-rules"><h2>Match rules</h2><p>Retry until time runs out. Your best submission counts. If neither player solves, more tests passed wins. Equal scores draw. Forfeits and draws award no gold. Duels leave clan ELO unchanged.</p></section>
  </>;
}

function Arena() {
  const {data}=useSocial();
  const [state,setState]=useState(null);
  const [error,setError]=useState("");
  const [offline,setOffline]=useState(false);
  const [busy,setBusy]=useState(false);
  const version=useRef(0);
  const watching=useRef(null);
  const lock=useRef(false);
  const refresh=useCallback(async()=>{
    if(lock.current || document.hidden)return;
    const id=++version.current;
    try {
      const result=await api.duel();
      if(id===version.current){
        const previous=watching.current;
        if(previous && !result.ticket && !result.game) {
          toast.info(previous.peer ? "Challenge declined or expired." : "Search expired. Try another difficulty.");
        }
        watching.current=result.ticket;
        setState(result);
        setOffline(false);
      }
    } catch {if(id===version.current)setOffline(true);}
  },[]);
  useEffect(()=>{
    const timer=setTimeout(refresh,0);
    const poll=setInterval(refresh,3000);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{clearTimeout(timer);clearInterval(poll);document.removeEventListener("visibilitychange",refresh);};
  },[data,refresh]);

  async function act(kind,fields) {
    if(lock.current)return;
    lock.current=true;version.current++;
    setBusy(true);setError("");
    try {
      const result=await api.duelAction({kind,...fields});
      watching.current=result.ticket;
      setState(result);
      setOffline(false);
    }
    catch(err){setError(err.message || "Action could not be confirmed.");}
    finally {lock.current=false;setBusy(false);refresh();}
  }
  return <div className="arena-container duels">
    {error && <p className="battle-notice" role="alert">{error} <button onClick={()=>setError("")}>Dismiss</button></p>}
    {offline && <p className="battle-notice" role="alert">Live updates interrupted. <button onClick={refresh}>Reconnect</button></p>}
    {!state ? <p role="status">Loading duels…</p> : state.game ? <Battle key={state.game.id} state={state} act={act} busy={busy} refresh={refresh}/> : <Lobby state={state} act={act} busy={busy}/>}
  </div>;
}

export default function Page() {
  return <Suspense fallback={<p>Opening arena…</p>}><Arena/></Suspense>;
}
