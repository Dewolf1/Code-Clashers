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
