import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import CodeEditor from "@/components/CodeEditor";
import { api } from "@/lib/api";

vi.mock("@monaco-editor/react", () => ({
  default: ({ value, onChange }) =>
    <textarea aria-label="Solution code" value={value} onChange={(event) => onChange(event.target.value)} />,
}));

const problem = {
  problem_id: "prob_valid_palindrome",
  examples: [{ input: "rotor", output: "true" }],
};
const output = { status: "success", output: "true", duration_ms: 5 };
const profile = { status: "error", error: "Benchmark fixture error" };
const button = (name) => screen.getByRole("button", { name });

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  delete HTMLElement.prototype.scrollIntoView;
  vi.restoreAllMocks();
});

it("clears a sample result and a benchmark report when the code is edited", async () => {
  vi.spyOn(api, "customRun").mockResolvedValue(output);
  vi.spyOn(api, "profileCode").mockResolvedValue(profile);
  render(<CodeEditor problem={problem} />);
  const user = userEvent.setup();

  await user.click(button("Run sample"));
  await screen.findByText("Sample passed");
  await user.click(button("Complexity Profiler"));
  await user.click(button(/Run Big-O Benchmark/));
  await screen.findByText(profile.error);

  await user.type(screen.getByLabelText("Solution code"), "x");
  expect(screen.queryByText(profile.error)).toBeNull();
  await user.click(button("Run Output"));
  expect(screen.queryByText("Sample passed")).toBeNull();
});

it("ignores an old response after switching languages while a new run is pending", async () => {
  let finishOldRun;
  let finishNewRun;
  const run = vi.spyOn(api, "customRun")
    .mockReturnValueOnce(new Promise((resolve) => { finishOldRun = resolve; }))
    .mockReturnValueOnce(new Promise((resolve) => { finishNewRun = resolve; }));
  render(<CodeEditor problem={problem} />);
  const user = userEvent.setup();

  await user.click(button("Run sample"));
  await user.selectOptions(screen.getByLabelText("Language"), "javascript");
  await user.click(button("Run sample"));
  expect(run.mock.calls.map(([payload]) => payload.language)).toEqual(["python", "javascript"]);
  await act(async () => finishOldRun({ ...output, output: "outdated" }));
  expect(screen.queryByText("outdated")).toBeNull();
  expect(button("Running...").disabled).toBe(true);
  await act(async () => finishNewRun(output));
  await screen.findByText("Sample passed");
});

it("clears sandbox output when custom input changes and keeps the benchmark", async () => {
  vi.spyOn(api, "customRun").mockResolvedValue(output);
  vi.spyOn(api, "profileCode").mockResolvedValue(profile);
  render(<CodeEditor problem={problem} />);
  const user = userEvent.setup();

  await user.click(button("Complexity Profiler"));
  await user.click(button(/Run Big-O Benchmark/));
  await screen.findByText(profile.error);
  await user.click(button("Run sample"));
  await screen.findByText("Sample passed");
  await user.clear(screen.getByLabelText("Custom standard input"));
  expect(screen.queryByText("Sample passed")).toBeNull();
  await user.click(button("Complexity Profiler"));
  screen.getByText(profile.error);
});

it("shows insufficient benchmark data and preserves completed measurements", async () => {
  const error = "1 of 5 benchmark runs completed successfully.";
  vi.spyOn(api, "profileCode").mockResolvedValue({
    status: "insufficient_data",
    error,
    estimated_complexity: null,
    benchmarks: [{ n: 100, time_ms: -1 }, { n: 500, time_ms: 12 }],
  });
  render(<CodeEditor problem={problem} />);
  const user = userEvent.setup();

  await user.click(button("Complexity Profiler"));
  await user.click(button(/Run Big-O Benchmark/));
  await screen.findByText("Insufficient benchmark data");
  screen.getByText(error);
  screen.getByText("12 ms");
  screen.getByText("1.00x");
  screen.getByText("FAILED");
  expect(screen.queryByText(/Empirical Fit Complete/)).toBeNull();
});

it("isolates same-problem slots, keeps blocked drafts and drops late sample output", async () => {
  let finish;
  vi.spyOn(api, "customRun").mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Blocked"); });
  const view = (slot) => <CodeEditor key={slot} problem={problem} warId="w" draftKey={`coc:draft:ash:w:b-${slot}:gate`} />;
  const { rerender } = render(view(1));
  const user = userEvent.setup();
  const editor = () => screen.getByLabelText("Solution code");
  await user.selectOptions(screen.getByLabelText("Language"), "javascript");
  await user.clear(editor());
  await user.type(editor(), "print(123)");
  expect(decodeURIComponent(screen.getByText("Download draft").getAttribute("href"))).toContain("print(123)");
  await user.click(button("Run sample"));
  rerender(view(2));
  expect(editor().value).not.toBe("print(123)");
  await act(async () => finish(output));
  expect(screen.queryByText("Sample passed")).toBeNull();
  rerender(view(1));
  expect(editor().value).toBe("print(123)");
  expect(screen.getByLabelText("Language").value).toBe("javascript");
});

it("restores a draft without recording a paste and only counts pastes inside the editor", async () => {
  const key = "test:paste-activity";
  localStorage.setItem(key+":python","print(42)");
  const submit = vi.fn();
  render(<CodeEditor problem={problem} draftKey={key} onSubmit={submit}/>);
  const code = screen.getByLabelText("Solution code");
  expect(code.value).toBe("print(42)");
  document.body.dispatchEvent(new Event("paste",{bubbles:true}));
  await userEvent.click(screen.getByRole("button",{name:/Submit solution/i}));
  expect(submit.mock.calls[0][0].telemetry.paste_count).toBe(0);
  code.dispatchEvent(new Event("paste",{bubbles:true}));
  await userEvent.click(screen.getByRole("button",{name:/Submit solution/i}));
  expect(submit.mock.calls[1][0].telemetry.paste_count).toBe(1);
  localStorage.removeItem(key+":python");
});
