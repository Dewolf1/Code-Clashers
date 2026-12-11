"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Bell, CheckCheck, ChevronRight, Flag, MessageCircle, Radio, Search, Send, Shield, UserPlus, Users } from "lucide-react";
import { api } from "@/lib/api";
import { useSocial } from "@/context/SocialContext";
import { useUser } from "@/context/UserContext";
import { toast } from "@/context/ToastContext";
import { Regalia, Insignia } from "@/components/Regalia";
import "@/styles/social.css";

const stamp = value => new Date(value).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
const messages = {request:"Friend request sent",accept:"Friend added",cancel:"Request cancelled",decline:"Request declined",remove:"Friend removed",invite:"Clan invitation sent",join:"Clan joined",dismiss:"Invitation declined"};

function Portrait({player}) {
  return <span className="social-face"><Regalia outfit={player.outfit}/><i data-online={player.online}/></span>;
}

function Conversation({player,act,busy}) {
  const {data} = useSocial();
  const [history,setHistory] = useState(null);
  const [text,setText] = useState("");
  const [failure,setFailure] = useState(false);
  const list = useRef(null);
  const follow = useRef(true);
  const latest = history?.at(-1)?.id;
  const peer = player.uid;

  useEffect(()=>{
    let active = true;
    async function load() {
      try {
        const rows = await api.messages(peer);
        if (!active) return;
        setHistory(rows);
        setFailure(false);
        const ids = data.notifications.filter(n=>!n.read && n.kind==="message" && n.sender===peer).map(n=>n.id);
        if (ids.length && !document.hidden) await api.socialAction({kind:"read",ids});
      } catch { if (active) setFailure(true); }
    }
    load();
    document.addEventListener("visibilitychange",load);
    return ()=>{active=false; document.removeEventListener("visibilitychange",load);};
  },[peer,data]);
  useEffect(()=>{
    if (follow.current && list.current) list.current.scrollTop=list.current.scrollHeight;
  },[latest]);
  async function send(event) {
    event.preventDefault();
    if (!text.trim() || busy) return;
    if (await act("message",peer,{text})) { setText(""); follow.current=true; }
  }
  return <section className="social-chat">
    <div className="social-line"><h3><MessageCircle size={17}/> Direct messages</h3><small>Last 100 messages</small></div>
    <div className="social-log" role="log" aria-label="Conversation" ref={list} onScroll={event=>{
      const box=event.currentTarget;
      follow.current=box.scrollHeight-box.scrollTop-box.clientHeight<50;
    }}>
      {failure && <p role="alert">Messages unavailable. Retrying…</p>}
      {!history ? <p>Loading conversation…</p> : !history.length ? <p>Start a conversation with {player.name}.</p> :
        history.map(row=><div className="social-bubble" key={row.id} data-mine={row.sender===data.uid}>
          <small>{row.sender===data.uid ? "You" : player.name} · {stamp(row.at)}</small><p>{row.text}</p>
        </div>)}
    </div>
    <form onSubmit={send}>
      <input aria-label="Message" placeholder={`Message ${player.name}`} maxLength={500} value={text} onChange={e=>setText(e.target.value)} readOnly={busy}/>
      <button className="btn-primary" disabled={busy || !text.trim()} aria-label="Send message"><Send size={17}/> Send</button>
    </form>
  </section>;
}

function Hub() {
  const params=useSearchParams();
  const router=useRouter();
  const {user,refreshUser}=useUser();
  const {data,live,unread,refresh}=useSocial();
  const [search,setSearch]=useState("");
  const [filter,setFilter]=useState("all");
  const [players,setPlayers]=useState([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [searchError,setSearchError]=useState(false);
  const [remove,setRemove]=useState(null);
  const panel=useRef(null);
  const pending=useRef(false);
  const selected=params.get("player");
  const alerts=params.get("tab")==="alerts";
  const term=search.trim();
  useEffect(()=>{
    let active=true;
    const timer=setTimeout(async()=>{
      try {
        const rows=await api.socialPlayers(term);
        if (!term && selected && !rows.some(row=>row.uid===selected)) {
          const extra=await api.socialPlayers(selected);
          const target=extra.find(row=>row.uid===selected);
          if (target) rows.unshift(target);
        }
        if (active) {setPlayers(rows);setSearchError(false);}
      } catch {if(active)setSearchError(true);}
    },search ? 180 : 0);
    return ()=>{active=false;clearTimeout(timer);};
  },[term,search,data,selected]);

  async function act(kind,peer="",extra={}) {
    if (pending.current) return false;
    pending.current=true;
    setBusy(true);setError("");
    try {
      await api.socialAction({kind,peer,...extra});
      if(kind==="join") await refreshUser();
      await refresh();
      if(messages[kind])toast.success(messages[kind]);
      setRemove(null);
      return true;
    } catch(err) {
      setError(err.message || "Could not confirm this action.");
      await refresh();
      return false;
    } finally {pending.current=false;setBusy(false);}
  }
  function go(next) {
    setError("");setRemove(null);setSearch("");
    window.history.replaceState(null,"","/social"+next);
    if(window.innerWidth<=800) requestAnimationFrame(()=>panel.current?.scrollIntoView({block:"start"}));
  }
  function open(uid) {go(`?player=${encodeURIComponent(uid)}`);}
  if(!data) return <div className="arena-container py-12"><p role="status">Connecting to the Social Hub… <button onClick={refresh}>Retry</button></p></div>;
  const byId = new Map(players.map(p=>[p.uid,p]));
  const friends=players.filter(p=>data.friends.includes(p.uid));
  const online=friends.filter(p=>p.online).length;
  const list=players.filter(p=>(filter==="all" || data.friends.includes(p.uid)) &&
    (!search.trim() || [p.name,p.uid].some(s=>s.toLowerCase().includes(search.trim().toLowerCase()))));
  const person=byId.get(selected);
  const friend=data.friends.includes(selected);
  const incoming=data.incoming.includes(selected);
  const sent=data.outgoing.includes(selected);
  const count=data.incoming.length+data.invites.length;
  const notices=data.notifications;
  const actions=uid=><div className="social-actions">
    <button className="btn-primary" disabled={busy} onClick={()=>act("accept",uid)}>Accept</button>
    <button className="btn-secondary" disabled={busy} onClick={()=>act("decline",uid)}>Decline</button>
  </div>;
  return <div className="arena-container social">
    <header className="social-hero">
      <div><span className="battle-kicker"><Radio size={16}/>{live ? "Connected" : "Reconnecting"}</span>
        <h1>Social Hub</h1><p>{online} online · {data.friends.length} {data.friends.length === 1 ? "friend" : "friends"} · {count} pending</p></div>
      <button className="btn-secondary" aria-pressed={alerts} onClick={()=>go("?tab=alerts")}><Bell size={18}/> Notifications <b>{unread.length}</b></button>
    </header>
    {error && <p className="battle-notice" role="alert">{error}</p>}
    <div className="social-layout">
      <section className="social-directory">
        <div className="social-nav">
          <button aria-pressed={filter==="all"} onClick={()=>setFilter("all")}><Search size={16}/> Find players</button>
          <button aria-pressed={filter==="friends"} onClick={()=>setFilter("friends")}><Users size={16}/> Friends · {friends.length}</button>
        </div>
        <label><Search size={16}/><input type="search" aria-label="Search players" value={search} maxLength={80} placeholder="Player name or ID" onChange={e=>setSearch(e.target.value)}/></label>
        <div className="social-roster">
          {searchError ? <p>Directory unavailable. <button onClick={refresh}>Retry</button></p> : !list.length ? <p>{search ? "No matching players." : filter==="friends" ? "Find a player to send your first request." : "Other players will appear here when they join."}</p> : list.map(p=>{
            const badges=unread.filter(n=>n.sender===p.uid && n.kind==="message").length;
            return <button key={p.uid} aria-pressed={p.uid===selected} onClick={()=>open(p.uid)}>
              <Portrait player={p}/><span><strong>{p.name}</strong><small>{p.online?"Online":"Offline"} · {p.elo} ELO</small></span>
              {badges ? <b>{badges}</b> : data.incoming.includes(p.uid) ? <small>Request</small> : data.outgoing.includes(p.uid) ? <small>Sent</small> : data.friends.includes(p.uid) ? <MessageCircle size={16}/> : <ChevronRight size={16}/>}
            </button>;
          })}
        </div>
      </section>
      <section className="social-panel" ref={panel}>
        {selected && !search ? !person ? <p className="social-empty">Player unavailable. <button onClick={()=>go("")}>Back to roster</button></p> : <>
          <header className="social-player">
            <Portrait player={person}/><div><span className="battle-kicker">{person.online?"Online":"Offline"} · {person.elo} ELO</span>
              <h2>{person.name}</h2><div className="reg-title"><Insignia badge={person.outfit.badge}/>{person.outfit.title.name}</div>
              <Link className="battle-text-link" href={`/profile/${encodeURIComponent(person.uid)}`}>View profile →</Link>
            </div>
            <div className="social-controls">
              {friend ? <>
                <Link className="btn-secondary" href={`/duels?friend=${encodeURIComponent(selected)}`}>Challenge to duel</Link>
                {user?.clan_id && !person.clan_id && <button className="btn-primary" disabled={busy} onClick={()=>act("invite",selected)}><Flag size={15}/> Invite to clan</button>}
                {!user?.clan_id && <Link className="battle-text-link" href="/clans">Join a clan to invite →</Link>}
                {person.clan_id && <Link className="battle-text-link" href={`/clans/${encodeURIComponent(person.clan_id)}`}>{person.clan_id===user?.clan_id?"Clanmate":"View clan"} →</Link>}
                {remove===selected ? <div className="social-actions"><button disabled={busy} onClick={()=>act("remove",selected)}>Confirm removal</button><button onClick={()=>setRemove(null)}>Cancel</button></div>
                  : <button onClick={()=>setRemove(selected)}>Remove friend</button>}
              </> : incoming ? actions(selected) : sent ? <button className="btn-secondary" disabled={busy} onClick={()=>act("cancel",selected)}>Cancel request</button>
                : <button className="btn-primary" disabled={busy} onClick={()=>act("request",selected)}><UserPlus size={16}/> Add friend</button>}
            </div>
          </header>
          {friend ? <Conversation key={selected} player={person} act={act} busy={busy}/> :
            <div className="social-empty"><Shield size={38}/><h3>{incoming ? "Friend request received" : sent ? "Request sent" : "Connect with "+person.name}</h3><p>Direct messages and clan invitations unlock once you’re friends.</p></div>}
        </> : <>
          <div className="social-inbox">
            <div className="social-line"><h2>Requests &amp; invites</h2><b>{count}</b></div>
            {!count && <p>No pending requests or clan invitations.</p>}
            {data.incoming.map(uid=><div className="social-request" key={uid}><button onClick={()=>open(uid)}>{byId.get(uid)?.name || uid} · Friend request</button>{actions(uid)}</div>)}
            {data.invites.map(inv=><div className="social-request" key={inv.sender}>
              <span><strong>{inv.name}</strong><small>From {byId.get(inv.sender)?.name || inv.sender} · Expires {stamp(inv.expires)}</small></span>
              <div className="social-actions"><button className="btn-primary" disabled={busy} onClick={()=>act("join",inv.sender)}>Join clan</button><button className="btn-secondary" disabled={busy} onClick={()=>act("dismiss",inv.sender)}>Decline</button></div>
            </div>)}
          </div>
          <div className="social-inbox">
            <div className="social-line"><h2>Notifications</h2><button disabled={!unread.length||busy} onClick={()=>act("read","",{ids:unread.map(n=>n.id)})}><CheckCheck size={16}/> Mark all read</button></div>
            {!notices.length ? <div className="social-empty"><Bell size={34}/><h3>All caught up</h3><p>Friend requests, messages and clan invitations will appear here.</p></div>
            : notices.map(n=><button className="social-event" data-new={!n.read} key={n.id} onClick={()=>{if(!n.read)act("read","",{ids:[n.id]});if(n.kind==="duel") router.push("/duels"); else open(n.sender);}}>
              {n.kind==="message"?<MessageCircle/>:n.kind==="invite"||n.kind==="join"?<Flag/>:<Users/>}
              <span><strong>{n.name}</strong> {n.label}<small>{stamp(n.at)}</small></span><ChevronRight size={16}/>
            </button>)}
          </div>
        </>}
      </section>
    </div>
  </div>;
}

export default function SocialPage() {
  return <Suspense fallback={<p>Loading Social Hub…</p>}><Hub/></Suspense>;
}
