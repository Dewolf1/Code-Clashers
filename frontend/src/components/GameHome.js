"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Braces, Play, Shield, Swords } from "lucide-react";
import { useUser } from "@/context/UserContext";
import { api } from "@/lib/api";
import { battleMapUrl } from "@/lib/battle";
import "@/styles/game-home.css";

const ACTIVE_PHASES = { preparation: "Preparation Day", battle: "Battle Day" };

export default function GameHome() {
  const { user } = useUser();
  const clanId = user?.clan_id;
  const [deployment, setDeployment] = useState(null);

  useEffect(() => {
    if (!clanId) return;
    let active = true;
    let fetching = false;
    async function sync() {
      if (!active || fetching || document.hidden) return;
      fetching = true;
      try {
        const war = await api.getActiveWar(clanId);
        if (active) setDeployment({ clanId, war });
      } catch (error) {
        // A temporary connection failure should preserve the last known deployment.
        if (active && error.status === 404) setDeployment(null);
      } finally {
        fetching = false;
      }
    }
    sync();
    const timer = setInterval(sync, 15000);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("focus", sync);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("focus", sync);
    };
  }, [clanId]);

  const war = clanId && deployment?.clanId === clanId ? deployment.war : null;
  const activeWar = war && ACTIVE_PHASES[war.status] && [war.clan_a_id, war.clan_b_id].includes(clanId) ? war : null;
  const opponent = activeWar && (activeWar.clan_a_id === clanId ? activeWar.clan_b_name : activeWar.clan_a_name);
  const clanAction = clanId ? "Open Clan Lobby" : "Join a clan";

  return (
    <div className="arena-container home-page">
      <header className="home-hero">
        <div className="home-hero__content">
          <h1>Clash of <span>Codes</span></h1>
          <p>Solve coding challenges to earn stars on enemy bases and win wars with your clan.</p>
          {activeWar && <div className="home-deployment">
            <Swords size={19} aria-hidden="true" />
            <div><strong>{ACTIVE_PHASES[activeWar.status]} · {activeWar.war_size}v{activeWar.war_size}</strong>
              <span>Facing {opponent}</span></div>
          </div>}
          <div className="home-hero__actions">
            {activeWar && <Link href={battleMapUrl(activeWar.war_id)} className="btn-primary">
              <Swords size={19} aria-hidden="true" /> Resume War <ArrowRight size={17} aria-hidden="true" />
            </Link>}
            <Link href="/training" className={activeWar ? "btn-secondary" : "btn-primary"}>
              <Play size={18} aria-hidden="true" /> Try the demo
              {!activeWar && <ArrowRight size={17} aria-hidden="true" />}
            </Link>
          </div>
        </div>
      </header>

      <nav className="home-paths" aria-label="Other ways to play">
        <Link href="/problems" className="home-path">
          <span className="home-path__icon home-path__icon--practice"><Braces size={27} aria-hidden="true" /></span>
          <div><h2>Practice coding</h2><p>Pick a challenge, write a solution, and run the test cases.</p></div>
          <ArrowRight size={21} aria-hidden="true" />
        </Link>
        <Link href="/clans" className="home-path">
          <span className="home-path__icon"><Shield size={27} aria-hidden="true" /></span>
          <div><h2>{clanAction}</h2><p>{clanId ? "Check your roster, invite teammates, and queue for Clan War." : "Find a team, use an invite code, or start a clan."}</p></div>
          <ArrowRight size={21} aria-hidden="true" />
        </Link>
      </nav>
    </div>
  );
}
