"use client";

import React, { useEffect, useState } from "react";
import { sounds } from "@/lib/sounds";

const RESET_TIME_LEFT = { totalSeconds: 0, hours: 0, minutes: 0, seconds: 0, isExpired: true, isCritical: false };

/**
 * BattleTimer Component
 * Esports digital HUD countdown clock styled with Saira Condensed 800.
 * Includes tactical bevel bezel, dynamic urgency aura, and critical hazard alert.
 */
export default function BattleTimer({ targetTime, label = "Time Remaining", warningSeconds = 300, battleDay = false }) {
  const [timeLeft, setTimeLeft] = useState(RESET_TIME_LEFT);

  useEffect(() => {
    const target = new Date(targetTime).getTime();
    let previousSeconds;

    function calculate() {
      const diff = target - Date.now();

      if (!Number.isFinite(diff) || diff <= 0) {
        setTimeLeft(RESET_TIME_LEFT);
        return true;
      }

      const totalSeconds = Math.ceil(diff / 1000);
      if (battleDay && totalSeconds < previousSeconds) {
        if (previousSeconds > 60 && totalSeconds <= 60) sounds.playBattleCue("minute");
        else if (totalSeconds === 10 || totalSeconds <= 5) sounds.playBattleCue("tick");
      }
      previousSeconds = totalSeconds;
      const hours = Math.floor(totalSeconds / 3600);
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      const seconds = totalSeconds % 60;
      const isCritical = diff <= warningSeconds * 1000;

      setTimeLeft({ totalSeconds, hours, minutes, seconds, isExpired: false, isCritical });
      return false;
    }

    if (calculate()) {
      return;
    }

    const interval = setInterval(() => {
      if (calculate()) {
        clearInterval(interval);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [targetTime, warningSeconds, battleDay]);

  const finalMinute = battleDay && !timeLeft.isExpired && timeLeft.totalSeconds <= 60;
  const pad = (n) => String(n).padStart(2, "0");

  return (
    <div data-countdown={finalMinute ? (timeLeft.totalSeconds <= 10 ? "seconds" : "minute") : undefined}
      className={`battle-timer flex flex-col items-center px-4 py-2 rounded-lg transition-all ${
      timeLeft.isCritical
        ? "bg-[var(--color-bad-soft)] border border-[var(--color-bad)] animate-hud-danger"
        : "bg-[var(--color-paper-2)]/80 border border-[var(--color-rule-2)]"
    }`}>
      <div className="flex items-center gap-2 mb-0.5">
        <span className={`w-1.5 h-1.5 rounded-full ${
          timeLeft.isCritical
            ? "bg-[var(--color-bad)] animate-ping"
            : timeLeft.isExpired
            ? "bg-[var(--color-muted)]"
            : "bg-[var(--color-accent)] animate-pulse"
        }`} />
        <span className="text-[10px] uppercase font-mono tracking-widest text-[var(--color-muted)] font-bold">
          {finalMinute ? "Final minute" : label}
        </span>
      </div>
      <div
        className={`battle-timer__digits font-display text-3xl sm:text-4xl tabular-nums font-extrabold tracking-tight ${
          timeLeft.isCritical
            ? "text-[var(--color-bad)] drop-shadow-[0_0_12px_var(--color-bad)]"
            : timeLeft.isExpired
            ? "text-[var(--color-muted)]"
            : "text-[var(--color-accent)] drop-shadow-[0_0_10px_var(--color-accent-wash)]"
        }`}
      >
        {timeLeft.isExpired
          ? "00:00:00"
          : `${pad(timeLeft.hours)}:${pad(timeLeft.minutes)}:${pad(timeLeft.seconds)}`}
      </div>
      {finalMinute && <span aria-hidden="true" className="battle-timer__fuse">
        <span style={{ width: `${timeLeft.totalSeconds / 60 * 100}%` }} />
      </span>}
    </div>
  );
}
