import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import WarRoom from "@/app/wars/[warId]/WarRoomClientView";
import { sounds } from "@/lib/sounds";
import { api } from "@/lib/api";
import { battleMapUrl } from "@/lib/battle";

let search = "";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(search) }));
vi.mock("@/context/UserContext", () => ({ useUser: () => ({ refreshUser: vi.fn() }) }));
vi.mock("@/components/WarChatHUD", () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  search = "";
  vi.restoreAllMocks();
});

it("highlights live activity without moving the selection and disables spent attacks", async () => {
  const war = {
    war_id: "winter", war_size: 5, status: "battle", clan_a_id: "ember", clan_b_id: "river",
    clan_a_name: "Ember", clan_b_name: "River", attacks_per_member: 2, attacks: [], spells: [],
    problems: [
      { assigned_to_clan: "ember", slot_position: 1, title: "Gate", defense_traps: [] },
      { assigned_to_clan: "river", slot_position: 2, title: "Keep", problem_id: "keep", defense_traps: [] },
      { assigned_to_clan: "river", slot_position: 3, title: "Tower", problem_id: "tower", defense_traps: [] },
    ],
  };
  const stream = { close: vi.fn() };
  vi.spyOn(api, "warEvents").mockReturnValue(stream);
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "ash", clan_id: "ember" });
  const load = vi.spyOn(api, "getWar").mockResolvedValue(war);

  render(<WarRoom warId="winter" />);
  const bar = within(await screen.findByRole("region", { name: "Battle Day attack controls" }));
  bar.getByText("Base 2 · Keep");
  bar.getByText("2 attacks left");
  expect(bar.getByRole("link", { name: "Prepare attack" }).getAttribute("href")).toBe("/problems/keep?warId=winter&target=b-2");

  const focus = screen.getByRole("button", { name: "Focus mode" });
  fireEvent.click(focus);
  expect(localStorage.getItem("coc:battle-focus")).toBe("on");
  const panels = screen.getByRole("button", { name: "Show support panels" });
  fireEvent.click(panels);
  expect(panels.getAttribute("aria-expanded")).toBe("true");

  const openingAttacks = [
    { submission_id: "opening", attacker_uid: "mate", attacker_name: "Mate", attacker_clan_id: "ember",
      target_position: 2, stars_earned: 1, destruction_pct: 40 },
    { submission_id: "improvement", attacker_uid: "mate", attacker_name: "Mate", attacker_clan_id: "ember",
      target_position: 2, stars_earned: 1, destruction_pct: 60 },
    { submission_id: "repeat", attacker_uid: "mate", attacker_name: "Mate", attacker_clan_id: "ember",
      target_position: 2, stars_earned: 1, destruction_pct: 50 },
  ];
  load.mockResolvedValue({ ...war, attacks: openingAttacks,
    spells: [{ spell_id: "wall", spell_type: "defensive_wall", cast_by_clan: "ember", target_slot: 1 }] });
  fireEvent.click(screen.getByRole("button", { name: "Refresh battlefield" }));
  await screen.findByText("+20 pts base destruction");
  screen.getByText("+1 star to clan score · +40 pts base destruction");
  screen.getByText("No score change");
  expect(screen.getByRole("button", { name: /Base 2, Keep/ }).dataset.recent).toBe("true");
  expect(screen.getByRole("button", { name: /Base 1, Gate/ }).dataset.recent).toBe("true");
  expect(screen.getByRole("button", { name: /Base 2, Keep/ }).getAttribute("aria-pressed")).toBe("true");

  fireEvent.click(screen.getByRole("button", { name: /Base 1, Gate/ }));
  bar.getByText("Base 1 · Gate");
  expect(bar.getByRole("button", { name: "Prepare attack" }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: /Base 3, Tower/ }));
  expect(bar.getByRole("link", { name: "Prepare attack" }).getAttribute("href")).toBe("/problems/tower?warId=winter&target=b-3");

  const attacks = [1, 2].map((id) => ({
    submission_id: `attack-${id}`, attacker_uid: "ash", attacker_clan_id: "ember",
    target_position: 3, stars_earned: 1, destruction_pct: 40,
  }));
  load.mockResolvedValue({ ...war, attacks });
  fireEvent.click(screen.getByRole("button", { name: "Refresh battlefield" }));
  await bar.findByText("0 attacks left");
  expect(bar.getByRole("button", { name: "Prepare attack" }).disabled).toBe(true);

  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage blocked"); });
  fireEvent.click(focus);
  expect(focus.getAttribute("aria-pressed")).toBe("false");
  expect(bar.getByRole("button", { name: "Prepare attack" }).disabled).toBe(true);
  localStorage.removeItem("coc:battle-focus");

  load.mockResolvedValue({ ...war, status: "ended" });
  fireEvent.click(screen.getByRole("button", { name: "Refresh battlefield" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "Battle Day attack controls" })).toBeNull());
});

it.each([
  ["winning", "+1 star added", "+20 pts to 80%"],
  ["repeat", "0 stars added", "Unchanged"],
])("returns to the recorded base and debriefs the %s attack", async (reportId, score, destruction) => {
  const warId = "winter";
  const war = {
    war_id: warId, war_size: 5, status: "battle", clan_a_id: "ember", clan_b_id: "river",
    clan_a_name: "Ember", clan_b_name: "River", spells: [],
    problems: [
      { assigned_to_clan: "river", slot_position: 1, title: "Gate", defense_traps: [] },
      { assigned_to_clan: "river", slot_position: 2, title: "Keep", defense_traps: [] },
    ],
    attacks: [
      ["first", 1, 60], ["winning", 2, 80], ["repeat", 2, 70], ["later", 3, 100],
    ].map(([submission_id, stars_earned, destruction_pct]) => ({
      submission_id, stars_earned, destruction_pct, target_position: 2,
      attacker_clan_id: "ember", attacker_uid: "ash", attacker_name: "Ash",
    })),
  };
  search = new URL(battleMapUrl(warId, "b-2", reportId), window.location.origin).search;
  vi.spyOn(api, "getWar").mockResolvedValue(war);
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "ash", clan_id: "ember" });
  vi.spyOn(api, "warEvents").mockReturnValue({ close: vi.fn() });

  render(<WarRoom warId={warId} />);
  const debrief = within(await screen.findByRole("status", { name: "Base 2 · Keep" }));
  debrief.getByText(reportId === "winning" ? "2/3 stars · 80% destruction" : "2/3 stars · 70% destruction");
  debrief.getByText(score);
  debrief.getByText(destruction);
  if (reportId === "repeat") debrief.getByText("An earlier attack still holds the base’s best result.");

  expect(screen.getByRole("button", { name: /Base 2, Keep/ }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: /Base 1, Gate/ }));
  expect(screen.getByRole("button", { name: /Base 1, Gate/ }).getAttribute("aria-pressed")).toBe("true");
});

it("emphasizes tactical matches while keeping every base visible and the target selected", async () => {
  const war = {
    war_id: "winter", war_size: 5, status: "battle", clan_a_id: "ember", clan_b_id: "river",
    clan_a_name: "Ember", clan_b_name: "River",
    problems: [
      { assigned_to_clan: "ember", slot_position: 1, title: "Gate", defense_traps: [] },
      { assigned_to_clan: "river", slot_position: 1, title: "Keep", defense_traps: [], assigned_warrior_uid: "ash" },
      { assigned_to_clan: "river", slot_position: 2, title: "Tower", defense_traps: [] },
    ],
    attacks: [{ attacker_uid: "mate", attacker_clan_id: "ember", target_position: 2, stars_earned: 3, destruction_pct: 100 }],
    spells: [
      { spell_id: "wall", cast_by_clan: "ember", target_slot: 1, spell_type: "defensive_wall" },
      { spell_id: "recon", cast_by_clan: "ember", target_slot: 1, spell_type: "recon" },
    ],
  };
  vi.spyOn(api, "getWar").mockResolvedValue(war);
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "ash", clan_id: "ember" });
  vi.spyOn(api, "warEvents").mockReturnValue({ close: vi.fn() });
  render(<WarRoom warId="winter" />);

  const filters = within(await screen.findByRole("group", { name: "Tactical map filters" }));
  await filters.findByRole("button", { name: "My assigned targets" });
  const allied = within(screen.getByRole("region", { name: "Allied territory" }));
  const enemy = within(screen.getByRole("region", { name: "Enemy territory" }));
  const gate = allied.getByRole("button", { name: /Gate/ });
  const keep = enemy.getByRole("button", { name: /Keep/ });
  const tower = enemy.getByRole("button", { name: /Tower/ });
  fireEvent.click(tower);

  for (const [label, matches] of [
    ["Stars available", [gate, keep]],
    ["My assigned targets", [keep]],
    ["Active spells", [gate]],
  ]) {
    const button = filters.getByRole("button", { name: label });
    fireEvent.click(button);
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect([gate, keep, tower].filter((base) => base.dataset.filterMatch === "true")).toEqual(matches);
    expect(allied.getAllByRole("button")).toHaveLength(1);
    expect(enemy.getAllByRole("button")).toHaveLength(2);
    expect(tower.getAttribute("aria-pressed")).toBe("true");
  }
  fireEvent.click(filters.getByRole("button", { name: "All bases" }));
  expect([gate, keep, tower].every((base) => base.dataset.filterMatch === undefined)).toBe(true);
});

it("explains when a tactical map filter matches no bases and clears on All bases", async () => {
  const war = {
    war_id: "quiet", war_size: 5, status: "battle", clan_a_id: "ember", clan_b_id: "river",
    clan_a_name: "Ember", clan_b_name: "River",
    problems: [
      { assigned_to_clan: "ember", slot_position: 1, title: "Gate", defense_traps: [] },
      { assigned_to_clan: "river", slot_position: 1, title: "Keep", defense_traps: [] },
    ],
    attacks: [],
    spells: [],
  };
  vi.spyOn(api, "getWar").mockResolvedValue(war);
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "ash", clan_id: "ember" });
  vi.spyOn(api, "warEvents").mockReturnValue({ close: vi.fn() });
  render(<WarRoom warId="quiet" />);

  const filters = within(await screen.findByRole("group", { name: "Tactical map filters" }));
  await filters.findByRole("button", { name: "My assigned targets" });
  const keyboard = userEvent.setup();
  const toggle = screen.getByRole("button", {name:"List view"});
  toggle.focus();
  await keyboard.keyboard("{Enter}");
  expect(document.activeElement).toBe(toggle);
  expect(screen.getAllByRole("listitem").length).toBeGreaterThanOrEqual(2);
  const gate = screen.getByRole("button", { name: /Gate/ });
  const keep = screen.getByRole("button", { name: /Base 1, Keep/ });
  gate.focus();
  await keyboard.keyboard("{ArrowRight}");
  expect(document.activeElement).toBe(keep);
  await keyboard.keyboard("{Enter}");
  expect(keep.getAttribute("aria-pressed")).toBe("true");

  for (const label of ["My assigned targets", "Active spells"]) {
    fireEvent.click(filters.getByRole("button", { name: label }));
    expect(screen.getByText(`No bases match ${label}.`).getAttribute("role")).toBe("status");
    expect([gate, keep].every((base) => base.dataset.filterMatch === "false")).toBe(true);
    expect(keep.getAttribute("aria-pressed")).toBe("true");
  }

  fireEvent.click(gate);
  expect(gate.getAttribute("aria-pressed")).toBe("true");

  fireEvent.click(filters.getByRole("button", { name: "All bases" }));
  expect(screen.queryByText(/No bases match/)).toBeNull();
  expect([gate, keep].every((base) => base.dataset.filterMatch === undefined)).toBe(true);
});

it.each([false,true])("keeps spectator inspections public across perspectives (list view %s)", async listView => {
  const war = {
    war_id: "winter", war_size: 5, status: "battle", clan_a_id: "ember", clan_b_id: "river",
    clan_a_name: "Ember", clan_b_name: "River", attacks: [],
    problems: [
      { assigned_to_clan: "ember", slot_position: 1, title: "Gate", defense_traps: [] },
      { assigned_to_clan: "river", slot_position: 1, title: "Keep", defense_traps: [],
        tag: "Private assignment", assigned_warrior_uid: "ash" },
    ],
    spells: [
      { spell_id: "rage", cast_by_clan: "ember", target_slot: 1, spell_type: "rage" },
      { spell_id: "wall", cast_by_clan: "river", target_slot: 1, spell_type: "defensive_wall" },
      { spell_id: "freeze", cast_by_clan: "river", target_slot: 1, spell_type: "freeze" },
      { spell_id: "recon", cast_by_clan: "ember", target_slot: 1, spell_type: "recon",
        effect_summary: "Private recon details" },
    ],
  };
  const load = vi.spyOn(api, "getWar").mockResolvedValue(war);
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "observer", clan_id: "elsewhere" });
  vi.spyOn(api, "warEvents").mockReturnValue({ close: vi.fn() });
  render(<WarRoom warId="winter" />);

  const controls = within(await screen.findByRole("group", { name: "Spectator perspective" }));
  if (listView) fireEvent.click(screen.getByRole("button", {name:"List view"}));
  screen.getByRole("region", { name: "Allied territory · Ember" });
  fireEvent.click(screen.getByRole("button", { name: /Base 1, Keep/ }));
  const selected = within(screen.getByRole("region", { name: "Selected base" }));
  selected.getByText(/Enemy base/);
  const effects = within(selected.getByRole("region", { name: "Public spell effects" }));
  effects.getByText("Rage · Ember");
  effects.getByText("Defensive Wall · River");
  expect(effects.queryByText(/Freeze|Recon/)).toBeNull();

  fireEvent.click(controls.getByRole("button", { name: "View as River" }));
  expect(controls.getByRole("button", { name: "View as River" }).getAttribute("aria-pressed")).toBe("true");
  screen.getByRole("region", { name: "Enemy territory · Ember" });
  selected.getByText(/Allied base/);
  selected.getByRole("heading", { name: "Keep" });
  expect(screen.queryByText(/Private assignment/)).toBeNull();
  expect(screen.queryByRole("link", { name: "Prepare attack" })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Cast / })).toBeNull();

  load.mockResolvedValue({ ...war, status: "ended" });
  fireEvent.click(screen.getByRole("button", { name: "Refresh battlefield" }));
  await screen.findByText("Final log");
  expect(screen.queryByText(/Recon/)).toBeNull();
});

it("tracks the selected base’s scoring attempt and unlocks its dated replay links at war end", async () => {
  const war = {
    war_id: "winter", war_size: 5, status: "battle", clan_a_id: "ember", clan_b_id: "river",
    clan_a_name: "Ember", clan_b_name: "River", spells: [],
    problems: [
      { assigned_to_clan: "ember", slot_position: 1, title: "Gate", defense_traps: [] },
      { assigned_to_clan: "river", slot_position: 1, title: "Keep", defense_traps: [] },
    ],
    attacks: [
      ["river", "Other", 3, 100, "opposite"],
      ["ember", "Ash", 1, 80, "first"],
      ["ember", "Flint", 2, 90, "best/attack"],
      ["ember", "Coal", 2, 90, null],
    ].map(([clan, name, stars, destruction, id]) => ({
      attacker_clan_id: clan, attacker_name: name, attacker_uid: name, target_position: 1,
      stars_earned: stars, destruction_pct: destruction, submission_id: id,
      submitted_at: id ? "2026-08-01T12:01:00Z" : null,
    })),
  };
  const load = vi.spyOn(api, "getWar").mockResolvedValue(war);
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "ash", clan_id: "ember" });
  vi.spyOn(api, "warEvents").mockReturnValue({ close: vi.fn() });
  render(<WarRoom warId="winter" />);
  fireEvent.click(await screen.findByRole("button", { name: /Base 1, Keep/ }));
  const history = within(screen.getByRole("region", { name: "Base attack history" }));
  const rows = history.getAllByRole("listitem");
  expect(rows).toHaveLength(3);
  within(rows[1]).getByText("2. Flint");
  within(rows[1]).getByText("2/3 stars · 90% destruction");
  expect(history.getByText("Counts toward clan score").closest("li")).toBe(rows[1]);
  expect(history.queryByRole("link")).toBeNull();
  load.mockResolvedValue({ ...war, status: "ended" });
  fireEvent.click(screen.getByRole("button", { name: "Refresh battlefield" }));
  const link = await history.findByRole("link", { name: "Replay attack 2 by Flint" });
  expect(link.getAttribute("href")).toBe("/wars/winter/replay?event=best%2Fattack");
  expect(history.getAllByRole("link", {name:/Replay attack/})).toHaveLength(2);
  expect(history.getByRole("link", {name:"Follow this base in replay"}).getAttribute("href")).toBe("/wars/winter/replay?base=b-1");
  fireEvent.click(screen.getByRole("button", { name: /Base 1, Gate/ }));
  expect(history.getAllByRole("listitem")).toHaveLength(1);
  history.getByText("1. Other");
});

it("updates the clan attack total and lists available warriors with their assignments", async () => {
  const hit = (uid) => ({ attacker_uid: uid, attacker_clan_id: "ember", target_position: 1,
    stars_earned: 0, destruction_pct: 0 });
  const war = {
    war_id: "winter", status: "battle", war_size: 5, attacks_per_member: 2,
    clan_a_id: "ember", clan_b_id: "river", clan_a_name: "Ember", clan_b_name: "River",
    attacks: [hit("ash"), hit("coal"), hit("coal")], spells: [],
    problems: [{ assigned_to_clan: "river", slot_position: 1, title: "Gate", defense_traps: [], assigned_warrior_uid: "ash" }],
  };
  const load = vi.spyOn(api, "getWar").mockResolvedValue(war);
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "ash", clan_id: "ember" });
  vi.spyOn(api, "warEvents").mockReturnValue({ close: vi.fn() });
  vi.spyOn(api, "getWarLobby").mockResolvedValue({ war, roster: [
    { uid: "ash", name: "Ash" }, { uid: "coal", name: "Coal" }, { uid: "sky", name: "Sky" },
  ] });
  render(<WarRoom warId="winter" />);
  const panel = within(await screen.findByRole("region", { name: "Clan attacks remaining" }));
  await panel.findByText("3 attacks left");
  const ash = within(panel.getByText("Ash").closest("li"));
  ash.getByText("1 attack left");
  fireEvent.click(ash.getByRole("button", { name: "Base 1 · Gate" }));
  within(panel.getByText("Sky").closest("li")).getByText("No assigned target");
  expect(panel.queryByText("Coal")).toBeNull();

  load.mockResolvedValue({ ...war, attacks: [...war.attacks, hit("ash"), hit("sky"), hit("sky")] });
  fireEvent.click(screen.getByRole("button", { name: "Refresh battlefield" }));
  await panel.findByText("0 attacks left");
  panel.getByText("Every warrior has used their attacks.");
});

it.each(["network", "stream"])("summarizes a %s reconnect and reveals the first missed action beyond the filtered feed", async (connection) => {
  const war = { war_id: "winter", status: "battle", war_size: 5, clan_a_id: "ember", clan_b_id: "river",
    clan_a_name: "Ember", clan_b_name: "River", attacks: [], spells: [], problems: [], clan_a_stars: 2 };
  const load = vi.spyOn(api, "getWar").mockResolvedValue(war);
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "observer" });
  const stream = { close: vi.fn() };
  vi.spyOn(api, "warEvents").mockReturnValue(stream);
  render(<WarRoom warId="winter" />);
  const feed = within(await screen.findByRole("region", { name: "Battle Feed" }));
  expect(feed.queryByText("While you were away")).toBeNull();
  fireEvent.click(feed.getByRole("button", { name: "Attacks" }));
  if (connection === "stream") act(() => stream.onerror());
  else fireEvent(window, new Event("offline"));
  load.mockResolvedValue({ ...war, clan_a_stars: 3, clan_a_destruction: 10,
    attacks: Array.from({ length: 21 }, (_, index) => ({
      submission_id: `hit-${index}`, attacker_uid: "ash", attacker_clan_id: "ember",
      target_position: 1, stars_earned: 1, destruction_pct: 50, submitted_at: "2026-12-15T12:02:00Z",
    })),
    spells: [
      { spell_id: "scan", spell_type: "recon", cast_by_clan: "ember", created_at: "2026-12-15T11:59:00Z" },
      { spell_id: "wall/one", spell_type: "defensive_wall", cast_by_clan: "river", created_at: "2026-12-15T12:01:00Z" },
    ],
  });
  if (connection === "stream") {
    fireEvent.click(screen.getByRole("button", { name: "Refresh battlefield" }));
    await feed.findAllByText("ash");
    expect(feed.queryByText("While you were away")).toBeNull();
    act(() => stream.onopen());
  } else {
    fireEvent(window, new Event("online"));
  }
  const notice = within(await feed.findByRole("region", { name: "While you were away" }));
  notice.getByText("21 attacks · 1 spell · Ember +1 star, +10 pts destruction");
  const link = notice.getByRole("link", { name: "First missed action" });
  fireEvent.click(link);
  expect(document.activeElement.id).toBe("feed-spell:wall/one");
  expect(decodeURIComponent(link.hash.slice(1))).toBe(document.activeElement.id);
  fireEvent.click(notice.getByRole("button", { name: "Dismiss" }));
  expect(feed.queryByText("While you were away")).toBeNull();
});

it("projects only newly earned stars and keeps the live scoreboard unchanged", async () => {
  const war = {
    war_id: "winter", war_size: 5, status: "battle", clan_a_id: "ember", clan_b_id: "river",
    clan_a_name: "Ember", clan_b_name: "River", clan_a_stars: 11, clan_b_stars: 12,
    problems: [
      { assigned_to_clan: "ember", slot_position: 1, title: "Gate", defense_traps: [] },
      { assigned_to_clan: "river", slot_position: 1, title: "Keep", defense_traps: [] },
    ],
    attacks: [{ attacker_uid: "ash", attacker_clan_id: "ember", target_position: 1, stars_earned: 2, destruction_pct: 100 }],
    spells: [],
  };
  vi.spyOn(api, "getWar").mockResolvedValue(war);
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "ash", clan_id: "ember" });
  vi.spyOn(api, "warEvents").mockReturnValue({ close: vi.fn() });

  render(<WarRoom warId="winter" />);
  const panel = () => within(screen.getByRole("region", { name: "Score preview" }));
  await screen.findByText("Ember 12 · River 12");
  panel().getByText(/Higher clan destruction breaks the tie/);
  for (const name of ["0 stars", "1 star", "2 stars"]) {
    fireEvent.click(panel().getByRole("button", { name }));
    panel().getByText("Ember 11 · River 12");
    panel().getByText("+0 stars to Ember. Ember would trail by 1.");
  }
  fireEvent.click(screen.getByRole("button", { name: /Base 1, Gate/ }));
  panel().getByText("River 15 · Ember 11");
  panel().getByText("+3 stars to River. River would lead by 4.");
  const live = within(screen.getByRole("region", { name: "War score" }));
  live.getByText("11");
  live.getByText("12");
});

it("times active attacks by territory and warns on both attack controls until expiry", async () => {
  const now = Date.now() / 1000;
  const war = {
    war_id: "winter", war_size: 5, status: "battle", clan_a_id: "ember", clan_b_id: "river",
    clan_a_name: "Ember", clan_b_name: "River", attacks: [], spells: [],
    problems: [
      { assigned_to_clan: "ember", slot_position: 1, title: "Gate", defense_traps: [] },
      { assigned_to_clan: "river", slot_position: 1, title: "Keep", defense_traps: [] },
    ],
    active_attacks: [{ attacker_clan_id: "ember", attacker_name: "Ash", attacker_uid: "ash",
      target_position: 1, started_at: now - 65, expires_at: now + 2 }],
  };
  vi.spyOn(api, "getWar").mockResolvedValue(war);
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "mate", clan_id: "ember" });
  vi.spyOn(api, "warEvents").mockReturnValue({ close: vi.fn() });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<WarRoom warId="winter" />);
  await screen.findByRole("button", { name: /Keep.*Under attack · Ash · 1:05/ });
  expect(screen.queryByRole("button", { name: /Gate.*Under attack/ })).toBeNull();
  for (const link of screen.getAllByRole("link", { name: "Prepare attack" })) {
    expect(fireEvent.click(link)).toBe(false);
  }
  expect(confirm).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(screen.queryByText(/Under attack · Ash/)).toBeNull(), { timeout: 3500 });
  expect(screen.queryAllByText(/Already attacking/)).toHaveLength(0);
});

it("lets a leader issue an order and reassign only enemy bases during battle", async () => {
  const target = { assigned_to_clan: "river", slot_position: 1, title: "Keep", defense_traps: [] };
  const war = {
    war_id: "winter", war_size: 5, status: "battle", clan_a_id: "ember", clan_b_id: "river",
    clan_a_name: "Ember", clan_b_name: "River", attacks: [], spells: [],
    problems: [{ ...target, assigned_to_clan: "ember", title: "Gate" }, target],
  };
  const load = vi.spyOn(api, "getWar").mockResolvedValue(war);
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "ash", clan_id: "ember", clan_role: "leader" });
  vi.spyOn(api, "getWarLobby").mockResolvedValue({ war, roster: [{ uid: "mate", name: "Mate" }] });
  vi.spyOn(api, "warEvents").mockReturnValue({ close: vi.fn() });
  const save = vi.spyOn(api, "tagTarget").mockResolvedValue({});
  render(<WarRoom warId="winter" />);
  await screen.findByRole("option", { name: "Mate" });
  fireEvent.click(screen.getByRole("button", { name: "Hold" }));
  fireEvent.change(screen.getByLabelText("Assigned warrior"), { target: { value: "mate" } });
  load.mockResolvedValue({ ...war, problems: [war.problems[0], {
    ...target, battle_order: "Hold", tag: "Mate", assigned_warrior_uid: "mate",
  }] });
  fireEvent.click(screen.getByRole("button", { name: "Send orders" }));
  expect(save).toHaveBeenCalledWith("winter", { slot_position: 1, battle_order: "Hold", assigned_to: "mate" });
  await screen.findByRole("button", { name: /Keep.*Hold.*Assigned to Mate/ });
  fireEvent.click(screen.getByRole("button", { name: /Base 1, Gate/ }));
  expect(screen.queryByRole("form", { name: "Battle orders" })).toBeNull();
});

it("celebrates fresh leads, animates only new stars, and keeps damage after weaker hits", async () => {
  const opening = { submission_id: "one", attacker_uid: "ash", attacker_clan_id: "ember",
    target_position: 1, stars_earned: 1, destruction_pct: 40 };
  const war = {
    war_id: "winter", war_size: 5, status: "battle", clan_a_id: "ember", clan_b_id: "river",
    clan_a_name: "Ember", clan_b_name: "River", clan_a_stars: 1, clan_b_stars: 1,
    clan_a_destruction: 8, clan_b_destruction: 12, attacks: [opening], spells: [],
    problems: [{ assigned_to_clan: "river", slot_position: 1, title: "Keep", defense_traps: [] }],
  };
  const cue = vi.spyOn(sounds, "playBattleCue").mockImplementation(() => {});
  const load = vi.spyOn(api, "getWar").mockResolvedValue(war);
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "observer" });
  vi.spyOn(api, "warEvents").mockReturnValue({ close: vi.fn() });
  render(<WarRoom warId="winter" />);
  const keep = await screen.findByRole("button", { name: /Base 1, Keep/ });
  expect(keep.querySelector("[data-damage]").dataset.damage).toBe("cracked");
  expect(cue).not.toHaveBeenCalled();

  async function refresh(snapshot) {
    load.mockResolvedValue(snapshot);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Refresh battlefield" })); });
  }
  const improved = { ...war, clan_a_destruction: 16, attacks: [
    opening, { ...opening, submission_id: "two", destruction_pct: 80 },
  ] };
  await refresh(improved);
  screen.getByText("Ember takes the lead");
  screen.getByText("Destruction tiebreak · 16%");
  expect(cue).toHaveBeenCalledWith("lead");
  expect(keep.querySelector("[data-damage]").dataset.damage).toBe("burning");
  expect(keep.querySelector(".animate-star-slam")).toBeNull();
  await refresh(improved);
  expect(cue).toHaveBeenCalledTimes(1);

  const cleared = { ...improved, clan_a_stars: 3, clan_a_destruction: 20, attacks: [
    ...improved.attacks, { ...opening, submission_id: "three", stars_earned: 3, destruction_pct: 100 },
  ] };
  await refresh(cleared);
  expect(screen.queryByText("Ember takes the lead")).toBeNull();
  expect(keep.querySelectorAll(".animate-star-slam")).toHaveLength(2);
  expect(cue).toHaveBeenLastCalledWith("stars", 2);
  await refresh({ ...cleared, attacks: [...cleared.attacks, { ...opening, submission_id: "four" }] });
  expect(keep.querySelector("[data-damage]").dataset.damage).toBe("ruined");
  expect(cue).toHaveBeenCalledTimes(2);
});

it("recommends the stars needed to take the lead and updates without moving the selection", async () => {
  const war = {
    war_id: "winter", war_size: 5, status: "battle", clan_a_id: "ember", clan_b_id: "river",
    clan_a_name: "Ember", clan_b_name: "River", clan_a_stars: 5, clan_b_stars: 4,
    problems: ["Gate", "Keep", "Tower"].map((title, index) => ({
      title, slot_position: index + 1, assigned_to_clan: "ember", defense_traps: [],
      difficulty: ["easy", "medium", "hard"][index],
    })),
    attacks: [2, 1].map((stars, index) => ({
      attacker_uid: "mate", attacker_clan_id: "river", target_position: index + 1,
      stars_earned: stars, destruction_pct: 90, submission_id: String(index),
    })),
    spells: [],
  };
  const load = vi.spyOn(api, "getWar").mockResolvedValue(war);
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "ash", clan_id: "river" });
  vi.spyOn(api, "warEvents").mockReturnValue({ close: vi.fn() });
  render(<WarRoom warId="winter" />);
  const panel = within(await screen.findByRole("region", { name: "Recommended targets" }));
  const [first, second] = panel.getAllByRole("button");
  within(first).getByText("Keep");
  within(first).getByText("Earn 3 stars here to take the lead");
  within(second).getByText("Tower");
  within(second).getByText("Earn 2 stars here to take the lead");
  fireEvent.click(first);
  expect(document.activeElement.id).toBe("selected-war-base");
  const selected = screen.getByRole("button", { name: /Base 2, Keep/ });
  expect(selected.getAttribute("aria-pressed")).toBe("true");

  const attempt = { ...war.attacks[0], attacker_uid: "ash", submission_id: "spent" };
  load.mockResolvedValue({ ...war, attacks: [...war.attacks, attempt] });
  fireEvent.click(screen.getByRole("button", { name: "Refresh battlefield" }));
  await panel.findByText("Recommended final attack");
  expect(panel.getAllByRole("button")).toHaveLength(1);
  panel.getByText("Tower");
  expect(selected.getAttribute("aria-pressed")).toBe("true");
  load.mockResolvedValue({ ...war, attacks: [...war.attacks, attempt, { ...attempt, submission_id: "last" }] });
  fireEvent.click(screen.getByRole("button", { name: "Refresh battlefield" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "Recommended targets" })).toBeNull());
});

it("preserves mobile inspection across reconnects and returns focus after dismissal", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  try {
    const war = {
      war_id: "winter", war_size: 5, status: "battle", clan_a_id: "ember", clan_b_id: "river",
      clan_a_name: "Ember", clan_b_name: "River", attacks: [], spells: [],
      problems: ["Gate", "Tower"].map((title, i) => ({
        assigned_to_clan: "river", slot_position: i + 1, title, defense_traps: [],
      })),
    };
    const load = vi.spyOn(api, "getWar").mockResolvedValue(war);
    vi.spyOn(api, "getMe").mockResolvedValue({ uid: "ash", clan_id: "ember" });
    vi.spyOn(api, "warEvents").mockReturnValue({ close: vi.fn() });
    render(<WarRoom warId="winter" />);
    const tower = await screen.findByRole("button", { name: /Base 2, Tower/ });
    tower.focus();
    fireEvent.click(tower);
    const sheet = screen.getByRole("region", { name: "Selected base" });
    expect(document.activeElement).toBe(sheet);
    fireEvent.click(within(sheet).getByRole("button", { name: "Collapse base details" }));
    expect(sheet.dataset.sheet).toBe("collapsed");
    fireEvent(window, new Event("offline"));
    const calls = load.mock.calls.length;
    fireEvent(window, new Event("online"));
    await waitFor(() => expect(load.mock.calls.length).toBeGreaterThan(calls));
    expect(tower.getAttribute("aria-pressed")).toBe("true");
    expect(sheet.dataset.sheet).toBe("collapsed");
    fireEvent.click(within(sheet).getByRole("button", { name: "Inspect · Tower" }));
    expect(sheet.dataset.sheet).toBe("expanded");
    fireEvent.keyDown(sheet, { key: "Escape" });
    expect(sheet.dataset.sheet).toBe("closed");
    expect(document.activeElement).toBe(tower);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("refreshes contested reservations and only offers replies to the current assignee", async () => {
  const base = { assigned_to_clan: "river", slot_position: 1, title: "Signal Hill", defense_traps: [] };
  const war = {
    war_id: "winter", status: "battle", clan_a_id: "ember", clan_b_id: "river",
    clan_a_name: "Ember", clan_b_name: "River", attacks: [], spells: [], problems: [base],
  };
  vi.spyOn(api, "getMe").mockResolvedValue({ uid: "ash", clan_id: "ember" });
  vi.spyOn(api, "warEvents").mockReturnValue({ close: vi.fn() });
  const load = vi.spyOn(api, "getWar").mockResolvedValue(war);
  const update = vi.spyOn(api, "updateTargetPlan").mockRejectedValueOnce(new Error("Target changed"));
  render(<WarRoom warId="winter" />);
  const reserve = await screen.findByRole("button", { name: "Reserve for 5 min" });
  const reservation = { uid: "mate", name: "Mate", expires_at: Date.now() / 1000 + 300 };
  load.mockResolvedValue({ ...war, problems: [{ ...base, reservation, plan_version: 1 }] });
  fireEvent.click(reserve);
  expect(update).toHaveBeenCalledWith("winter", {
    action: "reserve", territory: "river", slot_position: 1, version: 0,
  });
  await screen.findByRole("button", { name: /Base 1, Signal Hill.*Reserved by Mate/ });
  const plan = within(screen.getByRole("region", { name: "Target plan" }));
  plan.getByText(/Reserved by Mate · \d:\d\d/);
  expect(plan.queryByRole("button", { name: "Release reservation" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Recommended targets" })).toBeNull();
  const assigned = { ...base, tag: "Ash", assigned_warrior_uid: "ash", assignment_status: "pending", plan_version: 2 };
  load.mockResolvedValue({ ...war, problems: [assigned] });
  fireEvent.click(screen.getByRole("button", { name: "Refresh battlefield" }));
  const accept = await screen.findByRole("button", { name: "Accept assignment" });
  update.mockResolvedValue({ success: true });
  load.mockResolvedValue({ ...war, problems: [{ ...assigned, assignment_status: "accepted", plan_version: 3 }] });
  fireEvent.click(accept);
  expect(update).toHaveBeenLastCalledWith("winter", {
    action: "accept", territory: "river", slot_position: 1, version: 2,
  });
  await screen.findByRole("button", { name: /Signal Hill.*Assignment accepted/ });
  expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
});

it("briefs a warrior on transition and follows revised orders until dismissed", async () => {
  const base = {assigned_to_clan:"b", slot_position:1, title:"Gate", defense_traps:[]};
  const war = {war_id:"brief", clan_a_id:"a", clan_b_id:"b", clan_a_name:"Ash", clan_b_name:"Ice",
    status:"preparation", problems:[base], spells:[], attacks:[], war_size:5};
  vi.spyOn(api,"getMe").mockResolvedValue({uid:"scout", clan_id:"a"});
  vi.spyOn(api,"warEvents").mockReturnValue({close:vi.fn()});
  const load = vi.spyOn(api,"getWar").mockResolvedValue(war);
  const room = render(<WarRoom warId="brief" />);
  const refresh = await screen.findByRole("button",{name:"Refresh battlefield"});
  expect(screen.queryByLabelText("Battle Day briefing")).toBeNull();
  const battle = {...war,status:"battle",opening_briefing:{uid:"scout"}};
  load.mockResolvedValue(battle);
  fireEvent.click(refresh);
  const briefing = within(await screen.findByLabelText("Battle Day briefing"));
  briefing.getByText("Awaiting a target assignment");
  briefing.getByText(/No role recorded/);
  load.mockResolvedValue({...battle,opening_briefing:{uid:"scout",plan_name:"East gate"},
    problems:[base,{...base,slot_position:2,title:"Keep",assigned_warrior_uid:"scout"}]});
  fireEvent.click(refresh);
  await briefing.findByText(/East gate/);
  fireEvent.click(briefing.getByRole("button",{name:"Inspect first target"}));
  within(screen.getByLabelText("Selected base")).getByRole("heading",{name:"Keep"});
  fireEvent.click(briefing.getByRole("button",{name:"Dismiss briefing"}));
  room.unmount();
  const revisit = render(<WarRoom warId="brief" />);
  await screen.findByText("Open assigned base");
  expect(screen.queryByLabelText("Battle Day briefing")).toBeNull();
  revisit.unmount();
  api.getMe.mockResolvedValue({uid:"other",clan_id:"a"});
  load.mockResolvedValue({...battle,opening_briefing:{uid:"other",plan_name:"Second wave"}});
  render(<WarRoom warId="brief" />);
  await within(await screen.findByLabelText("Battle Day briefing")).findByText(/Second wave/);
  fireEvent(window,new Event("online"));
  expect(screen.getByLabelText("Battle Day briefing")).toBeTruthy();
  localStorage.removeItem('coc:battle-briefing:["brief","scout"]');
});

it("compares watched and mapped enemy bases independently of inspection and refreshes their attack options", async () => {
  const bases = [
    {assigned_to_clan:"a",slot_position:1,title:"Home",defense_traps:[]},
    {assigned_to_clan:"b",slot_position:1,title:"Gate",problem_id:"gate",defense_traps:[],tag:"Ash"},
    {assigned_to_clan:"b",slot_position:2,title:"Keep",problem_id:"keep",defense_traps:[]},
  ];
  const war = {war_id:"compare",war_size:5,clan_a_id:"a",clan_b_id:"b",clan_a_name:"Ash",clan_b_name:"Ice",
    status:"battle",problems:bases,attacks_per_member:1,
    attacks:[{submission_id:"old",attacker_clan_id:"a",attacker_uid:"mate",target_position:1,stars_earned:2,destruction_pct:84}],
    spells:[{spell_id:"spell",spell_type:"freeze",cast_by_clan:"a",target_slot:1}],
    active_attacks:[{attacker_clan_id:"a",attacker_uid:"mate",attacker_name:"Mate",target_position:2,expires_at:Date.now()/1000+120}]};
  const load = vi.spyOn(api,"getWar").mockResolvedValue(war);
  vi.spyOn(api,"getMe").mockResolvedValue({uid:"scout",clan_id:"a"});
  vi.spyOn(api,"warEvents").mockReturnValue({close:vi.fn()});
  const confirm = vi.spyOn(window,"confirm").mockReturnValue(false);
  render(<WarRoom warId="compare" />);
  const field = within(await screen.findByRole("region",{name:"Battlefield"}));
  const watch = within(await screen.findByRole("region",{name:"Private target watchlist"}));
  fireEvent.click(field.getByRole("button",{name:/^Base 1, Gate/}));
  fireEvent.click(watch.getByRole("button",{name:/Watch base 1/}));
  fireEvent.click(field.getByRole("button",{name:/^Base 1, Home/}));
  fireEvent.click(watch.getByText(/Watched bases/));
  fireEvent.click(watch.getByRole("button",{name:/Compare base 1 · Gate/}));
  const panel = within(screen.getByRole("region",{name:"Enemy target comparison"}));
  expect(panel.getByLabelText("Target 1").value).toBe("b-1");
  expect(within(panel.getByLabelText("Target 2")).getByRole("option",{name:/Gate/}).disabled).toBe(true);
  expect(field.queryByRole("button",{name:/Compare base 1, Home/})).toBeNull();
  fireEvent.click(field.getByRole("button",{name:"Compare base 2, Keep"}));
  panel.getByText("3★ adds 1 clan star");
  panel.getByText("Beat 84% at 2★");
  panel.getByText("Freeze");
  panel.getByText("Assigned to Ash");
  panel.getByText("Mate");
  const prepare = panel.getAllByRole("link",{name:"Prepare attack"})[1];
  expect(prepare.getAttribute("href")).toBe("/problems/keep?warId=compare&target=b-2");
  fireEvent.click(prepare);
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Already attacking · Mate"));
  const hit = {submission_id:"new",attacker_clan_id:"a",attacker_uid:"scout",target_position:2,stars_earned:3,destruction_pct:100};
  load.mockResolvedValue({...war,attacks:[...war.attacks,hit]});
  fireEvent.click(field.getByRole("button",{name:"Refresh battlefield"}));
  await panel.findByText("All 3 stars earned");
  panel.getByText("Destruction already at 100%");
  expect(panel.getAllByRole("button",{name:"Prepare attack"}).every(b => b.disabled)).toBe(true);
  expect(field.getByRole("button",{name:/^Base 1, Home/}).getAttribute("aria-pressed")).toBe("true");
  fireEvent.change(panel.getByLabelText("Target 1"),{target:{value:""}});
  expect(panel.queryByText("Beat 84% at 2★")).toBeNull();
  fireEvent.click(panel.getByRole("button",{name:"Inspect base 2"}));
  expect(field.getByRole("button",{name:/^Base 2, Keep/}).getAttribute("aria-pressed")).toBe("true");
  localStorage.removeItem('coc:watchlist:["scout","compare"]');
});

it("resumes only the selected warrior and base draft, with current assignment and phase", async () => {
  const base = {assigned_to_clan:"b",slot_position:1,title:"Gate",problem_id:"gate",defense_traps:[],assigned_warrior_uid:"mate",tag:"Mate"};
  const war = {war_id:"resume",status:"battle",war_size:5,clan_a_id:"a",clan_b_id:"b",clan_a_name:"Ash",clan_b_name:"Ice",
    problems:[base,{...base,slot_position:2,title:"Tower"}],spells:[],attacks:[
      {attacker_clan_id:"a",attacker_uid:"mate",target_position:1,stars_earned:3,destruction_pct:100}]};
  const key = "coc:draft:scout:resume:b-1:gate";
  localStorage.setItem(key+":go","draft");
  localStorage.setItem(key+":resume",JSON.stringify({edited:12345,language:"go",assigned:"scout"}));
  localStorage.setItem("coc:draft:other:resume:b-2:gate:python","private");
  const load = vi.spyOn(api,"getWar").mockResolvedValue(war);
  vi.spyOn(api,"getMe").mockResolvedValue({uid:"scout",clan_id:"a"});
  vi.spyOn(api,"warEvents").mockReturnValue({close:vi.fn()});
  render(<WarRoom warId="resume" />);
  const field = within(await screen.findByRole("region",{name:"Battlefield"}));
  fireEvent.click(field.getByRole("button",{name:/^Base 1, Gate/}));
  const panel = within(await screen.findByRole("region",{name:"Selected base"}));
  expect((await panel.findByRole("link",{name:"Continue coding"})).getAttribute("href")).toBe("/problems/gate?warId=resume&target=b-1");
  panel.getByText(/Assignment changed · Mate.*All three stars/);
  panel.getByText(/Last edited/);
  fireEvent.click(field.getByRole("button",{name:/^Base 2, Tower/}));
  expect(panel.queryByText("Continue coding")).toBeNull();
  fireEvent.click(field.getByRole("button",{name:/^Base 1, Gate/}));
  load.mockResolvedValue({...war,status:"ended"});
  fireEvent.click(field.getByRole("button",{name:"Refresh battlefield"}));
  await panel.findByText(/The war has ended. Your draft is saved/);
  expect(panel.queryByText("Continue coding")).toBeNull();
  localStorage.clear();
});
