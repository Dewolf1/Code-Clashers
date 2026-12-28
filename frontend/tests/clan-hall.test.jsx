import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import ClanHall from "@/components/ClanHall";
import { api } from "@/lib/api";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("previews a clan reward before equipping it and keeps the public showcase read-only", async () => {
  const hall = {xp:250,level:2,level_step:250,war_trophies:7,streak:1,best_streak:2,records:[],
    equipped:{castle:"keep"},items:[{id:"citadel",slot:"castle",name:"Gilded Citadel",goal:"Reach level 2",unlocked:true}]};
  vi.spyOn(api,"getClanHall").mockResolvedValue(hall);
  const equip = vi.spyOn(api,"equipClanHonor").mockResolvedValue({...hall,equipped:{castle:"citadel"}});
  const user = userEvent.setup();
  const {rerender} = render(<ClanHall clanId="ash" user={null}/>);
  await user.click(await screen.findByRole("button",{name:/Gilded Citadel/}));
  screen.getByRole("img",{name:"Preview of Gilded Citadel"});
  expect(screen.queryByRole("button",{name:/Equip Gilded/})).toBeNull();
  rerender(<ClanHall clanId="ash" user={{clan_id:"ash",clan_role:"elder"}}/>);
  await user.click(screen.getByRole("button",{name:"Equip Gilded Citadel"}));
  expect(equip).toHaveBeenCalledWith("ash","citadel");
  await screen.findByText("Gilded Citadel equipped.");
});
