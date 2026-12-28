import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { warAnalytics } from "@/lib/war-analytics";
import WarAnalytics from "@/components/WarAnalytics";
import { replayUrl } from "@/lib/battle";

afterEach(cleanup);

const hit = (id, clan, stars, destruction, minute) => ({
  submission_id:id, attacker_uid:"Scout", attacker_clan_id:clan, target_position:1,
  stars_earned:stars, destruction_pct:destruction,
  submitted_at:minute ? `2026-09-01T09:0${minute}:00Z` : null,
});
const first = hit("one","a",1,40,1);
const war = {
  war_id:"tie", war_size:1, clan_a_id:"a", clan_b_id:"b", clan_a_name:"Ash", clan_b_name:"Ice",
  clan_a_stars:2, clan_b_stars:2, spells:[], problems:["a","b"].map(assigned_to_clan=>({assigned_to_clan,slot_position:1})),
  attacks:[first,first,hit("two","b",2,80,2),hit("three","a",2,80,3),hit("four","a",2,80,4)],
};

it("reconciles both official scores, keeping first exact tie and one entry per submission", () => {
  const report = warAnalytics(war);
  expect(report.totals).toEqual({a:2,b:2});
  expect(report.destruction).toEqual({a:80,b:80});
  expect(report.ordered.at(-1).score).toEqual(report.totals);
  expect(report.duplicates).toBe(1);
  expect(report.hits.map(h=>[h.gain,h.credit,h.repeatHold])).toEqual([
    [1,0,false],[2,2,false],[1,2,false],[0,0,true],
  ]);
});

it("keeps undated hits in final credit and avoids inventing timing on the same base", () => {
  const report = warAnalytics({...war,attacks:[first,hit("","a",3,100,null),hit("","b",2,80,2)]});
  expect(report.hits).toHaveLength(3);
  expect(report.hits[0].gain).toBeNull();
  expect(report.hits[1].id).toBe("attack-2");
  expect(report.hits[1].gain).toBe(2);
  expect(report.undated).toBe(1);
  expect(report.totals).toEqual({a:3,b:2});
});

it("switches defensive perspective, preserves replay destinations and scopes private spell data", async () => {
  const snapshot = {...war, defense_review:{spells:{clan_id:"a",mana_spent:20,capacity:100,outcomes:{},missing:4}}};
  const panel = side => <WarAnalytics war={snapshot} side={side} linkToReplay={replayUrl}/>;
  const {rerender} = render(panel("a"));
  await userEvent.click(screen.getByText("War analytics · Ash"));
  expect(await screen.findByText("1 hit")).toBeTruthy();
  expect(screen.getByText(/clan mana spent/)).toBeTruthy();
  expect(screen.getByText("Scout · Attack 1").getAttribute("href")).toBe("/wars/tie/replay?event=one");
  rerender(panel("b"));
  expect(screen.getByText("3 hits")).toBeTruthy();
  expect(screen.queryByText(/clan mana spent/)).toBeNull();
});
