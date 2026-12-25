import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ClutchMode from "@/components/ClutchMode";
import { clutchRoute } from "@/lib/clutch";

afterEach(() => { cleanup(); sessionStorage.clear(); });
function fixture() {
  return { war_id:"winter", status:"battle", war_size:2, clan_a_id:"a", clan_b_id:"b",
    clan_a_stars:0, clan_b_stars:3, clan_a_destruction:0, clan_b_destruction:100,
    battle_end:new Date(100000).toISOString(), planning_members:["ash","ice"], attacks_per_member:1,
    attacks:[], problems:[1,2].map(slot_position=>({ assigned_to_clan:"b", slot_position })) };
}
it("enters on the deadline boundary, handles corrections and completion, and remembers dismissal", () => {
  const war = fixture();
  const props = { war, side:"a", user:{uid:"ash"}, onInspect:vi.fn() };
  const view = now => <ClutchMode {...props} now={now}/>;
  const { rerender, unmount } = render(view(39000));
  expect(screen.queryByText("Final-minute tactics")).toBeNull();
  rerender(view(40000));
  screen.getByText("Reachable comeback");
  expect(props.onInspect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:/Base 1/}));
  expect(props.onInspect).toHaveBeenCalledWith("b-1");
  rerender(view(99000)); screen.getByText("Final-minute tactics");
  rerender(view(100000)); expect(screen.queryByText("Final-minute tactics")).toBeNull();
  war.battle_end=new Date(200000).toISOString(); rerender(view(100000));
  expect(screen.queryByText("Final-minute tactics")).toBeNull();
  rerender(view(145000)); screen.getByText("Final-minute tactics");
  war.status="ended"; rerender(view(145000)); expect(screen.queryByText("Final-minute tactics")).toBeNull();
  war.status="battle"; rerender(view(145000)); fireEvent.click(screen.getByText("Dismiss"));
  unmount(); render(view(145000)); expect(screen.queryByText("Final-minute tactics")).toBeNull();
});
it("matches distinct bases to legal warriors and updates feasibility when rival scores change", () => {
  const war=fixture();
  war.problems[1].assigned_warrior_uid="ash";
  const plan=()=>clutchRoute(war,"a",war.planning_members,50000);
  expect(plan().route.map(r=>r.uid)).toEqual(["ice","ash"]);
  war.problems[0].battle_order="Hold";
  expect(plan().wins).toBe(false);
  war.clan_b_stars=1; expect(plan().wins).toBe(true);
  war.problems[1].reservation={uid:"ice",expires_at:100};
  expect(plan().route[0].uid).toBe("ice");
  war.active_attacks=[{attacker_uid:"ice",attacker_clan_id:"a",target_position:1,expires_at:100}];
  expect(plan().route[0].live).toBe(true);
  war.planning_members=[];expect(plan().route).toEqual([]);
});
it("recognizes a destruction tiebreak from the second clan perspective", () => {
  const war=fixture();
  war.problems=[{assigned_to_clan:"a",slot_position:1}];
  war.war_size=1;
  war.attacks_per_member=2;
  war.attacks=[{attacker_clan_id:"b",attacker_uid:"ice",target_position:1,stars_earned:2,destruction_pct:100}];
  Object.assign(war,{clan_b_stars:2,clan_a_stars:3,clan_b_destruction:100,clan_a_destruction:80});
  expect(clutchRoute(war,"b",["ice"],50000).wins).toBe(true);
  war.clan_a_destruction=100;expect(clutchRoute(war,"b",["ice"],50000).wins).toBe(false);
});
