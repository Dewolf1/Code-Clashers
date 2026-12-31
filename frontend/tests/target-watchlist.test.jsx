import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import TargetWatchlist from "@/components/TargetWatchlist";

const keep = {title:"Keep",assigned_to_clan:"ice",slot_position:1};
const gate = {...keep,title:"Gate",assigned_to_clan:"ash"};
const war = {war_id:"winter",problems:[keep,gate],clan_a_id:"ash",clan_b_id:"ice",
  clan_a_name:"Ash",clan_b_name:"Ice",attacks:[],spells:[]};
const hit = {submission_id:"hit",attacker_clan_id:"ash",target_position:1,stars_earned:2,destruction_pct:80};
const later = {...war,attacks:[hit],spells:[{cast_by_clan:"ash",target_slot:1,spell_type:"freeze"}]};
afterEach(() => {cleanup(); localStorage.clear(); vi.restoreAllMocks();});

it("compares the confirmed map after coding and only selects a base on explicit inspection", () => {
  const inspect = vi.fn();
  const view = (data, target, uid="scout") => <TargetWatchlist key={uid} war={data} uid={uid} target={target} onInspect={inspect}/>;
  render(view(war,keep));
  fireEvent.click(screen.getByRole("button",{name:/Watch base/}));
  cleanup();
  const room = render(view(later,gate));
  fireEvent.click(screen.getByText(/Watched bases \(1\) · 1 changed/));
  screen.getByText(/1 new attack · Stars: 0 → 2 · Best destruction: 0% → 80% · Freeze · cast/);
  room.rerender(view({...later},gate));
  expect(inspect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Mark reviewed: Keep"}));
  screen.getByText(/Watched bases \(1\) · 0 changed/);
  room.rerender(view({...later,spells:[]},gate));
  screen.getByText(/Freeze · removed/);
  fireEvent.click(screen.getByRole("button",{name:/Inspect Ice base/}));
  expect(inspect).toHaveBeenCalledWith("b-1");
  room.rerender(view(later,gate,"another"));
  screen.getByText(/Watched bases \(0\)/);
});

it("retains watches across client navigation when writes are blocked", () => {
  vi.spyOn(Storage.prototype,"setItem").mockImplementation(() => {throw Error("blocked");});
  const view = <TargetWatchlist war={war} uid="offline" target={keep}/>;
  render(view);
  fireEvent.click(screen.getByRole("button",{name:/Watch base/}));
  cleanup();
  render(view);
  screen.getByText(/kept for this session/);
  fireEvent.click(screen.getByRole("button",{name:/Unwatch base/}));
  screen.getByText(/Watched bases \(0\)/);
});
