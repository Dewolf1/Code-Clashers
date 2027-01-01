import { useState } from "react";
import { CheckCircle2, Lock, XCircle } from "lucide-react";
import SimilarityEvidence from "./SimilarityEvidence";
import { verdictLabel } from "@/lib/practice";

export default function PracticeResults({ result, running }) {
  const [selection, setSelection] = useState(null);
  if (running) return <p className="practice-result-idle" role="status">Judging your solution…</p>;
  if (!result) return <p className="practice-result-idle battle-muted">Submit a solution to see the judge results here.</p>;
  const tests = result.test_results || [];
  const passed = tests.filter((test) => test.passed).length;
  const accepted = result.status === "accepted";
  const selected = tests.find((test) => test.test_case_index === selection)
    || tests.find((test) => !test.passed && test.is_hidden === false)
    || tests.find((test) => !test.passed) || tests[0];
  const visible = selected?.is_hidden === false;
  const Icon = accepted ? CheckCircle2 : XCircle;

  return <section className="practice-results" aria-label="Submission result">
    <header data-accepted={accepted} role="status">
      <Icon size={24} aria-hidden="true" />
      <div><h3>{verdictLabel(result.status)}</h3><span>Last submission · {result.language} · {passed} / {tests.length} passed · {result.total_time_ms} ms runtime</span></div>
    </header>
    {result.diagnostic && <div className="practice-diagnostics"><h4>Compiler output</h4><pre>{result.diagnostic}</pre></div>}
    {tests.length > 0 && <div className="practice-test-grid">
      <div className="practice-case-list" role="group" aria-label="Test cases">
        {tests.map((test) => <button type="button" key={test.test_case_index}
          aria-pressed={selected === test} onClick={() => setSelection(test.test_case_index)}>
          <span>{test.is_hidden === false ? "Case" : "Hidden case"} {test.test_case_index + 1}</span>
          <small data-passed={test.passed}>{test.passed ? "Passed" : verdictLabel(test.verdict || "wrong_answer")}</small>
        </button>)}
      </div>
      {selected && <div className="practice-case-detail">
        <h4>{visible ? "Case" : "Hidden case"} {selected.test_case_index + 1} <small>{selected.time_ms} ms</small></h4>
        {visible ? <dl>
          <div><dt>Input</dt><dd><pre>{selected.input || "(empty)"}</pre></dd></div>
          <div><dt>Expected output</dt><dd><pre>{selected.expected_output || "(empty)"}</pre></dd></div>
          <div><dt>{selected.verdict && !["accepted", "wrong_answer"].includes(selected.verdict) ? "Program diagnostics" : "Your output"}</dt>
            <dd><pre>{selected.actual_output || "(empty)"}</pre></dd></div>
        </dl> : <p className="battle-muted"><Lock size={15} aria-hidden="true" /> {selected.is_hidden === true ? "The judge keeps input and output private for this case." : "Case details were unavailable for this saved submission."}</p>}
      </div>}
    </div>}
    <SimilarityEvidence report={result.integrity} />
  </section>;
}
