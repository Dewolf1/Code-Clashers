import { useEffect, useState } from "react";
import { api } from "@/lib/api";

// Interaction is a single bit per heartbeat. No input content or event history leaves the tab.
export default function useClanPresence(warId, uid, phase, activity, target = null) {
  const [snapshot, setSnapshot] = useState(null);
  const scope = uid && warId && warId !== "demo_war" ? JSON.stringify([warId, uid, phase]) : null;
  useEffect(() => {
    if (!scope) return;
    const session = crypto.getRandomValues(new Uint32Array(4)).join("-");
    let interacted = true;
    let stopped = false;
    let pending = false;
    let away = false;
    const mark = () => { interacted = true; };
    const leave = () => api.clanPresence(warId, { session, activity: "leave" }).catch(() => {});
    async function pulse() {
      if (pending || away || navigator.onLine === false) return;
      pending = true;
      const sent = Date.now();
      const payload = { session, activity, target, interacted };
      interacted = false;
      try {
        const data = await api.clanPresence(warId, payload);
        if (stopped || away) return void leave();
        if (activity !== "coding" && Array.isArray(data?.members) && Number.isFinite(data.server_time)) {
          setSnapshot({ ...data, scope, received: sent });
        }
      } catch (error) {
        interacted ||= payload.interacted;
        if (!stopped && [403, 409].includes(error.status)) setSnapshot(null);
      } finally {
        pending = false;
      }
    }
    function hide() {
      away = true;
      void leave();
    }
    function wake() {
      if (document.hidden) return;
      away = false;
      void pulse();
    }
    const inputs = ["pointerdown", "keydown", "wheel", "touchstart"];
    inputs.forEach(type => window.addEventListener(type, mark, { passive: true }));
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", wake);
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    const timer = setInterval(pulse, 10000);
    void pulse();
    return () => {
      stopped = true;
      clearInterval(timer);
      inputs.forEach(type => window.removeEventListener(type, mark));
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", wake);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
      void leave();
    };
  }, [scope, warId, activity, target]);
  return snapshot?.scope === scope ? snapshot : null;
}
