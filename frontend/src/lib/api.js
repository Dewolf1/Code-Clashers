/**
 * Clash of Codes — API Client
 * Interfaces with FastAPI endpoints at /api.
 */

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api";

async function request(endpoint, options = {}) {
  const url = `${API_BASE_URL}${endpoint}`;
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };

  // Attach mock dev token if no Authorization header provided
  if (!headers.Authorization && typeof window !== "undefined") {
    const token = localStorage.getItem("coc_auth_token") || "dev_warrior_01";
    headers.Authorization = `Bearer ${token}`;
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
    const error = new Error(errorDetail);
    error.status = response.status;
    throw error;
  }

  return response.json();
}

export const api = {
  duel: () => request("/duels"),
  duelAction: payload => request("/duels", { method:"POST", body:JSON.stringify(payload) }),
  social: () => request("/social"),
  socialPlayers: (q) => request(`/social/players?${new URLSearchParams({ q })}`),
  messages: (peer) => request(`/social/messages/${encodeURIComponent(peer)}`),
  socialAction: payload => request("/social", { method:"POST", body:JSON.stringify(payload) }),
  tournaments: () => request("/tournaments"),
  tournamentAction: (id, action) => request(`/tournaments/${encodeURIComponent(id)}/${action}`, {method:"POST"}),
  getSeason: () => request("/season"),
  activatePremium: () => request("/season/premium", { method: "POST" }),
  claimSeason: (id) => request(`/season/claim/${encodeURIComponent(id)}`, { method: "POST" }),
  getShop: () => request("/shop"),
  unlockItem: (id) => request(`/shop/${encodeURIComponent(id)}/unlock`, { method: "POST" }),
  equipItem: (id) => request(`/shop/${encodeURIComponent(id)}/equip`, { method: "POST" }),
  getQuests: () => request("/quests"),
  claimRewards: (reward_ids) => request("/quests/claim", { method: "POST", body: JSON.stringify({ reward_ids }) }),
  // Auth
  getMe: () => request("/auth/me"),
  register: (payload) => request("/auth/register", { method: "POST", body: JSON.stringify(payload) }),

  // Users
  getUser: (uid) => request(`/users/${uid}`),
  updateMe: (payload) => request("/users/me", { method: "PATCH", body: JSON.stringify(payload) }),

  // Clans
  listClans: () => request("/clans"),
  getClan: (clanId) => request(`/clans/${clanId}`),
  createClan: (payload) => request("/clans", { method: "POST", body: JSON.stringify(payload) }),
  joinClan: (clanId) => request(`/clans/${clanId}/join`, { method: "POST" }),
  leaveClan: (clanId) => request(`/clans/${clanId}/leave`, { method: "POST" }),
  generateInviteLink: (clanId) => request(`/clans/${clanId}/invite-link`, { method: "POST" }),
  joinViaInvite: (code) => request(`/clans/join?code=${encodeURIComponent(code)}`),

  // Wars
  warEvents: (warId) => new EventSource(`${API_BASE_URL}/wars/${encodeURIComponent(warId)}/events`),
  getWarLobby: () => request("/wars/lobby"),
  searchWar: (warSize = 5) => request("/wars/search", { method: "POST", body: JSON.stringify({ war_size: warSize }) }),
  cancelWarSearch: () => request("/wars/cancel-search", { method: "POST" }),
  getWar: (warId) => request(`/wars/${warId}`),
  getActiveWar: (clanId) => request(`/wars/active/${clanId}`),
  getWarHistory: () => request("/wars/history"),
  resetDemoWar: (warId = "demo_war") => request(`/wars/${warId}/reset-demo`, { method: "POST" }),
  synthesizeTraps: (warId, slotPosition = 1) =>
    request(`/wars/${warId}/auto-traps?slot_position=${slotPosition}`, { method: "POST" }),
  tagTarget: (warId, payload) =>
    request(`/wars/${warId}/tag-target`, { method: "POST", body: JSON.stringify(payload) }),
  createTournament: (clans, name = "Grand Championship") =>
    request("/wars/tournaments/create", { method: "POST", body: JSON.stringify(clans) }),

  // Users & Analytics
  getUserEloHistory: (uid) => request(`/users/${uid}/elo-history`),


  // Problems
  listProblems: (difficulty = null) =>
    request(`/problems${difficulty ? `?difficulty=${difficulty}` : ""}`),
  getProblem: (problemId) => request(`/problems/${encodeURIComponent(problemId)}`),
  getPracticeProgress: (problemId) => request(
    `/submissions/practice${problemId ? `?${new URLSearchParams({ problem_id: problemId })}` : ""}`
  ),

  // Submissions
  submitCode: (payload) =>
    request("/submissions", { method: "POST", body: JSON.stringify(payload) }),
  customRun: (payload) =>
    request("/submissions/custom-run", { method: "POST", body: JSON.stringify(payload) }),
  profileCode: (payload) =>
    request("/submissions/profile", { method: "POST", body: JSON.stringify(payload) }),
  getSubmission: (submissionId) => request(`/submissions/${submissionId}`),

  // Defense Traps (Preparation Day)
  removeDefenseTrap: (warId, slot, trapId) =>
    request(`/wars/${warId}/defense-traps/${slot}/${encodeURIComponent(trapId)}`, { method: "DELETE" }),
  addDefenseTrap: (warId, payload) =>
    request(`/wars/${warId}/defense-traps`, { method: "POST", body: JSON.stringify(payload) }),

  // Clan Castle Tactical Spells
  castSpell: (warId, payload) =>
    request(`/wars/${warId}/spells`, { method: "POST", body: JSON.stringify(payload) }),

  // Leaderboard
  getCompetitivePlayer: (uid) => request(`/leaderboard/users/${encodeURIComponent(uid)}`),
  getCompetitiveClan: (id) => request(`/leaderboard/clans/${encodeURIComponent(id)}`),
  getUserLeaderboard: () => request("/leaderboard/users"),
  getClanLeaderboard: () => request("/leaderboard/clans"),
};


// Stream only invalidations. Keep the bearer token out of URLs and access logs.
export async function listenSocial(signal, refresh) {
  const token = localStorage.getItem("coc_auth_token") || "dev_warrior_01";
  const response = await fetch(`${API_BASE_URL}/social/events`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" }, signal,
  });
  if (!response.ok) throw new Error("Social stream unavailable");
  const reader = response.body.getReader();
  while (!signal.aborted) {
    const { done } = await reader.read();
    if (done) return;
    refresh();
  }
}
