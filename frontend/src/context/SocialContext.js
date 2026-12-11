"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api, listenSocial } from "@/lib/api";
import { useUser } from "./UserContext";
import { toast } from "./ToastContext";

const Social = createContext(null);
export const useSocial = () => useContext(Social);

export default function SocialProvider({ children }) {
  const {user} = useUser();
  const uid = user?.uid;
  const [inbox,setInbox] = useState(null);
  const [live,setLive] = useState(false);
  const session = useRef(null);
  const refresh = useCallback(() => session.current?.refresh(), []);

  useEffect(() => {
    if (!uid) return;
    const controller = new AbortController();
    const {signal} = controller;
    let timer, version = 0, lastId, connected = false;
    async function fetchInbox() {
      const revision = ++version;
      try {
        const data = await api.social();
        if (signal.aborted || revision !== version) return;
        const latest = data.notifications[0];
        if (lastId !== undefined && latest && latest.id !== lastId && !latest.read) {
          toast.info(`${latest.name} ${latest.label}`);
        }
        lastId = latest?.id || null;
        setInbox({...data,uid});
        setLive(connected);
      } catch {
        if (!signal.aborted) setLive(false);
      }
    }
    async function connect() {
      try {
        await listenSocial(signal, () => {connected = true; fetchInbox();});
      } catch {
        // A transient failure falls back to refreshed snapshots while reconnecting.
      }
      if (!signal.aborted) {
        connected = false;
        setLive(false);
        fetchInbox();
        timer = setTimeout(connect, 4000);
      }
    }
    session.current = {refresh:fetchInbox};
    fetchInbox();
    connect();
    window.addEventListener("focus",fetchInbox);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("focus",fetchInbox);
      session.current = null;
    };
  },[uid]);

  const data = inbox?.uid === uid ? inbox : null;
  const unread = data?.notifications.filter(n=>!n.read) || [];
  return <Social.Provider value={{data,unread,live,refresh}}>{children}</Social.Provider>;
}
