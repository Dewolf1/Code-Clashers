import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import WarChatHUD from "@/components/WarChatHUD";
import AttackHandoff from "@/components/AttackHandoff";
import { api } from "@/lib/api";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const war = {war_id:"w",attacks_per_member:1,attacks:[{attacker_uid:"spent"}]};
const target = {slot_position:2,assigned_to_clan:"ice",plan_version:4};
const offer = {id:"one",slot_position:2,territory:"ice",version:5,recipient:"mate",sender:"ash",sender_name:"Ash"};

it("only offers eligible teammates and submits the selected assignment version", async () => {
  const update = vi.spyOn(api,"handoff").mockResolvedValue({});
  const user = userEvent.setup();
  render(<AttackHandoff war={war} uid="ash" target={target} refresh={vi.fn()} roster={
    ["ash","mate","spent"].map(uid => ({uid,name:uid}))}/>);
  expect(screen.getAllByRole("option")).toHaveLength(2);
  await user.selectOptions(screen.getByLabelText("Offer to teammate"), "mate");
  await user.click(screen.getByText("Offer target"));
  expect(update).toHaveBeenCalledWith("w",{action:"offer",territory:"ice",slot_position:2,version:4,recipient:"mate"});
});

it("explains a spent last attack and refreshes the authoritative assignment", async () => {
  vi.spyOn(api,"handoff").mockRejectedValue(new Error("The recipient has no attacks remaining."));
  const refresh = vi.fn();
  render(<AttackHandoff war={war} uid="mate" offer={offer} refresh={refresh}/>);
  await userEvent.click(screen.getByText("Accept handoff"));
  await screen.findByText(/no attacks remaining/);
  expect(refresh).toHaveBeenCalled();
});

it("opens a recovered offer from Clan Comms and accepts the exact pending handoff", async () => {
  vi.stubGlobal("WebSocket", class { close() {} });
  const update = vi.spyOn(api,"handoff").mockResolvedValue({});
  const user = userEvent.setup();
  const refresh = vi.fn();
  render(<WarChatHUD warId="w" uid="mate" liveOrders handoffWar={{...war,handoffs:[offer]}}
    onPlanChange={refresh} />);
  await user.click(screen.getByRole("button",{name:/Clan Comms.*1 pending handoff/}));
  await user.click(screen.getByRole("button",{name:"Accept handoff"}));
  expect(update).toHaveBeenCalledWith("w",{
    action:"accept", territory:"ice", slot_position:2, version:5, offer_id:"one",
  });
  expect(refresh).toHaveBeenCalled();
});
