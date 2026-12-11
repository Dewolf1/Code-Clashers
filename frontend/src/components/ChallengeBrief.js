import { BookOpen } from "lucide-react";
import PracticeDifficulty from "./PracticeDifficulty";

export default function ChallengeBrief({ problem, practice = false }) {
  return <article className={practice ? "practice-brief" : "surface-panel p-6 space-y-5"} aria-label="Challenge description">
    <div className="challenge-meta">
      {!practice && <PracticeDifficulty difficulty={problem.difficulty} />}
      <span>{problem.category}</span>
      <span>{problem.time_limit_ms} ms · {Math.round(problem.memory_limit_kb / 1024)} MB</span>
    </div>
    {practice ? <h2><BookOpen size={20} aria-hidden="true" /> Problem Statement</h2>
      : <h2 className="text-3xl font-display text-[var(--color-ink)]">{problem.title}</h2>}
    <p className="challenge-description">{problem.description.split(/(`[^`]+`)/g).map((part, index) =>
      index % 2 ? <code key={index}>{part.slice(1, -1)}</code> : part)}</p>
    {(problem.examples || []).map((example, index) => <section className="challenge-example" key={index} aria-label={`Example ${index + 1}`}>
      <h3>Example {index + 1}</h3>
      <dl>
        <div><dt>Input</dt><dd><pre>{example.input}</pre></dd></div>
        <div><dt>Output</dt><dd><pre>{example.output}</pre></dd></div>
      </dl>
      {example.explanation && <p>{example.explanation}</p>}
    </section>)}
    {problem.constraints && <section className="challenge-example">
      <h3>Constraints</h3><pre>{problem.constraints}</pre>
    </section>}
  </article>;
}
