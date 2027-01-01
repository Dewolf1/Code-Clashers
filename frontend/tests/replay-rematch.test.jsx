import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import RematchPage from "@/app/wars/[warId]/replay/practice/page";
import { api } from "@/lib/api";
import { practiceDraftKey } from "@/lib/practice";

vi.mock("@/context/UserContext", () => ({useUser:() => ({user:{uid:"ash"},loading:false})}));
vi.mock("@monaco-editor/react", () => ({default:({value,onChange}) =>
  <textarea aria-label="Solution code" value={value} onChange={e => onChange(e.target.value)}/>}));
vi.mock("@/lib/sounds", () => ({sounds:{playAttack:vi.fn(),playSuccess:vi.fn(),playFail:vi.fn(),playClick:vi.fn()}}));

beforeEach(() => { HTMLElement.prototype.scrollIntoView = vi.fn(); });
afterEach(() => { cleanup(); delete HTMLElement.prototype.scrollIntoView; localStorage.clear(); vi.restoreAllMocks(); });

async function open(language, from) {
  vi.spyOn(api,"getReplayRematch").mockResolvedValue({problem_id:"gate",language,stars:1,destruction:60,runtime:120});
  vi.spyOn(api,"getProblem").mockResolvedValue({problem_id:"gate",title:"Gate",description:"Open the gate.",difficulty:"easy",examples:[],tags:[]});
  render(await RematchPage({params:{warId:"ember cup"},searchParams:{event:"hit/1",from}}));
}

it("isolates a retry draft and compares repeated judged submissions with the same original", async () => {
  const user = userEvent.setup();
  const normal = practiceDraftKey("ash","gate");
  localStorage.setItem(normal+":language","cpp");
  localStorage.setItem(normal+":go","ordinary practice");
  localStorage.setItem("coc:practice:last:ash","other");
  const saved = vi.spyOn(api,"getPracticeProgress");
  const judge = vi.spyOn(api,"submitCode");
  const verdict = {language:"go",test_results:[],total_time_ms:30,submission_id:"new",status:"accepted",stars_earned:3,destruction_pct:100};
  judge.mockResolvedValueOnce({...verdict,stars_earned:0,status:"wrong_answer"}).mockResolvedValueOnce(verdict);
  await open("go");
  const editor = await screen.findByLabelText("Solution code");
  expect(screen.getByLabelText("Language").value).toBe("go");
  await user.clear(editor);
  await user.type(editor,"rematch solution");
  await user.click(screen.getByRole("button",{name:/Submit solution/i}));
  await screen.findByText("Latest rematch · wrong answer");
  await user.click(screen.getByRole("button",{name:/Submit solution/i}));
  await screen.findByText("Latest rematch · accepted");
  const row = within(screen.getByRole("row",{name:/^Stars/})).getAllByRole("cell");
  expect(row.map(cell=>cell.textContent)).toEqual(["1 ★","3 ★"]);
  for (const [payload] of judge.mock.calls) {
    expect(payload).toMatchObject({problem_id:"gate",language:"go",practice_retry:true});
    expect(payload).not.toHaveProperty("war_id");
  }
  expect(saved).not.toHaveBeenCalled();
  expect(localStorage.getItem(normal+":go")).toBe("ordinary practice");
  expect(localStorage.getItem("coc:practice:last:ash")).toBe("other");
  expect(screen.getByText(/Return to replayed attack/).getAttribute("href")).toBe("/wars/ember%20cup/replay?event=hit%2F1");
});

it.each(["ruby",null])("explains the Python fallback for %s", async language => {
  await open(language,"broadcast");
  expect((await screen.findByLabelText("Language")).value).toBe("python");
  screen.getByText(/fresh rematch starts in Python/);
  expect(screen.getByText(/Return to replayed attack/).getAttribute("href")).toBe("/wars/ember%20cup/broadcast?replay=1&event=hit%2F1");
});

it("keeps the replay return link when the practice challenge is gone", async () => {
  vi.spyOn(api,"getReplayRematch").mockRejectedValue({status:404});
  render(await RematchPage({params:{warId:"w"},searchParams:{event:"missing"}}));
  await screen.findByRole("alert");
  expect(screen.queryByLabelText("Language")).toBeNull();
  screen.getByText(/Return to replayed attack/);
});

it("opens the assignee's private goal and attaches the assignment to the judged practice retry", async () => {
  const user = userEvent.setup();
  vi.spyOn(api,"getReviewAssignment").mockResolvedValue({event:"hit",goal:"Finish in Go",problem_id:"gate",language:"go"});
  vi.spyOn(api,"getProblem").mockResolvedValue({problem_id:"gate",title:"Gate",description:"Open the gate.",difficulty:"easy",examples:[],tags:[]});
  const judge = vi.spyOn(api,"submitCode").mockResolvedValue({language:"go",test_results:[],total_time_ms:10,status:"accepted",stars_earned:3,destruction_pct:100});
  render(await RematchPage({params:{warId:"w"},searchParams:{event:"hit",clan:"c",assignment:"assigned"}}));
  await screen.findByText(/Finish in Go/);
  expect(screen.getByText(/Return to clan review/).getAttribute("href")).toBe("/wars/w#clan-review");
  await user.click(await screen.findByRole("button",{name:/Submit solution/i}));
  await screen.findByText("Latest rematch · accepted");
  expect(judge.mock.calls[0][0]).toMatchObject({practice_retry:true,review_assignment:{war:"w",clan:"c",id:"assigned"}});
});
