"use client";

import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import AttackHandoff from "./AttackHandoff";
import { sessionToken } from "@/lib/session";
import { MapPin, MessageSquare, Send } from "lucide-react";

const WS_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api").replace(/^http/, "ws");

const PINGS = ["Attack here", "Need help", "Avoid", "Use spell"];

function PingControls({ base, online, send, notice }) {
  const [action, setAction] = useState("");
  return <div className="clan-ping">
    <label><MapPin size={16} aria-hidden="true" />Clan ping
      <select value={action} onChange={event => setAction(event.target.value)}>
        <option value="">Choose action</option>
        {PINGS.map(name => <option key={name}>{name}</option>)}
      </select>
    </label>
    {action && <button type="button" disabled={!online} onClick={() => {
      if (send(action)) setAction("");
    }}>Send “{action}” · {base.label}</button>}
    <span role="status">{online ? notice : "Waiting for Clan Comms"}</span>
  </div>;
}

export default function WarChatHUD({ warId, uid, inline = false, liveOrders = false, bases = [], selected, onInspect, onPlanChange, planningRevision, pingHost, onPings, handoffWar, offline }) {
  const refreshPlan = useRef(onPlanChange);
  useEffect(() => { refreshPlan.current = onPlanChange; }, [onPlanChange]);
  const [messages, setMessages] = useState([]);
  const [notice, setNotice] = useState("");
  const handoffs = (handoffWar?.handoffs || []).filter(offer => offer.sender === uid || offer.recipient === uid);
  const incoming = handoffs.filter(offer => offer.recipient === uid);
  const pingBase = bases.find(base => base.key === selected);
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState(null);
  const target = bases.find((base) => base.key === (attachment ?? selected));
  const prefix = attachment && target ? `[base:${target.key}] ` : "";
  const draft = (prefix + input.trim()).trim();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("Connecting");
  const socket = useRef(null);
  const transcript = useRef(null);
  const visible = inline || open;
  const listening = liveOrders || visible;
  const [seenOrder, setSeenOrder] = useState(null);
  const latestOrder = messages.findLast((message) => message.type === "event" &&
    Array.isArray(message.affected) && message.affected.includes(uid));
  function closeChat() {
    setSeenOrder(latestOrder?.id);
    setOpen(false);
  }

  useEffect(() => {
    let disposed = false;
    let attempts = 0;
    let timer;
    function connect() {
      const ws = new WebSocket(`${WS_BASE}/wars/${encodeURIComponent(warId)}/clan-comms`);
      socket.current = ws;
      ws.onopen = async () => {
        try {
          const token = await sessionToken();
          if (!disposed && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ token }));
        } catch {
          ws.close();
        }
      };
      ws.onmessage = (event) => {
        if (disposed || typeof event.data !== "string") return;
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        if (!message || typeof message !== "object" || Array.isArray(message)) return;

        if (message.type === "connected") {
          refreshPlan.current?.();
          setStatus("Online");
          attempts = 0;
        } else if (message.type === "plan_changed") {
          refreshPlan.current?.();
        } else if (message.type === "ping_error") {
          if (typeof message.text !== "string") return;
          setNotice(Number.isFinite(message.retry_ms)
            ? `Try again in ${Math.ceil(message.retry_ms / 1000)}s.` : message.text);
        } else if (["ping", "chat", "event"].includes(message.type)) {
          if (message.type === "ping") {
            if (!PINGS.includes(message.text) || typeof message.sender !== "string" ||
                typeof message.target !== "string" || !/^[ab]-[1-9]\d*$/.test(message.target) ||
                !message.id || !Number.isFinite(message.remaining_ms)) return;
            message.expires = Date.now() + Math.min(message.remaining_ms, 15000);
          }
          if (typeof message.text !== "string" || !message.text.trim()) return;
          if (message.type === "chat" && typeof message.sender !== "string") return;
          if (message.id !== undefined && typeof message.id !== "string") return;
          if (message.type === "event" && message.target) refreshPlan.current?.();
          setMessages((current) => message.id && current.some((item) => item.id === message.id)
            ? current : [...current.slice(-49), message]);
        }
      };
      ws.onclose = (event) => {
        if (disposed) return;
        if (event.code === 1008) {
          setStatus("Unavailable");
          return;
        }
        setStatus("Reconnecting");
        timer = setTimeout(connect, Math.min(1000 * 2 ** attempts++, 30000));
      };
    }
    if (listening) connect();
    return () => {
      disposed = true;
      clearTimeout(timer);
      socket.current?.close();
    };
  }, [warId, listening]);

  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [messages, visible]);

  useEffect(() => {
    if (!onPings) return;
    let timer;
    function update() {
      const now = Date.now();
      const active = messages.filter(item => item.type === "ping" && item.expires > now);
      onPings(active);
      if (active.length) timer = setTimeout(update, Math.min(...active.map(item => item.expires)) - now);
    }
    update();
    return () => clearTimeout(timer);
  }, [messages, onPings]);

  useEffect(() => () => onPings?.([]), [onPings]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  function sendPing(action) {
    if (socket.current?.readyState !== WebSocket.OPEN) return false;
    setNotice("");
    socket.current.send(JSON.stringify({ type: "ping", action, target: selected }));
    return true;
  }

  function messageBody(message) {
    if (message.type === "ping") {
      const base = bases.find(item => item.key === message.target);
      return base && <button type="button" className="prep-chat-target" onClick={() => {
        closeChat();
        onInspect(base.key);
      }}>{message.text} · {base.label} →</button>;
    }
    if (message.type === "chat" && Array.isArray(message.route) && message.route.length &&
        message.route.every((step) => typeof step?.name === "string" && Number.isFinite(step.stars) &&
          Number.isFinite(step.destruction) && bases.some((base) => base.key === step.target))) {
      return <>
        <p>{message.text}</p>
        {message.revision !== planningRevision && <strong>Battle changed · Review this plan</strong>}
        {message.route.map((step, index) => <button className="prep-chat-target" type="button"
          key={index} onClick={() => { closeChat(); onInspect(step.target); }}>
          {index + 1}. {step.name} → Base {step.target.slice(2)} · {step.stars} ★ · {step.destruction}%
        </button>)}
      </>;
    }
    const match = message.type === "chat" && /^\[base:([ab]-\d+)\](?: |$)/.exec(message.text);
    const key = message.type === "event" ? message.target : match?.[1];
    const base = key && bases.find((item) => item.key === key);
    if (!base) return <p>{message.text}</p>;
    return <>
      <button type="button" className="prep-chat-target" onClick={() => {
        closeChat();
        onInspect(base.key);
      }}>{base.label} →</button>
      <p>{match ? message.text.slice(match[0].length) : message.text}</p>
    </>;
  }

  function send(event) {
    event.preventDefault();
    if (!draft || draft.length > 200 || status !== "Online" || socket.current?.readyState !== WebSocket.OPEN) return;
    socket.current.send(JSON.stringify({ text: draft }));
    setAttachment(null);
    setInput("");
  }

  return (
    <div className={inline ? "prep-chat" : "prep-chat prep-chat--floating"}>
      {pingHost && pingBase && createPortal(
        <PingControls key={selected} base={pingBase} online={status === "Online"} send={sendPing} notice={notice} />,
        pingHost)}
      {!visible && latestOrder && latestOrder.id !== seenOrder &&
        <p className="battle-order-alert" role="status">{latestOrder.text}</p>}
      {!inline && <button className="btn-secondary" type="button" aria-expanded={open} onClick={() => {
        if (open) return closeChat();
        setOpen(true);
        if (!liveOrders) {
          setStatus("Connecting");
          setMessages([]);
        }
      }}><MessageSquare size={16} aria-hidden="true" /> Clan Comms{incoming.length > 0 && ` · ${incoming.length} pending handoff${incoming.length === 1 ? "" : "s"}`}</button>}
      {visible && <section className="prep-chat__body" aria-label="Clan comms">
        <header><h2><MessageSquare size={18} aria-hidden="true" /> Clan Comms</h2><span role="status">{status}</span></header>
        {handoffs.map(offer => <AttackHandoff key={offer.id} war={handoffWar} uid={uid} offer={offer}
          offline={offline} refresh={onPlanChange} />)}
        <div className="prep-transcript" ref={transcript} role="log" aria-label="Clan messages">
          {messages.length === 0 && <p className="battle-muted">Share your attack plans with your clan.</p>}
          {messages.map((message, index) => <div className="prep-message" key={message.id || index} data-own={message.uid === uid}>
            {message.type === "ping" && <span className="ping-initial" aria-hidden="true">{message.sender.slice(0, 1)}</span>}
            <strong className={message.type === "event" ? "text-amber-300" : ""}>{message.type === "event" ? message.target ? "Battle orders" : "⚡ War report" : message.sender}</strong>{messageBody(message)}
          </div>)}
        </div>
        <form className="prep-chat__form" onSubmit={send}>
          {target && <button type="button" className="prep-chat-target" aria-pressed={Boolean(attachment)}
            onClick={() => setAttachment(attachment ? null : target.key)}>
            {attachment ? "Remove target" : "Attach target"} · {target.label}
          </button>}
          {draft.length > 200 && <small role="alert">Shorten your note by {draft.length - 200} characters.</small>}
          <input aria-label="Clan message" placeholder={attachment ? "Add an optional note" : "Message your clan"} value={input} maxLength={200} disabled={status !== "Online"} onChange={(event) => setInput(event.target.value)} />
          <button className="btn-primary" aria-label="Send message" disabled={!draft || draft.length > 200 || status !== "Online"}><Send size={16} aria-hidden="true" /></button>
        </form>
      </section>}
    </div>
  );
}
