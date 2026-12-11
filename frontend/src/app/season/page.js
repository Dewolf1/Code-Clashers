"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CalendarDays, Check, Coins, Crown, Gift, LockKeyhole, Snowflake, Swords, X } from "lucide-react";
import { api } from "@/lib/api";
import { useUser } from "@/context/UserContext";
import { Regalia, Insignia } from "@/components/Regalia";
import "@/styles/season.css";

function Prize({ item, outfit }) {
  if (item.slot === "badge") return <Insignia badge={item} />;
  if (item.slot === "title") return <span className="pass-banner">{item.name}</span>;
  return <Regalia outfit={{ ...outfit, [item.slot]: item }} plain={item.slot === "avatar"} />;
}

function Reward({ item, tier, data, track, open }) {
  const wearing = data.equipped[item.slot].id === item.id;
  const action = wearing ? "Equipped" : item.claimed ? "Owned" : item.ready ? "Claim" :
    !data.active ? "Closed" : !tier.unlocked ? tier.threshold + " XP" : "Premium";
  const Icon = item.claimed ? Check : item.ready ? Gift : LockKeyhole;
  return <button className="pass-prize" data-tier={`Tier ${tier.number}`} data-ready={item.ready} data-owned={item.claimed}
    aria-label={`${track} tier ${tier.number} · ${item.name} · ${action}`} onClick={() => open({ track, tier, id:item.id })}>
    <span className="pass-art"><Prize item={item} outfit={data.equipped} /></span>
    <strong>{item.slot === "title" ? "Profile title" : item.name}</strong>
    <small><Icon size={14}/>{action}</small>
  </button>;
}

export default function Season() {
  const { user } = useUser();
  const [data, setData] = useState(null);
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const dialog = useRef(null);
  const pending = useRef(false);
  const version = useRef(0);

  useEffect(() => {
    let active = true;
    function refresh() {
      if (pending.current || dialog.current?.open) return;
      const id = ++version.current;
      api.getSeason().then(result => {
        if (active && id === version.current) { setData(result); setError(""); }
      }).catch(() => {
        if (active && id === version.current) setError("Season progress could not be loaded.");
      });
    }
    refresh();
    window.addEventListener("focus", refresh);
    return () => { active = false; window.removeEventListener("focus", refresh); };
  }, [retry]);

  function open(selection) {
    setView(selection);
    setError("");
    dialog.current.showModal();
  }

  async function act(kind) {
    if (pending.current) return;
    pending.current = true;
    ++version.current;
    setBusy(true);
    setError("");
    try {
      if (kind === "equip") {
        const inventory = await api.equipItem(view.id);
        setData(previous => ({ ...previous, equipped:inventory.equipped, gold:inventory.gold }));
      } else {
        setData(await (kind === "premium" ? api.activatePremium() : api.claimSeason(view.id)));
      }
      setView(previous => ({...previous, outcome:kind, confirm:false}));
    } catch (err) {
      setError(err.status ? err.message : "Could not confirm this action. Refresh your pass.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const alert = error && <div className="battle-notice" role="alert">{error} <button onClick={() => {
    dialog.current?.close(); setRetry(n => n+1);
  }}>Refresh</button></div>;
  if (!data) return <div className="arena-container py-12">{alert || <p role="status">Loading season pass…</p>}</div>;
  const next = data.tiers.find(tier => !tier.unlocked);
  const current = data.tiers.filter(tier => tier.unlocked).at(-1);
  const selected = view?.id && data.tiers.find(tier => tier.number === view.tier.number)[view.track];
  const outfit = selected ? {...data.equipped, [selected.slot]:selected} : data.equipped;
  const wearing = selected && data.equipped[selected.slot].id === selected.id;
  const tracks = ["free","premium"];
  const available = data.tiers.flatMap(t => tracks.map(key => t[key])).filter(item => item.ready).length;
  const end = new Date(data.ends).toLocaleDateString("en-GB",{ day:"numeric",month:"short",year:"numeric",timeZone:"UTC" });
  const premiumAction = data.gold < data.cost
    ? <Link href="/quests" className="btn-secondary">Earn {data.cost-data.gold} more gold →</Link>
    : <button disabled={busy} className="btn-primary" onClick={() => act("premium")}>Confirm · {data.cost} gold</button>;

  return <div className="arena-container season">
    <header className="pass-hero">
      <div><span className="battle-kicker"><Snowflake size={18}/> Season 01 · Season pass</span>
        <h1>Frostfall</h1>
        <p><CalendarDays size={15}/> {data.active ? "Ends" : "Closed"} {end} · 00:00 UTC</p>
      </div>
      <div className="pass-status">
        <div><strong>Tier {current.number} / {data.tiers.length}</strong><span>{data.xp} season XP</span></div>
        <progress aria-label="Season tier progress" max={data.tiers.at(-1).threshold} value={Math.min(data.xp,data.tiers.at(-1).threshold)}/>
        <p>{next ? `${next.threshold-data.xp} XP to tier ${next.number}` : "All tiers unlocked"}</p>
        {data.premium ? <strong className="pass-active"><Crown size={19}/> Premium active</strong>
          : data.active && <button className="btn-primary" onClick={() => open({confirm:true})}><Crown size={18}/> Unlock premium · {data.cost} gold</button>}
      </div>
    </header>
    {!view && alert}
    <section aria-label="Season rewards">
      <div className="pass-head"><h2>Reward tracks</h2><span>{available} ready to claim</span><Link href="/shop?view=inventory">Inventory →</Link></div>
      <div className="pass-board">
        <div className="pass-rail"><span>Tier</span>{data.tiers.map(tier =>
          <div key={tier.number} data-open={tier.unlocked}><b>{tier.number}</b>{tier.threshold} XP</div>)}</div>
        {tracks.map(track => <div className="pass-row" data-track={track} key={track}>
          <h3>{track === "free" ? <Snowflake/> : <Crown/>}{track}</h3>
          {data.tiers.map(tier => <Reward key={tier.number} item={tier[track]} tier={tier} track={track} data={data} open={open}/>)}
        </div>)}
      </div>
    </section>
    <section>
      <div className="pass-head"><h2>Season challenges</h2><span>{data.base} solve XP + {data.bonus} bonus XP</span></div>
      <p>Earn 50 season XP per different challenge solved each UTC day. Milestone bonuses apply automatically.</p>
      <div className="pass-missions">{data.challenges.map(challenge => {
        const done = challenge.current === challenge.goal;
        return <Link key={challenge.id} href={challenge.id === "war" ? "/wars" : "/problems"} data-done={done}>
          <div>{done ? <Check size={17}/> : <Swords size={17}/>}<strong>{challenge.name}</strong><small>+{challenge.xp} XP</small></div>
          <p>{challenge.detail}</p>
          <div><progress aria-label={challenge.name} value={challenge.current} max={challenge.goal}/>{challenge.current}/{challenge.goal}</div>
        </Link>;
      })}</div>
    </section>
    <dialog ref={dialog} className="pass-modal" aria-labelledby="pass-modal-title" onCancel={event => {if (pending.current) event.preventDefault();}} onClose={() => setView(null)}>
      <button className="pass-close" aria-label="Close" disabled={busy} onClick={() => dialog.current.close()}><X/></button>
      {view && (view.confirm ? <>
        <Crown size={54}/>
        <h2 id="pass-modal-title">Frostfall premium</h2>
        <p>Unlock the premium track for this season, including tiers already reached. Claim rewards before {end} at 00:00 UTC. Claimed items stay in your inventory.</p>
        <strong><Coins size={16}/> {data.gold} gold available · {data.cost} gold cost</strong>
        {premiumAction}
      </> : selected ? <>
        <span className="battle-kicker">{view.track} · Tier {view.tier.number} · {selected.slot}</span>
        <div className="pass-preview" key={view.outcome || "preview"}>
          <Regalia outfit={outfit}/><b>{user?.username || "Player"}</b>
          <div className="reg-title"><Insignia badge={outfit.badge}/>{outfit.title.name}</div>
        </div>
        <h2 id="pass-modal-title">{selected.name}</h2>
        <p role="status">{wearing ? "Equipped on your profile" : selected.claimed ? "Saved in your inventory" : view.outcome === "premium" ? "Premium activated" : "Frostfall exclusive"}</p>
        {wearing ? <Link className="btn-secondary" href="/shop?view=inventory">View inventory →</Link>
          : selected.claimed ? <button className="btn-primary" disabled={busy} onClick={() => act("equip")}>Equip now</button>
          : selected.ready ? <button className="btn-primary" disabled={busy} onClick={() => act("claim")}>Claim reward</button>
          : !data.active ? <p>Season closed</p>
          : !view.tier.unlocked ? <Link className="btn-secondary" href="/problems">Earn {view.tier.threshold-data.xp} more XP →</Link>
          : <button className="btn-primary" onClick={() => setView({...view,confirm:true})}>Unlock premium · {data.cost} gold</button>}
      </> : <>
        <Crown size={54}/><h2 id="pass-modal-title">Premium activated</h2>
        <p>You can now claim premium rewards through tier {current.number}.</p>
        <button className="btn-primary" onClick={() => dialog.current.close()}>See rewards</button>
      </>)}
      {view && alert}
    </dialog>
  </div>;
}
