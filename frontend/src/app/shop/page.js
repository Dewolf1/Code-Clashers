"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { Backpack, Check, Coins, Eye, Gem, Medal, Scan, ShoppingBag, Type, UserRound, X } from "lucide-react";
import { api } from "@/lib/api";
import { useUser } from "@/context/UserContext";
import { Insignia, Regalia } from "@/components/Regalia";
import "@/styles/shop.css";

const slots = {
  avatar: ["Avatars", UserRound],
  frame: ["Frames", Scan],
  title: ["Titles", Type],
  badge: ["Badges", Medal],
};

function Artwork({ item, outfit }) {
  if (item.slot === "title") return <span className="shop-ribbon">{item.name}</span>;
  if (item.slot === "badge") return <Insignia badge={item} />;
  return <Regalia outfit={{...outfit, [item.slot]:item}} plain={item.slot === "avatar"} />;
}

function Gold({ amount }) {
  return <span className="shop-gold"><Coins size={17} aria-hidden="true" />{amount} gold</span>;
}

function Shop() {
  const inventory = useSearchParams().get("view") === "inventory";
  const { user } = useUser();
  const [data, setData] = useState(null);
  const [retry, setRetry] = useState(0);
  const [slot, setSlot] = useState("avatar");
  const [chosen, setChosen] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [purchased, setPurchased] = useState(false);
  const dialog = useRef(null);
  const preview = useRef(null);
  const request = useRef({ version: 0, busy: false });

  useEffect(() => {
    const pending = request.current;
    function load() {
      if (dialog.current?.open || pending.busy) return;
      const version = ++pending.version;
      api.getShop().then(result => {
        if (pending.version === version) { setData(result); setError(""); }
      }).catch(() => {
        if (pending.version === version) setError("Could not refresh your inventory.");
      });
    }
    load();
    window.addEventListener("focus", load);
    return () => { ++pending.version; window.removeEventListener("focus", load); };
  }, [retry]);

  const alert = error && <div role="alert" className="battle-notice">{error} <button onClick={() => setRetry(n => n + 1)}>Refresh</button></div>;
  if (!data) return <div className="arena-container py-12">{alert || <p role="status">Opening shop…</p>}</div>;
  const items = data.items.filter(item => item.slot === slot && (!inventory || data.owned.includes(item.id)));
  const selected = items.find(item => item.id === chosen) || (inventory ? data.equipped[slot] : items.find(item => !data.owned.includes(item.id))) || data.equipped[slot];
  const owned = data.owned.includes(selected.id);
  const equipped = selected.id === data.equipped[slot].id;
  const outfit = { ...data.equipped, [slot]: selected };
  const missing = selected.price - data.gold;

  function choose(id, category) {
    setChosen(id);
    setSlot(category);
    setMessage("");
    if (id && window.matchMedia("(max-width: 800px)").matches) {
      preview.current?.scrollIntoView({ block:"start" });
    }
  }

  async function apply(unlock) {
    const pending = request.current;
    if (pending.busy) return;
    pending.busy = true;
    ++pending.version;
    setBusy(true);
    setError("");
    try {
      const result = await (unlock ? api.unlockItem(selected.id) : api.equipItem(selected.id));
      setChosen(selected.id);
      setData(result);
      if (unlock) setPurchased(true);
      else {
        dialog.current.close();
        setMessage(`${selected.name} equipped`);
      }
    } catch (err) {
      dialog.current.close();
      setError(err.status ? err.message : "Update could not be confirmed. Refresh your inventory.");
    } finally {
      pending.busy = false;
      setBusy(false);
    }
  }

  return <div className="arena-container shop">
    <header className="shop-head">
      <div><span className="battle-kicker"><Gem size={16} /> Player customization</span>
        <h1>{inventory ? "Inventory" : "War Shop"}</h1></div>
      <div className="shop-wallet"><Gold amount={data.gold} />
        <Link href="/quests">Earn gold from quests →</Link></div>
    </header>
    <nav aria-label="Collection" className="shop-switch">
      <Link aria-current={!inventory ? "page" : undefined} href="/shop" onClick={() => choose(null,slot)}><ShoppingBag size={18} /> Shop</Link>
      <Link aria-current={inventory ? "page" : undefined} href="/shop?view=inventory" onClick={() => choose(null,slot)}><Backpack size={18} /> Inventory · {data.owned.length}</Link>
      <p>{data.starter_gold} starting gold · 1 gold per XP claimed</p>
    </nav>
    <div className="shop-layout">
      <section aria-label="Cosmetics">
        <div className="shop-tabs">{Object.entries(slots).map(([id,[label,Icon]]) =>
          <button type="button" key={id} disabled={busy} aria-pressed={id === slot} onClick={() => choose(null,id)}><Icon size={17} />{label}</button>)}</div>
        <div className="shop-grid">{items.map(item => {
          const wearing = item.id === data.equipped[slot].id;
          return <button type="button" key={item.id} disabled={busy} className="shop-tile" data-id={item.id} aria-pressed={item.id === selected.id} onClick={() => choose(item.id,slot)}>
            <div className="shop-art"><Artwork item={item} outfit={data.equipped} /></div>
            <strong>{item.name}</strong>
            {wearing ? <span className="shop-worn"><Check size={15}/> Equipped</span> : data.owned.includes(item.id) ? <span>{item.season ? "Frostfall exclusive" : "Owned"}</span> : <Gold amount={item.price} />}
          </button>;
        })}</div>
        {inventory && <Link href="/shop" className="battle-text-link">Browse the shop →</Link>}
      </section>
      <aside className="shop-preview" ref={preview} aria-label="Profile preview">
        <div className="shop-player">
          <span className="battle-kicker"><Eye size={16}/> {equipped ? "Equipped profile" : "Profile preview"}</span>
          <Regalia key={selected.id} outfit={outfit} />
          <h2>{user?.username || "Player"}</h2>
          <div className="reg-title"><Insignia badge={outfit.badge} />{outfit.title.name}</div>
        </div>
        <div className="shop-detail">
          <div className="shop-slots">{Object.entries(slots).map(([id,[label]]) => <button type="button" disabled={busy} key={id} aria-label={`View equipped ${label}: ${data.equipped[id].name}`} title={data.equipped[id].name} onClick={() => choose(data.equipped[id].id,id)}>
            {id === "title" ? <Type size={22} /> : <Artwork item={data.equipped[id]} outfit={data.equipped} />}
            <small>{label.slice(0,-1)}</small>
          </button>)}</div>
          <h3>{selected.name}</h3>
          {alert}
          {equipped ? <p className="shop-worn" role="status"><Check size={16}/>{message || "Currently equipped"}</p>
            : owned ? <button className="btn-primary" disabled={busy} onClick={() => apply(false)}>Equip {selected.name}</button>
            : missing > 0 ? <Link className="btn-secondary" href="/quests">Earn {missing} more gold →</Link>
            : <button className="btn-primary" disabled={busy} onClick={() => {setPurchased(false); dialog.current.showModal();}}>Unlock · {selected.price} gold</button>}
          {!equipped && <button className="shop-reset" disabled={busy} onClick={() => choose(data.equipped[slot].id,slot)}>Cancel preview</button>}
          {equipped && user && <Link className="battle-text-link" href={`/profile/${encodeURIComponent(user.uid)}`}>View profile →</Link>}
        </div>
      </aside>
    </div>
    <dialog ref={dialog} className="shop-dialog" aria-labelledby="shop-confirm-title" onCancel={e => {if (busy) e.preventDefault();}}>
      <button className="shop-close" disabled={busy} aria-label="Close" onClick={() => dialog.current.close()}><X size={20}/></button>
      <div className="shop-art" key={String(purchased)}><Artwork item={selected} outfit={outfit} /></div>
      <h2 id="shop-confirm-title">{selected.name}{purchased ? " unlocked!" : ""}</h2>
      <p>{purchased ? `Added to inventory · ${data.gold} gold left` : `Balance after purchase · ${data.gold - selected.price} gold`}</p>
      <button className="btn-primary" disabled={busy} onClick={() => apply(!purchased)}>{busy ? "Saving…" : purchased ? "Equip now" : `Confirm · ${selected.price} gold`}</button>
      <button className="shop-reset" disabled={busy} onClick={() => dialog.current.close()}>{purchased ? "Keep in inventory" : "Cancel"}</button>
    </dialog>
  </div>;
}

export default function ShopPage() {
  return <Suspense fallback={<p role="status">Opening shop…</p>}><Shop /></Suspense>;
}
