"use client";

/**
 * UserContext — Dynamic authenticated warrior identity.
 * In DEBUG mode: reads coc_auth_token from localStorage (default: "dev_warrior_01").
 * Provides ELO, rank tier, uid, and refreshUser() across all components.
 */

import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import { api } from "@/lib/api";
import { rankProgress } from "@/lib/rank";

const UserContext = createContext(null);

export function UserProvider({ children }) {
  const [user, setUser] = useState(null);
  const [elo, setElo] = useState(1200);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(() => {
    return api.getMe()
      .then((profile) => {
        setElo(profile.elo_rating ?? 1200);
        setUser(profile);
      })
      .catch(() => {
        setUser(null);
        setElo(1200);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const uid = user?.uid || "dev_warrior_01";
  const tier = rankProgress(elo);

  return (
    <UserContext.Provider value={{ user, uid, elo, tier, loading, refreshUser }}>
      {children}
    </UserContext.Provider>
  );
}

export function useUser() {
  const ctx = useContext(UserContext);
  if (!ctx) throw new Error("useUser must be used inside <UserProvider>");
  return ctx;
}

