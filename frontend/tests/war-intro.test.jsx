import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import WarIntro from "@/components/WarIntro";
import { sounds } from "@/lib/sounds";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); });
function setup(id, extra = {}) {
  vi.useFakeTimers();
  vi.setSystemTime(100000);
  vi.spyOn(sounds, "playBattleCue").mockImplementation(() => {});
  const map = { current: document.createElement("button") };
  document.body.appendChild(map.current);
  const war = { war_id:id, status:"preparation", preparation_start:new Date(99000), preparation_end:new Date(250000),
    battle_start:new Date(100000), battle_end:new Date(350000), clan_a_name:"North", clan_b_name:"South",
    matchup:{a:{badge:"/missing",elo:1300,streak:2,names:["Ash","Bee","Cid"],count:10}}, ...extra };
  return { war, uid:"ash", map };
}

it("shows public matchup data, falls back on image error, skips by keyboard and remembers each warrior", () => {
  const props=setup("cup");
  const {rerender,unmount}=render(<WarIntro {...props}/>);
  screen.getByText("Ash · Bee · Cid +7");
  fireEvent.error(document.querySelector(".war-banner img"));
  expect(document.querySelector(".war-banner img")).toBeNull();
  const skip=screen.getByRole("button",{name:"Skip intro"});
  expect(document.activeElement).toBe(skip);
  fireEvent.keyDown(skip,{key:"Escape"});
  expect(document.activeElement).toBe(props.map.current);
  rerender(<WarIntro {...props} war={{...props.war,clan_a_stars:5}}/>);
  expect(screen.queryByRole("dialog")).toBeNull();
  unmount(); const again=render(<WarIntro {...props}/>);
  expect(screen.queryByRole("dialog")).toBeNull();
  again.rerender(<WarIntro key="other" {...props} uid="other"/>);
  screen.getByRole("dialog");
  props.map.current.remove();
});

it("folds an overlapping phase change into the live map and suppresses stale or targeted entries", () => {
  const props=setup("phase");
  const {rerender}=render(<WarIntro {...props}/>);
  screen.getByText("Preparation Day begins");
  rerender(<WarIntro {...props} war={{...props.war,status:"battle"}}/>);
  expect(screen.queryByRole("dialog")).toBeNull();
  for(const [id, start, end, bypass] of [["late",0,300000,false],["last",99000,160000,false],["target",99000,300000,true]]){
    rerender(<WarIntro key={id} {...props} bypass={bypass} war={{...props.war,war_id:id,status:"battle",battle_start:new Date(start),battle_end:new Date(end)}}/>);
    expect(screen.queryByRole("dialog")).toBeNull();
  }
  props.map.current.remove();
});

it("briefly shows direct Battle Day entry with reduced motion and blocked storage", () => {
  const props=setup("brief",{status:"battle"});
  vi.spyOn(Storage.prototype,"getItem").mockImplementation(()=>{throw Error("denied")});
  vi.stubGlobal("matchMedia",()=>({matches:true}));
  const {unmount}=render(<WarIntro {...props}/>);
  screen.getByText("Battle Day begins");
  act(()=>vi.advanceTimersByTime(1400));
  expect(screen.queryByRole("dialog")).toBeNull();
  unmount();render(<WarIntro {...props}/>);
  expect(screen.queryByRole("dialog")).toBeNull();
  props.map.current.remove();
});
