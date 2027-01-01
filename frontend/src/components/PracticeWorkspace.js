"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Braces, Check } from "lucide-react";
import BattleTimer from "./BattleTimer";
import CodeEditor from "./CodeEditor";
import ChallengeBrief from "./ChallengeBrief";
import PracticeDifficulty from "./PracticeDifficulty";
import { useUser } from "@/context/UserContext";
import { api } from "@/lib/api";
import { LANG_LABELS, practiceDraftKey, rememberPracticeDraft } from "@/lib/practice";
import { sounds } from "@/lib/sounds";
import "@/styles/practice.css";

function RematchComparison({ original, result }) {
  const metrics = [
    ["Stars", original.stars, result?.stars_earned, " ★"],
    ["Destruction", original.destruction, result?.destruction_pct, "%"],
    ["Runtime", original.runtime, result?.total_time_ms, " ms"],
  ];
  const supported = Object.hasOwn(LANG_LABELS, original.language);
  return <section className="practice-rematch" aria-label="Attack comparison">
    <h2>Practice rematch</h2>
    <p>Practice uses the current challenge tests and time limit. The original attack may have used defense traps, spells, or an earlier challenge version.</p>
    <p>{supported ? `Original language · ${LANG_LABELS[original.language]}.`
      : `${original.language ? "The recorded language is unsupported" : "No language was recorded"}. A fresh rematch starts in Python 3.`}</p>
    <table><thead><tr><th scope="col">Result</th><th scope="col">Original attack</th><th scope="col">Latest rematch</th></tr></thead>
      <tbody>{metrics.map(([label, before, after, unit]) => <tr key={label}><th scope="row">{label}</th>
        <td>{Number.isFinite(before) ? before + unit : "Unavailable"}</td><td>{Number.isFinite(after) ? after + unit : "—"}</td></tr>)}</tbody>
    </table>
    <p role="status">{result ? `Latest rematch · ${result.status.replaceAll("_", " ")}` : "Submit a solution to compare your result."}</p>
  </section>;
}

export default function PracticeWorkspace({ problemId, sprint, practiceRetry, rematch }) {
  const { user, loading } = useUser();
  const uid = user?.uid;
  const [detail, setDetail] = useState(null);
  const [retry, setRetry] = useState(0);
  const [saved, setSaved] = useState(null);
  const [currentRun, setCurrentRun] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const inFlight = useRef(false);
  const [match, setMatch] = useState(null);

  useEffect(() => {
    if (!sprint) return;
    let active = true;
    api.tournaments().then(({ events }) => {
      const game = events.find(event => event.id === "sprint")?.matches.find(item => item.status === "battle");
      if (active) setMatch(game || null);
    }).catch(() => { if (active) setMatch(null); });
    return () => { active = false; };
  }, [sprint, currentRun]);

  useEffect(() => {
    let active = true;
    api.getProblem(problemId).then((problem) => {
      if (active) setDetail({ problem, retry });
    }).catch((error) => {
      if (active) setDetail({ error, retry });
    });
    return () => { active = false; };
  }, [problemId, retry]);

  const isRematch = Boolean(rematch);
  useEffect(() => {
    if (!uid || isRematch) return;
    let active = true;
    api.getPracticeProgress(problemId).then((progress) => {
      if (active) setSaved({ uid, result: progress.latest_result, solved: Boolean(progress.entries[0]?.solved) });
    }).catch(() => { if (active) setSaved({ uid, error: true }); });
    return () => { active = false; };
  }, [uid, problemId, retry, isRematch]);

  const challenge = detail?.retry === retry ? detail : null;
  const problem = challenge?.problem;
  const savedResult = saved?.uid === uid ? saved?.result : null;
  const run = currentRun?.uid === uid ? currentRun : null;
  const result = run?.result || (rematch ? null : savedResult);
  const draftKey = rematch ? "coc:rematch:" + JSON.stringify([uid || null, rematch.warId, rematch.eventId, problemId])
    : practiceDraftKey(uid, problemId);
  const language = rematch?.original.language;
  const initialLanguage = Object.hasOwn(LANG_LABELS, language) ? language : "python";
  const solved = Boolean(run?.solved || (!rematch && saved?.uid === uid && saved?.solved));

  async function submit({ code, language, telemetry }) {
    if (!uid || inFlight.current) return;
    inFlight.current = true;
    setIsSubmitting(true);
    setSubmitError("");
    try {
      const response = await api.submitCode({ problem_id: problemId, language, source_code: code, telemetry, practice_retry: Boolean(practiceRetry), ...(rematch?.assignment && {review_assignment:rematch.assignment}) });
      const accepted = response.status === "accepted";
      setCurrentRun({ uid, result: response, solved: accepted || solved });
      if (accepted) sounds.playSuccess();
      else sounds.playFail();
    } catch (error) {
      setSubmitError(error.message || "The judge could not confirm this submission.");
    } finally {
      inFlight.current = false;
      setIsSubmitting(false);
    }
  }

  return <div className="practice-workspace">
    <Link href="/problems" className="battle-text-link"><ArrowLeft size={16} aria-hidden="true" /> Practice Arena</Link>
    {rematch && <RematchComparison original={rematch.original} result={run?.result} />}
    {practiceRetry && <p className="battle-muted">War review · This retry updates practice progress only.</p>}
    {sprint && <div className="flex items-center justify-between flex-wrap gap-2">
      <Link className="battle-text-link" href="/tournaments?cup=sprint">Ember Sprint · Return to bracket →</Link>
      {match && <BattleTimer targetTime={match.ends} label={match.problem === problemId ? "Match clock" : "Final already live"}/>}
    </div>}
    {!challenge ? <p className="practice-empty battle-muted" role="status">Loading challenge…</p>
      : !problem ? <p className="battle-notice" role="alert">{challenge.error.status === 404 ? "Challenge not found." : "The challenge could not be loaded."}
        {challenge.error.status !== 404 && <> <button onClick={() => setRetry((value) => value + 1)}>Retry</button></>}</p>
      : <>
        <header className="practice-workspace__head">
          <div><span className="battle-kicker"><Braces size={17} aria-hidden="true" /> Practice Workspace</span>
            <h1>{problem.title}</h1></div>
          <div className="practice-workspace__status"><PracticeDifficulty difficulty={problem.difficulty} />
            {solved && <span className="practice-complete"><Check size={16} aria-hidden="true" /> Solved</span>}
            {sprint && run?.result && <Link className="btn-primary" href="/tournaments?cup=sprint">Check match result →</Link>}
            {result && !practiceRetry && <Link className="battle-text-link" href="/quests">View rewards</Link>}
            {result && !solved && <span className="battle-muted">Attempted</span>}</div>
        </header>
        <a className="battle-text-link practice-jump" href="#practice-editor">Jump to editor</a>
        {!loading && !uid && <p className="battle-notice" role="status">Submitting requires an active session. You can still edit your draft and try sample inputs.</p>}
        {saved?.uid === uid && saved?.error && <p className="battle-notice" role="status">Saved submissions are unavailable. <button onClick={() => setRetry((value) => value + 1)}>Retry</button></p>}
        <div className="practice-workspace__grid">
          <ChallengeBrief problem={problem} practice />
          <div id="practice-editor" className="practice-workspace__editor">
            {loading ? <p className="practice-empty battle-muted" role="status">Preparing editor…</p>
              : <CodeEditor key={draftKey} initialLanguage={initialLanguage} problem={problem} onSubmit={submit}
                isSubmitting={isSubmitting} submissionResult={result} submissionError={submitError} attackDisabled={!uid}
                draftKey={draftKey} onDraftChange={rematch ? undefined : () => rememberPracticeDraft(uid, problemId)} />}
          </div>
        </div>
      </>}
  </div>;
}
