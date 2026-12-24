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
import { practiceDraftKey, rememberPracticeDraft } from "@/lib/practice";
import { sounds } from "@/lib/sounds";
import "@/styles/practice.css";

export default function PracticeWorkspace({ problemId, sprint, practiceRetry }) {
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

  useEffect(() => {
    if (!uid) return;
    let active = true;
    api.getPracticeProgress(problemId).then((progress) => {
      if (active) setSaved({ uid, result: progress.latest_result, solved: Boolean(progress.entries[0]?.solved) });
    }).catch(() => { if (active) setSaved({ uid, error: true }); });
    return () => { active = false; };
  }, [uid, problemId, retry]);

  const challenge = detail?.retry === retry ? detail : null;
  const problem = challenge?.problem;
  const savedResult = saved?.uid === uid ? saved?.result : null;
  const run = currentRun?.uid === uid ? currentRun : null;
  const result = run?.result || savedResult;
  const solved = Boolean(run?.solved || (saved?.uid === uid && saved?.solved));

  async function submit({ code, language, telemetry }) {
    if (!uid || inFlight.current) return;
    inFlight.current = true;
    setIsSubmitting(true);
    setSubmitError("");
    try {
      const response = await api.submitCode({ problem_id: problemId, language, source_code: code, telemetry, practice_retry: Boolean(practiceRetry) });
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
            {result && <Link className="battle-text-link" href="/quests">View rewards</Link>}
            {result && !solved && <span className="battle-muted">Attempted</span>}</div>
        </header>
        <a className="battle-text-link practice-jump" href="#practice-editor">Jump to editor</a>
        {!loading && !uid && <p className="battle-notice" role="status">Submitting requires an active session. You can still edit your draft and try sample inputs.</p>}
        {saved?.uid === uid && saved?.error && <p className="battle-notice" role="status">Saved submissions are unavailable. <button onClick={() => setRetry((value) => value + 1)}>Retry</button></p>}
        <div className="practice-workspace__grid">
          <ChallengeBrief problem={problem} practice />
          <div id="practice-editor" className="practice-workspace__editor">
            {loading ? <p className="practice-empty battle-muted" role="status">Preparing editor…</p>
              : <CodeEditor key={practiceDraftKey(uid, problemId)} problem={problem} onSubmit={submit}
                isSubmitting={isSubmitting} submissionResult={result} submissionError={submitError} attackDisabled={!uid}
                draftKey={practiceDraftKey(uid, problemId)} onDraftChange={() => rememberPracticeDraft(uid, problemId)} />}
          </div>
        </div>
      </>}
  </div>;
}
