import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import WarReplayPage from "@/app/wars/[warId]/replay/page";
import { WarResults } from "@/components/BattleDay";
import { api } from "@/lib/api";

const warId = "ember cup";
const war = {
  war_id: warId,
  status: "ended",
  war_size: 5,
  clan_a_id: "a",
  clan_b_id: "b",
  clan_a_name: "Ember",
  clan_b_name: "Azure",
  problems: [{ assigned_to_clan: "b", slot_position: 1, title: "Azure Gate" }],
  attacks: [
    { submission_id: "attack/one", attacker_name: "Ash", attacker_clan_id: "a", target_position: 1,
      stars_earned: 2, destruction_pct: 90, submitted_at: "2026-08-01T12:01:00Z" },
    { submission_id: "attack/two", attacker_name: "Flint", attacker_clan_id: "a", target_position: 1,
      stars_earned: 3, destruction_pct: 100, submitted_at: "2026-08-01T12:03:00Z" },
  ],
  spells: [
    { spell_id: "spell & one", spell_type: "freeze", cast_by_clan: "a", target_slot: 1,
      created_at: "2026-08-01T12:02:00Z" },
  ],
};

async function openReplay(event = null, id = warId) {
  vi.spyOn(api, "getReplayRematch").mockResolvedValue({problem_id:"gate"});
  render(await WarReplayPage({ params: Promise.resolve({ warId: id }), searchParams: Promise.resolve({ event }) }));
  await screen.findByRole("region", { name: "Replay controls" });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([
  { title: "Ash", id: "attack/one", step: 1, stars: 2 },
  { title: "Freeze", id: "spell & one", step: 2, stars: 2 },
  { title: null, id: null, step: 0, stars: 0 },
])("shares the replay position at step $step and opens it paused", async ({ title, id, step, stars }) => {
  vi.spyOn(api, "getWar").mockResolvedValue(war);
  const user = userEvent.setup();
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await openReplay();
  if (title) {
    const timeline = screen.getByRole("region", { name: "Timeline" });
    await user.click(within(timeline).getByRole("button", { name: new RegExp(title) }));
  }
  await user.click(screen.getByRole("button", { name: "Copy replay link" }));
  await screen.findByText("Replay link copied.");
  const url = new URL(writeText.mock.calls[0][0]);
  expect(url.origin).toBe(window.location.origin);
  expect(url.pathname).toBe("/wars/ember%20cup/replay");
  expect(url.searchParams.get("event")).toBe(id);
  if (!id) expect(url.search).toBe("");

  cleanup();
  await openReplay(url.searchParams.get("event"), decodeURIComponent(url.pathname.split("/")[2]));
  expect(screen.getByRole("slider").value).toBe(String(step));
  if (id === "attack/one") {
    const retry = await screen.findByRole("link", {name:/Retry attack in practice/});
    expect(retry.getAttribute("href")).toBe("/wars/ember%20cup/replay/practice?event=attack%2Fone");
  } else {
    expect(screen.queryByRole("link", {name:/Retry attack in practice/})).toBeNull();
  }
  expect(screen.getByRole("button", { name: "Play", exact: true })).toBeTruthy();
  const scoreboard = screen.getByRole("region", { name: "Score at selected action" });
  expect(scoreboard.querySelector('[data-side="a"]').textContent).toContain(`${stars} ★`);
});

it("starts at the beginning for an unknown action and offers a selectable link when copying fails", async () => {
  vi.spyOn(api, "getWar").mockResolvedValue(war);
  const user = userEvent.setup();
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("Clipboard blocked"));
  await openReplay("missing");
  expect(screen.getByRole("slider").value).toBe("0");
  screen.getByText(/That replay action is unavailable/);

  await user.click(screen.getByRole("button", { name: "Copy replay link" }));
  const fallback = await screen.findByRole("textbox", { name: "Replay link" });
  expect(fallback.readOnly).toBe(true);
  expect(fallback.value).toBe(`${window.location.origin}/wars/ember%20cup/replay`);
  await user.tab();
  expect(document.activeElement).toBe(fallback);
  expect(fallback.selectionStart).toBe(0);
  expect(fallback.selectionEnd).toBe(fallback.value.length);
});

it("links each warrior's replayable attacks from the contribution ledger", async () => {
  const results = {
    ...war,
    attacks: [
      { ...war.attacks[0], attacker_uid: "ash" },
      { ...war.attacks[1], attacker_uid: "flint" },
      { ...war.attacks[1], submission_id: "undated", attacker_uid: "ash", submitted_at: null },
    ],
    contributions: [
      { uid: "ash", clan_id: "a", name: "Ash", attacks: 2, stars: 0, scoring_bases: 0 },
      { uid: "flint", clan_id: "a", name: "Flint", attacks: 1, stars: 3, scoring_bases: 1 },
      { uid: "idle", clan_id: "a", name: "Idle", attacks: 0, stars: 0, scoring_bases: 0 },
    ],
  };
  vi.spyOn(api, "getWar").mockResolvedValue(results);
  render(<WarResults war={results} playerSide="a" />);
  const ledger = screen.getByRole("region", { name: "Clan Contributions" });
  const ash = within(ledger).getByRole("row", { name: /^Ash/ });
  const flint = within(ledger).getByRole("row", { name: /^Flint/ });
  expect(within(ash).getAllByRole("link")).toHaveLength(1);
  expect(within(ash).getByRole("link").getAttribute("href")).toContain("event=attack%2Fone");
  expect(within(within(ledger).getByRole("row", { name: /^Idle/ })).queryByRole("link")).toBeNull();
  const link = new URL(within(flint).getByRole("link").href);
  cleanup();
  await openReplay(link.searchParams.get("event"));
  expect(screen.getByRole("slider").value).toBe("3");
});

it("jumps to lead changes, exact ties and destruction swings at their original replay steps", async () => {
  const attacks = [
    ["a", 1, 60], ["b", 1, 50], ["b", 1, 60], ["b", 1, 70],
    ["b", 1, 75], ["a", 1, 55], ["a", 2, 100], ["b", 3, 100],
  ].map(([attacker_clan_id, stars_earned, destruction_pct], index) => ({
    attacker_clan_id, stars_earned, destruction_pct, target_position: 1,
    submission_id: String(index), attacker_name: `Warrior ${index}`,
    submitted_at: `2026-08-01T12:0${index + 1}:00Z`,
  }));
  vi.spyOn(api, "getWar").mockResolvedValue({
    ...war, attacks: [...attacks.reverse(), { ...war.attacks[1], submitted_at: null }],
    problems: [...war.problems, { assigned_to_clan: "a", slot_position: 1, title: "Ember Gate" }],
  });
  const user = userEvent.setup();
  await openReplay();
  const timeline = within(screen.getByRole("region", { name: "Timeline" }));
  await user.click(timeline.getByRole("button", { name: "Turning points" }));
  expect(timeline.getAllByRole("listitem")).toHaveLength(6);
  timeline.getByText("Stars tied · Ember leads on destruction");
  timeline.getByText("Stars and destruction tied");
  timeline.getByText("Azure takes the star lead");
  expect(timeline.queryByText("Freeze")).toBeNull();
  expect(timeline.queryByText("Warrior 4")).toBeNull();
  expect(timeline.queryByText("Warrior 5")).toBeNull();
  await user.click(timeline.getByText("Stars tied · Azure leads on destruction"));
  expect(screen.getByRole("slider").value).toBe("5");
  within(screen.getByRole("complementary")).getByText("Stars tied · Azure leads on destruction");
  const score = within(screen.getByRole("region", { name: "Score at selected action" }));
  score.getByText("14% destruction");
  score.getByText("12% destruction");
});

const comeback = {
  ...war, winner_clan_id: "a", war_size: 2, clan_a_stars: 4, clan_b_stars: 3,
  clan_a_destruction: 100, clan_b_destruction: 50, unused_attacks: { a: 1 },
  problems: [1, 2].map((slot_position) => ({
    assigned_to_clan: "b", slot_position, problem_id: "two sum", title: "Two Sum",
  })),
  attacks: [
    ["b", "ice", 1, 3, 100], ["a", "ash", 1, 0, 0], ["a", "ash", 1, 1, 55],
    ["a", "flint", 1, 2, 100], ["a", "rose", 2, 2, 100],
  ].map(([attacker_clan_id, attacker_uid, target_position, stars_earned, destruction_pct], index) => ({
    submission_id: `hit/${index}`, submitted_at: `2026-08-01T12:0${index}:00Z`, problem_id: "two sum",
    attacker_clan_id, attacker_uid, target_position, stars_earned, destruction_pct,
  })),
  contributions: [
    { uid: "ash", clan_id: "a", name: "Ash", attacks: 2, stars: 0, scoring_bases: 0 },
    { uid: "flint", clan_id: "a", name: "Flint", attacks: 1, stars: 2, scoring_bases: 1 },
    { uid: "rose", clan_id: "a", name: "Rose", attacks: 1, stars: 2, scoring_bases: 1 },
    { uid: "idle", clan_id: "a", name: "Idle", attacks: 0, stars: 0, scoring_bases: 0 },
  ],
};

it("uses final credit, links the decisive hit and compares the previous war across clans", async () => {
  vi.spyOn(api, "getWarPerformance").mockResolvedValue([
    { war_id: warId, ended_at: "2026-08-02" },
    { war_id: "previous", ended_at: "2026-07-01", attacks: 2, stars: 3, scoring_bases: 1 },
    { war_id: "future", ended_at: "2026-09-01", attacks: 2, stars: 4 },
  ]);
  render(<WarResults war={comeback} playerSide="b" playerUid="ash" />);
  screen.getByText("Victory");
  screen.getByText("Joint leaders");
  screen.getByText("Flint · Rose");
  screen.getByText(/overcame a 3-star deficit/);
  const replay = screen.getByRole("link", { name: /Replay the decisive/ });
  expect(new URL(replay.href).searchParams.get("event")).toBe("hit/4");
  expect(screen.getByRole("link", { name: "Practice Two Sum →" }).getAttribute("href")).toBe("/problems/two%20sum?retry=war");
  const ash = within(screen.getByRole("row", { name: /^Ash/ }));
  ash.getByText("0.00");
  const idle = within(screen.getByRole("row", { name: /^Idle/ }));
  expect(idle.getAllByRole("cell")[3].textContent).toBe("—");
  screen.getByText(/1 unused attack/);
  await screen.findByText("Previous 1.50");
  expect(screen.getByRole("link", { name: /Previous war/ }).getAttribute("href")).toBe("/wars/previous");
});

it("omits unsupported comeback and budget claims on older records and draws", async () => {
  vi.spyOn(api, "getWarPerformance").mockResolvedValue([{ war_id: warId, ended_at: "2026-08-02" }]);
  const legacy = { ...comeback, unused_attacks: {}, attacks: comeback.attacks.map((hit, index) =>
    index === 0 ? { ...hit, submitted_at: null } : hit) };
  const { rerender } = render(<WarResults war={legacy} playerUid="ash" />);
  await screen.findByText("No earlier completed war recorded.");
  expect(screen.queryByText("Comeback")).toBeNull();
  expect(screen.queryByText(/unused attack/)).toBeNull();
  rerender(<WarResults war={{ ...comeback, winner_clan_id: null }} />);
  screen.getByText("Draw");
  expect(screen.queryByText("Comeback")).toBeNull();
});

it("opens a private review pin at the recorded spell and links back to the recap", async () => {
  const { default: ClanReview } = await import("@/components/ClanReview");
  vi.spyOn(api,"clanReview").mockResolvedValue([{uid:"ash",author:"Ash",note:"Good timing",event:"spell & one"}]);
  render(<ClanReview war={war} uid="ash" clan="a" />);
  const pin = await screen.findByRole("link",{name:/Freeze/});
  const url = new URL(pin.href);
  expect(url.searchParams.get("event")).toBe("spell & one");
  cleanup();
  vi.spyOn(api,"getWar").mockResolvedValue(war);
  render(await WarReplayPage({params:{warId},searchParams:Object.fromEntries(url.searchParams)}));
  expect((await screen.findByRole("slider")).value).toBe("2");
  expect(screen.getByRole("link",{name:"Return to clan review"}).hash).toBe("#clan-review");
  expect(screen.queryByText("Good timing")).toBeNull();
});

it("follows one territory slot while keeping intervening scores from the whole war", async () => {
  const user = userEvent.setup();
  const home = {assigned_to_clan:"a",slot_position:1,title:"Home"};
  const rival = {...war.attacks[0],submission_id:"counter",attacker_clan_id:"b",attacker_name:"Rival",submitted_at:"2026-08-01T12:01:30Z"};
  const wall = {...war.spells[0],spell_id:"wall",spell_type:"defensive_wall",cast_by_clan:"b"};
  vi.spyOn(api,"getWar").mockResolvedValue({...war,problems:[...war.problems,home],attacks:[...war.attacks,rival],spells:[wall]});
  vi.spyOn(api,"getReplayRematch").mockResolvedValue({});
  render(await WarReplayPage({params:{warId},searchParams:{base:"b-1",event:"attack/one"}}));
  const timeline = within(await screen.findByRole("region",{name:"Timeline"}));
  expect(timeline.queryByText("Rival")).toBeNull();
  expect(timeline.getAllByRole("listitem")).toHaveLength(3);
  await user.click(screen.getByRole("button",{name:"Next action"}));
  const score = screen.getByRole("region",{name:"Score at selected action"});
  expect(score.querySelector('[data-side="b"]').textContent).toContain("2 ★");
  expect(screen.getByRole("link",{name:"Open full timeline"}).search).toBe("?event=wall");
  await user.click(screen.getByRole("button",{name:"Next action"}));
  expect(score.querySelector('[data-side="a"]').textContent).toContain("3 ★");
  await user.click(screen.getByRole("button",{name:"Previous action"}));
  expect(screen.getByRole("link",{name:"Open full timeline"}).search).toBe("?event=wall");
});

it("explains an undated-only base without borrowing another base's actions", async () => {
  const home = {assigned_to_clan:"a",slot_position:1,title:"Home"};
  vi.spyOn(api,"getWar").mockResolvedValue({...war,problems:[...war.problems,home],
    attacks:[...war.attacks,{...war.attacks[0],attacker_clan_id:"b",submitted_at:null}]});
  render(await WarReplayPage({params:{warId},searchParams:{base:"a-1"}}));
  await screen.findByText("No dated attacks or spells for this base.");
  screen.getByText(/1 recorded action has no timestamp/);
  expect(screen.getByRole("link",{name:"Open full timeline"}).search).toBe("");
});

it("lets the leader set a goal on a pinned attack and see the judged result beside the note", async () => {
  const user = userEvent.setup();
  const { default: ClanReview } = await import("@/components/ClanReview");
  const game = {...war,attacks:war.attacks.map(hit => ({...hit,problem_id:"gate"}))};
  const pin = {uid:"ash",author:"Ash",event:"attack/one",note:"Avoid the second loop"};
  const task = {id:"id",uid:"mate",name:"Mate",goal:"Use one pass",result:null};
  const load = vi.spyOn(api,"clanReview").mockResolvedValue([pin]);
  vi.spyOn(api,"getClan").mockResolvedValue({member_uids:["mate"]});
  const assign = vi.spyOn(api,"assignReview").mockResolvedValue([{...pin,assignment:task}]);
  render(<ClanReview war={game} uid="lead" clan="a" leader/>);
  await user.click(await screen.findByText("Assign practice rematch"));
  await user.selectOptions(screen.getByLabelText("Clanmate"),"mate");
  await user.type(screen.getByLabelText("Practice goal"),"Use one pass");
  await user.click(screen.getByRole("button",{name:"Assign rematch"}));
  expect(assign).toHaveBeenCalledWith(warId,"a",{author:"ash",event:"attack/one",assignee:"mate",goal:"Use one pass"});
  load.mockResolvedValue([{...pin,assignment:{...task,result:{status:"accepted",stars_earned:3,destruction_pct:100,total_time_ms:16,language:"go"}}}]);
  await user.click(screen.getByRole("button",{name:"Refresh clan review"}));
  const row = (await screen.findByText(/Completed · accepted · 3★/)).closest("li");
  within(row).getByText(/Avoid the second loop/);
  expect(within(row).queryByText("Open assigned rematch")).toBeNull();
});
