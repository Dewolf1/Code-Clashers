"use client";

import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import CodeEditor from "@/components/CodeEditor";
import BattleReport from "@/components/BattleReport";
import BattleTimer from "@/components/BattleTimer";
import ChallengeBrief from "@/components/ChallengeBrief";
import PracticeWorkspace from "@/components/PracticeWorkspace";
import { activeAttackers, attacksLeft, baseKey, battleMapUrl, battleSide, spellsForBase, WAR_SPELLS } from "@/lib/battle";
import { api } from "@/lib/api";

function useAttackPresence(warId, slot, uid, used, enabled) {
  useEffect(() => {
    if (!enabled) return;
    const session = crypto.getRandomValues(new Uint32Array(4)).join("-");
    const send = (action) => api.attackPresence(warId, { session, action, target_slot: slot, attempts_used: used });
    let stopped = false;
    let timer;
    async function pulse(action) {
      try {
        await send(action);
        action = "renew";
      } catch (error) {
        if (error.status === 410) action = "start";
        if (error.status === 403 || error.status === 409) return;
      }
      if (stopped) {
        void send("leave").catch(() => {});
      } else {
        timer = setTimeout(() => pulse(action), 15000);
      }
    }
    void pulse("start");
    return () => {
      stopped = true;
      clearTimeout(timer);
      void send("leave").catch(() => {});
    };
  }, [warId, slot, uid, used, enabled]);
}

function WarProblemView({ problemId, warId, targetKey }) {
  const [snapshotTime, setSnapshotTime] = useState(Date.now);
  const [war, setWar] = useState(null);
  const [player, setPlayer] = useState(null);
  const [battleError, setBattleError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [report, setReport] = useState(null);
  const inFlight = useRef(false);
  const [problem, setProblem] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionResult, setSubmissionResult] = useState(null);
  const [detailError, setDetailError] = useState("");

  useEffect(() => {
    let active = true;
    api.getProblem(problemId).then((data) => { if (active) setProblem(data); })
      .catch(() => { if (active) setDetailError("Challenge details are unavailable. Reload to retry."); });
    return () => { active = false; };
  }, [problemId]);

  useEffect(() => {
    let active = true;
    let timer;
    async function sync() {
      try {
        const [state, profile] = await Promise.all([api.getWar(warId), api.getMe()]);
        if (active) {
          setSnapshotTime(Date.now());
          setWar(state);
          setPlayer(profile);
          setBattleError("");
        }
      } catch (err) {
        if (active) setBattleError(err.message || "Unable to verify battle state.");
      } finally {
        if (active) timer = setTimeout(sync, 5000);
      }
    }
    sync();
    return () => { active = false; clearTimeout(timer); };
  }, [warId]);

  const side = war && battleSide(war, player);
  const target = war?.problems.find((base) => baseKey(base, war) === targetKey && base.problem_id === problemId);
  const modifiers = target ? spellsForBase(war, target).filter((spell) => spell.spell_type !== "recon") : [];
  const remaining = war && player ? attacksLeft(war, player.uid) : 0;
  const canAttack = Boolean(war && side && target && target.assigned_to_clan !== war[`clan_${side}_id`] &&
    remaining > 0 && war.status === "battle" && !battleError && problem && !report);

  const used = (war?.attacks_per_member ?? 2) - remaining;
  useAttackPresence(warId, target?.slot_position, player?.uid, used, canAttack && !submissionResult);
  const teammates = activeAttackers(war, target, snapshotTime).filter((entry) => entry.attacker_uid !== player?.uid);
  const warning = teammates.length ? `Already attacking this base · ${teammates.map((entry) => entry.attacker_name).join(", ")}` : "";

  async function handleSubmit({ code, language, telemetry }) {
    if (inFlight.current || !canAttack) return;
    if (warning && !window.confirm(`${warning}. Spend an attack anyway?`)) return;
    inFlight.current = true;
    setIsSubmitting(true);
    setSubmitError("");
    setSubmissionResult(null);
    try {
      const result = await api.submitCode({
        problem_id: problemId, language, source_code: code, war_id: warId,
        target_slot: target.slot_position, telemetry: telemetry || null,
      });
      setSubmissionResult(result);
      setReport(result);
      setWar((current) => current.attacks.some((attack) => attack.submission_id === result.submission_id)
        ? current
        : { ...current, attacks: [...current.attacks, { attacker_uid: player.uid, submission_id: result.submission_id }] });
    } catch (err) {
      setSubmitError(err.message || "Attack could not be confirmed. Check the battlefield before trying again.");
    } finally {
      inFlight.current = false;
      setIsSubmitting(false);
    }
  }

  const draftKey = player && target ? `coc:draft:${player.uid}:${warId}:${targetKey}:${problemId}` : null;
  return <div className="space-y-5">
    {(battleError || submitError || detailError) && <p className="battle-notice" role="alert">{submitError || battleError || detailError}</p>}
    {warning && canAttack && <p className="battle-notice" role="alert">{warning}</p>}
    <header className="battle-workspace__header">
      <div><Link href={battleMapUrl(warId, targetKey)} className="battle-text-link">← Battlefield</Link><h1>Attack Workspace</h1></div>
      <div className="battle-workspace__context">
        <div>
          <span className="battle-kicker">{target ? `Base ${target.slot_position} · ${target.title}` : war ? "Select an enemy base on the map" : "Checking battle status"}</span>
          {war && player && target && <p>{remaining} / {war.attacks_per_member ?? 2} attacks left · Launching spends one attempt</p>}
          {war && war.status !== "battle" && <p>{war.status === "ended" ? "This war has ended. Return to the battlefield for final results." : "Attacks open during Battle Day."}</p>}
          {war?.status === "battle" && target?.battle_order && <p className="battle-kicker">Order · {target.battle_order}</p>}
          {war?.status === "battle" && target?.tag && <p>Assigned to {target.tag}</p>}
          {modifiers.length > 0 && <p>Active spells · {modifiers.map((spell) => WAR_SPELLS[spell.spell_type]?.name).filter(Boolean).join(" · ")}</p>}
        </div>
        {war?.status === "battle" && war.battle_end && <BattleTimer battleDay targetTime={war.battle_end} label="Battle ends in" />}
      </div>
    </header>
    {problem ? <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="min-w-0 lg:col-span-5 lg:sticky lg:top-[76px] lg:max-h-[calc(100vh-96px)] lg:overflow-y-auto pr-1">
        <ChallengeBrief problem={problem} />
      </div>
      <div className="min-w-0 lg:col-span-7">
        {(player || battleError) && <CodeEditor key={draftKey || "war-editor"} problem={problem} warId={warId}
          onDraftChange={() => setSubmissionResult(null)} onSubmit={handleSubmit} isSubmitting={isSubmitting} submissionResult={submissionResult}
          attackDisabled={!canAttack} draftKey={draftKey} />}
      </div>
    </div> : !detailError && <p className="surface-panel p-6 battle-muted" role="status">Loading challenge…</p>}
    {report && target && <BattleReport report={report} target={target} targetKey={targetKey} warId={warId} onClose={() => setReport(null)} />}
  </div>;
}

export default function ProblemClientView({ problemId }) {
  const params = useSearchParams();
  const warId = params.get("warId");
  const targetKey = params.get("target");
  return warId ? <WarProblemView key={`${warId}:${targetKey}:${problemId}`} problemId={problemId} warId={warId} targetKey={targetKey} />
    : <PracticeWorkspace key={problemId} sprint={params.get("cup") === "sprint"} problemId={problemId} />;
}
