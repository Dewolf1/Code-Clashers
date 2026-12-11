"use client";

import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from "react";
import { watchWarrior } from "@/lib/session";
import { api, type UserProfile } from "@/lib/api";
import { rankProgress } from "@/lib/rank";

type Identity = {
  user: UserProfile | null; uid: string; elo: number; tier: ReturnType<typeof rankProgress>;
  loading: boolean; refreshUser: () => Promise<void>;
};
const UserContext = createContext<Identity | null>(null);

function WarriorScope({ warrior, children }: { warrior: string | null | undefined; children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(warrior !== null);
  const revision = useRef(0);

  const refreshUser = useCallback(async () => {
    if (!warrior) return;

    const request = ++revision.current;
    try {
      const profile = await api.getMe();
      if (request === revision.current) setUser(profile.uid === warrior ? profile : null);
    } catch {
      if (request === revision.current) setUser(null);
    } finally {
      if (request === revision.current) setLoading(false);
    }
  }, [warrior]);

  useEffect(() => {
    void refreshUser();
    return () => { revision.current += 1; };
  }, [refreshUser]);

  const elo = user?.elo_rating ?? 1200;
  return (
    <UserContext.Provider value={{ user, uid: user?.uid ?? "", elo, tier: rankProgress(elo), loading, refreshUser }}>
      {children}
    </UserContext.Provider>
  );
}

export function UserProvider({ children }: { children: React.ReactNode }) {
  const [warrior, setWarrior] = useState<string | null>();

  useEffect(() => watchWarrior(setWarrior), []);

  // Recreate account-specific pages and streams whenever the session owner changes.
  return <WarriorScope key={warrior == null ? String(warrior) : `warrior:${warrior}`} warrior={warrior}>
    {children}
  </WarriorScope>;
}

export function useUser() {
  const ctx = useContext(UserContext);
  if (!ctx) throw new Error("useUser must be used inside <UserProvider>");
  return ctx;
}
