import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import StrategyBoard from "@/components/StrategyBoard";
import { api } from "@/lib/api";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("creates an ordered route with the keyboard and reviews it before publishing", async () => {
  const user = userEvent.setup();
  const board = { revision:0, officer:true, drafts:[], published:null };
  const draft = { id:"draft", name:"Sweep", routes:[{slot:1, uid:"mate", version:2}], notes:"" };
  vi.spyOn(api, "getStrategy").mockResolvedValue(board);
  const write = vi.spyOn(api, "updateStrategy").mockResolvedValue({...board, revision:1, drafts:[draft]});
  render(<StrategyBoard warId="w" uid="captain" roster={[{uid:"mate",name:"Scout"}]}
    targets={[{slot_position:1,title:"Gate",plan_version:2}]} onPublish={vi.fn()} />);
  await user.click(screen.getByRole("button", {name:/Clan strategy board/}));
  await user.click(await screen.findByRole("button", {name:"New draft"}));
  await user.type(screen.getByLabelText("Draft name"),"Sweep");
  screen.getByRole("button",{name:"Scout"}).focus();
  await user.keyboard("{Enter}{Tab}{Enter}");
  await user.click(screen.getByRole("button",{name:"Save draft"}));
  expect(write).toHaveBeenCalledWith("w",expect.objectContaining({action:"save", routes:draft.routes, revision:0}));
  await user.click(await screen.findByRole("button",{name:"Sweep"}));
  await user.click(screen.getByRole("button",{name:"Publish assignments"}));
  expect(write).toHaveBeenLastCalledWith("w",{action:"publish", draft_id:"draft", revision:1});
});

it("refreshes the published diff on reconnect, inspects the new base and acknowledges its revision", async () => {
  const user = userEvent.setup();
  const target = {slot_position:7,title:"Keep"};
  const board = {revision:6,officer:false,drafts:[],published:{revision:4,name:"Sweep",routes:[],acknowledged:[]},personal_changes:[]};
  const next = {...board,revision:9,published:{...board.published,revision:8},personal_changes:[
    {slot:3,previous:"mate",current:null},{slot:7,previous:"captain",current:"mate"}]};
  const load = vi.spyOn(api,"getStrategy").mockResolvedValue(board);
  const ack = vi.spyOn(api,"updateStrategy").mockResolvedValue({...next,published:{...next.published,acknowledged:["mate"]}});
  const inspect = vi.fn();
  render(<StrategyBoard warId="w" uid="mate" roster={[{uid:"captain",name:"Ash"}]} targets={[target]} onInspect={inspect} />);
  await user.click(screen.getByRole("button",{name:/Clan strategy board/}));
  await screen.findByText("No changes to your targets in this plan.");
  load.mockResolvedValue(next);
  window.dispatchEvent(new Event("online"));
  await screen.findByText(/Reassigned to you from Ash/);
  screen.getByText(/Removed from your plan/);
  expect(inspect).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button",{name:"Inspect base 7"}));
  expect(inspect).toHaveBeenCalledWith(target);
  await user.click(screen.getByRole("button",{name:"Acknowledge plan"}));
  expect(ack).toHaveBeenCalledWith("w",{action:"acknowledge",revision:8});
  expect((await screen.findByRole("button",{name:"Acknowledged"})).disabled).toBe(true);
});
