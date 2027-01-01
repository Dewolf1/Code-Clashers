/**
 * Clash of Codes — API Client
 * Interfaces with FastAPI endpoints at /api.
 */

import { sessionToken } from "./session";

export type Registration = { uid: string; username: string; email: string; avatar_url?: string };
export type UserProfile = Registration & {
  avatar_url: string; clan_id: string | null; clan_role: string | null;
  trophies: number; elo_rating: number; elo_history: Record<string, unknown>[];
  wars_participated: number; wars_won: number; problems_solved: number; total_stars: number;
};

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api";

async function request(endpoint: string, options: RequestInit = {}) {
  const url = `${API_BASE_URL}${endpoint}`;
  const headers = new Headers({
    "Content-Type": "application/json",
    ...options.headers,
  });

  if (options.credentials !== "omit" && !headers.has("Authorization") && typeof window !== "undefined") {
    const token = await sessionToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(url, {
    ...options,
    headers,
  });

  if (!response.ok) {
    let errorDetail = "API request failed";
    try {
      const errJson = await response.json();
      errorDetail = errJson.message || errJson.detail || errorDetail;
    } catch {
      errorDetail = response.statusText;
    }
    throw Object.assign(new Error(errorDetail), { status: response.status });
  }

  return response.json();
}

export const api = {
  duel: () => request("/duels"),
  duelAction: (payload: Record<string, unknown>) => request("/duels", { method:"POST", body:JSON.stringify(payload) }),
  social: () => request("/social"),
  socialPlayers: (q: string) => request(`/social/players?${new URLSearchParams({ q })}`),
  messages: (peer: string) => request(`/social/messages/${encodeURIComponent(peer)}`),
  socialAction: (payload: Record<string, unknown>) => request("/social", { method:"POST", body:JSON.stringify(payload) }),
  tournaments: () => request("/tournaments"),
  tournamentAction: (id: string, action: string) => request(`/tournaments/${encodeURIComponent(id)}/${action}`, {method:"POST"}),
  getSeason: () => request("/season"),
  activatePremium: () => request("/season/premium", { method: "POST" }),
  claimSeason: (id: string) => request(`/season/claim/${encodeURIComponent(id)}`, { method: "POST" }),
  getShop: () => request("/shop"),
  unlockItem: (id: string) => request(`/shop/${encodeURIComponent(id)}/unlock`, { method: "POST" }),
  equipItem: (id: string) => request(`/shop/${encodeURIComponent(id)}/equip`, { method: "POST" }),
  getQuests: () => request("/quests"),
  claimRewards: (reward_ids: string[]) => request("/quests/claim", { method: "POST", body: JSON.stringify({ reward_ids }) }),
  // Auth
  getMe: (): Promise<UserProfile> => request("/auth/me"),
  register: (payload: Registration): Promise<UserProfile> => request("/auth/register", { method: "POST", body: JSON.stringify(payload) }),

  // Users
  getUser: (uid: string) => request(`/users/${uid}`),
  updateMe: (payload: Record<string, unknown>) => request("/users/me", { method: "PATCH", body: JSON.stringify(payload) }),

  // Clans
  listClans: () => request("/clans"),
  getClanHall: (id: string) => request(`/clans/${encodeURIComponent(id)}/hall`, {cache:"no-store"}),
  equipClanHonor: (id: string, item: string) => request(`/clans/${encodeURIComponent(id)}/hall/equip/${encodeURIComponent(item)}`, {method:"PUT"}),
  getClan: (clanId: string) => request(`/clans/${clanId}`),
  createClan: (payload: Record<string, unknown>) => request("/clans", { method: "POST", body: JSON.stringify(payload) }),
  joinClan: (clanId: string) => request(`/clans/${clanId}/join`, { method: "POST" }),
  leaveClan: (clanId: string) => request(`/clans/${clanId}/leave`, { method: "POST" }),
  generateInviteLink: (clanId: string) => request(`/clans/${clanId}/invite-link`, { method: "POST" }),
  joinViaInvite: (code: string) => request(`/clans/join?code=${encodeURIComponent(code)}`),

  // Wars
  clanPresence: (warId: string, payload: Record<string, unknown>) =>
    request(`/wars/${encodeURIComponent(warId)}/clan-presence`, {
      method: "PUT", body: JSON.stringify(payload), keepalive: payload.activity === "leave",
    }),
  attackPresence: (warId: string, payload: Record<string, unknown>) =>
    request(`/wars/${encodeURIComponent(warId)}/attack-presence`, {
      method: "PUT", body: JSON.stringify(payload), keepalive: payload.action === "leave",
    }),
  assignReview: (war:string, clan:string, payload:Record<string,string>) =>
    request(`/wars/${encodeURIComponent(war)}/review/${encodeURIComponent(clan)}/assign`, {method:"POST",body:JSON.stringify(payload)}),
  getReviewAssignment: (war:string, clan:string, id:string) =>
    request(`/wars/${encodeURIComponent(war)}/review/${encodeURIComponent(clan)}/assignment/${encodeURIComponent(id)}`, {cache:"no-store"}),
  clanReview: (war: string, clan: string, change?: {event:string; note:string|null}) =>
    request(`/wars/${encodeURIComponent(war)}/review/${encodeURIComponent(clan)}`,
      change ? {method:"PUT", body:JSON.stringify(change)} : {cache:"no-store"}),
  getReplayRematch: (id: string, event: string) =>
    request(`/wars/${encodeURIComponent(id)}/replay-rematch?${new URLSearchParams({event})}`, {credentials:"omit"}),
  getBroadcast: (warId: string) =>
    request(`/wars/${encodeURIComponent(warId)}/broadcast`, { cache: "no-store", credentials: "omit" }),
  warEvents: (warId: string) => new EventSource(`${API_BASE_URL}/wars/${encodeURIComponent(warId)}/events`),
  getWarLobby: () => request("/wars/lobby"),
  searchWar: (warSize = 5) => request("/wars/search", { method: "POST", body: JSON.stringify({ war_size: warSize }) }),
  cancelWarSearch: () => request("/wars/cancel-search", { method: "POST" }),
  getWar: (warId: string) => request(`/wars/${warId}`, { cache: "no-store" }),
  getActiveWar: (clanId: string) => request(`/wars/active/${clanId}`),
  getWarPerformance: () => request("/wars/history?personal=true", { cache: "no-store" }),
  getWarHistory: () => request("/wars/history"),
  resetDemoWar: (warId = "demo_war") => request(`/wars/${warId}/reset-demo`, { method: "POST" }),
  synthesizeTraps: (warId: string, slotPosition = 1) =>
    request(`/wars/${warId}/auto-traps?slot_position=${slotPosition}`, { method: "POST" }),
  setWarReadiness: (warId: string, ready: boolean) =>
    request(`/wars/${encodeURIComponent(warId)}/readiness`, { method: "PUT", body: JSON.stringify({ ready }) }),
  endgame: (warId: string, payload: Record<string, unknown>) =>
    request(`/wars/${encodeURIComponent(warId)}/endgame`, { method: "POST", body: JSON.stringify(payload) }),
  getStrategy: (id: string) => request(`/wars/${encodeURIComponent(id)}/strategy`, { cache: "no-store" }),
  updateStrategy: (id: string, payload: Record<string, unknown>) =>
    request(`/wars/${encodeURIComponent(id)}/strategy`, { method: "PUT", body: JSON.stringify(payload) }),
  chooseSpecialization: (warId: string, role: string, previous: string) =>
    request(`/wars/${encodeURIComponent(warId)}/specialization`, {method:"PUT", body:JSON.stringify({role,previous})}),
  handoff: (id: string, payload: Record<string, unknown>) =>
    request(`/wars/${encodeURIComponent(id)}/handoff`, {method:"PUT", body:JSON.stringify(payload)}),
  updateTargetPlan: (warId: string, payload: Record<string, unknown>) =>
    request(`/wars/${encodeURIComponent(warId)}/target-plan`, { method: "PUT", body: JSON.stringify(payload) }),
  tagTarget: (warId: string, payload: Record<string, unknown>) =>
    request(`/wars/${warId}/tag-target`, { method: "POST", body: JSON.stringify(payload) }),
  createTournament: (clans: string[], name = "Grand Championship") =>
    request("/wars/tournaments/create", { method: "POST", body: JSON.stringify(clans) }),

  // Users & Analytics
  getUserEloHistory: (uid: string) => request(`/users/${uid}/elo-history`),


  // Problems
  listProblems: (difficulty: string | null = null) =>
    request(`/problems${difficulty ? `?difficulty=${difficulty}` : ""}`),
  getProblem: (problemId: string) => request(`/problems/${encodeURIComponent(problemId)}`),
  getPracticeProgress: (problemId?: string) => request(
    `/submissions/practice${problemId ? `?${new URLSearchParams({ problem_id: problemId })}` : ""}`
  ),

  // Submissions
  submitCode: (payload: Record<string, unknown>) =>
    request("/submissions", { method: "POST", body: JSON.stringify(payload) }),
  customRun: (payload: Record<string, unknown>) =>
    request("/submissions/custom-run", { method: "POST", body: JSON.stringify(payload) }),
  profileCode: (payload: Record<string, unknown>) =>
    request("/submissions/profile", { method: "POST", body: JSON.stringify(payload) }),
  getSubmission: (submissionId: string) => request(`/submissions/${submissionId}`),

  // Defense Traps (Preparation Day)
  removeDefenseTrap: (warId: string, slot: number, trapId: string) =>
    request(`/wars/${warId}/defense-traps/${slot}/${encodeURIComponent(trapId)}`, { method: "DELETE" }),
  addDefenseTrap: (warId: string, payload: Record<string, unknown>) =>
    request(`/wars/${warId}/defense-traps`, { method: "POST", body: JSON.stringify(payload) }),

  // Clan Castle Tactical Spells
  castSpell: (warId: string, payload: Record<string, unknown>) =>
    request(`/wars/${warId}/spells`, { method: "POST", body: JSON.stringify(payload) }),

  // Leaderboard
  getCompetitivePlayer: (uid: string) => request(`/leaderboard/users/${encodeURIComponent(uid)}`),
  getCompetitiveClan: (id: string) => request(`/leaderboard/clans/${encodeURIComponent(id)}`),
  getUserLeaderboard: () => request("/leaderboard/users"),
  getClanLeaderboard: () => request("/leaderboard/clans"),
};


// Stream only invalidations. Keep the bearer token out of URLs and access logs.
export async function listenSocial(signal: AbortSignal, refresh: () => void) {
  const token = await sessionToken();
  if (!token) throw new Error("Sign in required");
  const response = await fetch(`${API_BASE_URL}/social/events`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" }, signal,
  });
  if (!response.ok || !response.body) throw new Error("Social stream unavailable");
  const reader = response.body.getReader();
  while (!signal.aborted) {
    const { done } = await reader.read();
    if (done) return;
    refresh();
  }
}
