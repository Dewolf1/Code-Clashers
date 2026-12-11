"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Crosshair, Play, Shield, Swords } from "lucide-react";
import BattleTerritory from "./BattleTerritory";
import StarRating from "./StarRating";
import { baseKey } from "@/lib/battle";
import { runTrainingAttack, runTrainingCase, trainingLessons, trainingWar } from "@/lib/training";
import "@/styles/game-home.css";

const STEPS = ["Scout a base", "Run a sample", "Review your attack"];

export default function GuidedTraining() {
  const [step, setStep] = useState(0);
  const [selected, setSelected] = useState("b-1");
  const [sample, setSample] = useState(null);
  const [result, setResult] = useState(null);
  const panel = useRef(null);
  const target = trainingWar.problems.find((base) => baseKey(base, trainingWar) === selected);
  const lesson = target?.assigned_to_clan === trainingWar.clan_b_id ? trainingLessons[target.slot_position] : null;
  const testCase = lesson?.cases[0];
  const war = result && lesson ? {
    ...trainingWar,
    attacks: [{
      attacker_clan_id: trainingWar.clan_a_id,
      target_position: target.slot_position,
      problem_id: lesson.problemId,
      stars_earned: result.stars,
      destruction_pct: result.destruction,
    }],
  } : trainingWar;

  function showStep(next) {
    setStep(next);
    requestAnimationFrame(() => panel.current?.focus());
  }

  function restart() {
    setResult(null);
    setSample(null);
    setSelected("b-1");
    showStep(0);
  }

  return (
    <div className="arena-container training-page">
      <Link href="/" className="battle-text-link"><ArrowLeft size={16} aria-hidden="true" /> Home</Link>
      <header className="training-heading">
        <div><h1>Guided Battle Demo</h1><p>Use a worked solution to run a training attack.</p></div>
        <span className="training-guest"><Shield size={16} aria-hidden="true" /> No account needed</span>
      </header>
      <ol className="training-steps" aria-label="Demo progress">
        {STEPS.map((label, index) => <li key={label} aria-current={step === index ? "step" : undefined} data-done={step > index}>
          <span aria-hidden="true">{step > index ? <Check size={17} /> : index + 1}</span>{label}
        </li>)}
      </ol>

      <div className="training-layout">
        <section className="battle-field" aria-label="Training battlefield">
          <div className="battle-field__bar training-score">
            <span data-side="a">{trainingWar.clan_a_name} <strong>{result?.stars || 0} ★</strong></span>
            <span data-side="b"><strong>0 ★</strong> {trainingWar.clan_b_name}</span>
          </div>
          <div className="battle-field__terrain">
            {["a", "b"].map((side) => <BattleTerritory key={side} war={war} side={side} playerSide="a"
              selected={selected} latest={result ? selected : null} onSelect={setSelected} selectable={step === 0} />)}
          </div>
          <div className="battle-field__bar battle-field__footer"><span>{step === 0 ? "Select an enemy base to scout." : target.title}</span></div>
        </section>
        <section tabIndex={-1} ref={panel} className="training-panel" aria-label="Training orders">
          {step === 0 && <div className="training-orders">
            <span className="battle-kicker"><Crosshair size={16} aria-hidden="true" /> {lesson ? `Enemy Base 0${target.slot_position}` : "Allied Base"}</span>
            <h2>{target.title}</h2>
            {lesson ? <>
              <p>{lesson.objective}</p>
              <button type="button" className="btn-primary" onClick={() => showStep(1)}>Scout target <ArrowRight size={17} aria-hidden="true" /></button>
            </> : <p>Choose a base in enemy territory to start the demo.</p>}
          </div>}
          {step === 1 && lesson && <div className="training-orders">
            <h2>{lesson.title}</h2><p>{lesson.objective}</p>
            <pre className="training-code"><code>{lesson.source}</code></pre>
            <dl className="training-example">
              <div><dt>Sample input</dt><dd>{testCase.args.map((arg) => JSON.stringify(arg)).join(", ")}</dd></div>
              <div><dt>Expected output</dt><dd>{JSON.stringify(testCase.expected)}</dd></div>
              {sample && <div role="status"><dt>{sample.passed ? "Sample passed" : "Sample result"}</dt><dd>{sample.actual ?? "No output"}</dd></div>}
            </dl>
            <div className="training-actions">
              {!sample && <button type="button" className="btn-primary" onClick={() => setSample(runTrainingCase(lesson, testCase))}>
                <Play size={17} aria-hidden="true" /> Run sample
              </button>}
              {sample && <button type="button" className="btn-primary" onClick={() => {
                setResult(runTrainingAttack(lesson));
                showStep(2);
              }}><Swords size={17} aria-hidden="true" /> Launch training attack</button>}
              <button type="button" className="battle-text-link" onClick={() => { setSample(null); showStep(0); }}>Choose another base</button>
            </div>
          </div>}
          {step === 2 && result && lesson && <div className="training-orders" role="status">
            <span className="battle-kicker">Training attack complete</span>
            <h2>{result.stars === 3 ? "Three-Star Strike" : "Attack Report"}</h2>
            <StarRating stars={result.stars} size={37} animate />
            <p>{result.passed} / {result.total} cases passed · {result.destruction}% destruction</p>
            <div className="training-actions">
              <Link className="btn-primary" href={`/problems/${lesson.problemId}`}>Practice this challenge <ArrowRight size={17} aria-hidden="true" /></Link>
              <Link className="btn-secondary" href="/clans">Find a clan</Link>
            </div>
            <button type="button" className="battle-text-link" onClick={restart}>Play again</button>
          </div>}
        </section>
      </div>
    </div>
  );
}
