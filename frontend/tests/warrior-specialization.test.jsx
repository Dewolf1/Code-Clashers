import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import WarriorSpecialization from "@/components/WarriorSpecialization";
import { api } from "@/lib/api";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("previews a personal cost before confirmation and locks controls on Battle Day", async () => {
  const user = userEvent.setup();
  const save = vi.spyOn(api, "chooseSpecialization").mockResolvedValue({role:"scout"});
  const refresh = vi.fn();
  const options = {neutral:{name:"Neutral",spells:[],discount:0},scout:{name:"Scout",spells:["recon"],discount:5}};
  function panel(status, role) {
    return <WarriorSpecialization onRefresh={refresh} war={{war_id:"war",status,
      arsenal:{specialization:{role,options,used:false},rules:{recon:{base_cost:10}}}}}/>;
  }
  const {rerender} = render(panel("preparation","neutral"));
  await user.selectOptions(screen.getByLabelText("Preview role"), "scout");
  screen.getByText("10 → 5 mana");
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button",{name:"Confirm Scout"}));
  expect(save).toHaveBeenCalledWith("war","scout","neutral");
  expect(refresh).toHaveBeenCalled();
  rerender(panel("battle","scout"));
  screen.getByText("Role locked");
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});
