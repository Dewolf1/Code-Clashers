"use client";

import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { saveDraft, warDraftKey } from "@/lib/editor-drafts";
import CodeEditor from "@/components/CodeEditor";
import BattleReport from "@/components/BattleReport";
import BattleTimer from "@/components/BattleTimer";
import ChallengeBrief from "@/components/ChallengeBrief";
import PracticeWorkspace from "@/components/PracticeWorkspace";
import { activeAttackers, attacksLeft, baseKey, battleMapUrl, battleSide, bestAttack, reservationAt, spellsForBase, spellInfo } from "@/lib/battle";
import { watchWarSnapshot } from "@/lib/war-sync";
import useClanPresence from "@/hooks/useClanPresence";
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

function workspaceTarget(state, key, problemId) {
  return state.problems.find((base) => baseKey(base, state) === key && base.problem_id === problemId);
}

function targetIntel(war, target, uid, now) {
  if (!target) return {};
  const hit = bestAttack(target, war);
  const stars = hit?.stars_earned ?? 0;
  const destruction = hit?.destruction_pct ?? 0;
  const gain = stars < 3 ? `${3 - stars} more ★ available`
    : destruction < 100 ? "No more stars · Improve destruction to help break a tie"
      : "Fully cleared · No more stars or destruction available";
  const best = hit ? `${hit.attacker_name || hit.attacker_uid} earned ${stars} ★ · ${destruction}%` : "Unattacked";
  const attackers = activeAttackers(war, target, now).filter((entry) => entry.attacker_uid !== uid);
  const claim = reservationAt(target, now);
  const presence = [
    attackers.length && `Already attacking this base · ${attackers.map((entry) => entry.attacker_name).join(", ")}`,
    claim && claim.uid !== uid && `Reserved by ${claim.name}`,
  ].filter(Boolean).join(" · ");
  const caution = [
    presence,
    target.battle_order === "Hold" && "Hold order · Wait for leader approval",
    target.assigned_warrior_uid && target.assigned_warrior_uid !== uid && `Assigned to ${target.tag || "another warrior"}`,
    stars === 3 && gain,
  ].filter(Boolean).join(" · ");
  const spells = spellsForBase(war, target).filter((spell) => spell.spell_type !== "recon")
    .map((spell, _, effects) => spellInfo(war, effects, spell.spell_type)).filter(Boolean);
  const orders = [
    target.battle_order && `Order · ${target.battle_order}${target.battle_order === "Hold" ? " · Wait for leader approval" : ""}`,
    target.assigned_warrior_uid === uid ? "Assigned to you" : target.tag && `Assigned to ${target.tag}`,
  ].filter(Boolean).join(" · ");
  return { best, gain, caution, orders, spells, presence };
}

function tacticalChanges(previous, next) {
  if (!previous) return "";
  const changes = [];
  if (previous.best !== next.best) changes.push(next.best || "Target unavailable");
  if (previous.orders !== next.orders) changes.push(next.orders || "Orders cleared");
  if (previous.presence !== next.presence && next.presence) changes.push(next.presence);
  if (JSON.stringify(previous.spells) !== JSON.stringify(next.spells)) {
    changes.push(next.spells?.map((spell) => spell.name).join(", ") || "Spells cleared");
  }
  return changes.join(" · ");
}

function eligible(war, profile, target) {
  const side = battleSide(war, profile);
  return side && target && target.assigned_to_clan !== war[`clan_${side}_id`] &&
    war.status === "battle" && !(Date.parse(war.battle_end) <= Date.now()) && attacksLeft(war, profile.uid) > 0;
}

function WarProblemView({ problemId, warId, targetKey }) {
  const [now, setNow] = useState(Date.now);
  const [war, setWar] = useState(null);
  const [player, setPlayer] = useState(null);
  const [battleError, setBattleError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [report, setReport] = useState(null);
  const inFlight = useRef(false);
  const sync = useRef(null);
  const [problem, setProblem] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionResult, setSubmissionResult] = useState(null);
  const [detailError, setDetailError] = useState("");
  const [update, setUpdate] = useState("");
  const [temporary, setTemporary] = useState(false);

  useEffect(() => {
    let active = true;
    api.getProblem(problemId).then((data) => { if (active) setProblem(data); })
      .catch(() => { if (active) setDetailError("Challenge details are unavailable. Reload to retry."); });
    return () => { active = false; };
  }, [problemId]);

  useEffect(() => {
    let owner;
    let lastIntel;
    const stale = () => setBattleError("Battle data is stale. Reconnect to launch.");
    const watcher = watchWarSnapshot(
      () => Promise.all([api.getWar(warId), api.getMe()]),
      ([state, profile]) => {
        owner ??= profile.uid;
        if (owner !== profile.uid) {
          setBattleError("Warrior changed. Return to the battlefield to start a new session.");
          return;
        }
        if (!navigator.onLine) return stale();
        const timestamp = Date.now();
        const base = workspaceTarget(state, targetKey, problemId);
        const current = targetIntel(state, base, profile.uid, timestamp);
        const changes = tacticalChanges(lastIntel, current);
        if (changes) setUpdate(changes);
        lastIntel = current;
        setNow(timestamp);
        setWar(state);
        setPlayer(profile);
        setBattleError("");
      }, stale,
    );
    sync.current = watcher;
    const refresh = () => void watcher.refresh();
    const stream = typeof EventSource === "function" ? api.warEvents(warId) : null;
    if (stream) {
      stream.onmessage = refresh;
      stream.onopen = refresh;
      stream.onerror = stale;
    }
    window.addEventListener("offline", stale);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    refresh();
    return () => {
      watcher.stop();
      stream?.close();
      window.removeEventListener("offline", stale);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [warId, targetKey, problemId]);

  useEffect(() => {
    if (!war?.battle_end || war.status !== "battle") return;
    const delay = Date.parse(war.battle_end) - Date.now();
    if (!(delay > 0)) return;
    const timer = setTimeout(() => {
      setNow(Date.now());
      void sync.current.refresh();
    }, delay + 1);
    return () => clearTimeout(timer);
  }, [war?.battle_end, war?.status]);

  const target = war && workspaceTarget(war, targetKey, problemId);
  const intel = targetIntel(war, target, player?.uid, now);
  const remaining = war && player ? attacksLeft(war, player.uid) : 0;
  const ended = war?.status === "ended" || Date.parse(war?.battle_end) <= now;
  const canAttack = Boolean(war && player && eligible(war, player, target) && !ended && !battleError && problem && !report);
  const used = (war?.attacks_per_member ?? 2) - remaining;
  useClanPresence(warId, canAttack && !submissionResult ? player.uid : null, war?.status, "coding", targetKey);
  useAttackPresence(warId, target?.slot_position, player?.uid, used, canAttack && !submissionResult);

  async function handleSubmit({ code, language, telemetry }) {
    if (inFlight.current || !canAttack) return;
    if (intel.caution && !window.confirm(`${intel.caution}. Spend an attack anyway?`)) return;
    inFlight.current = true;
    setIsSubmitting(true);
    setSubmitError("");
    try {
      const latest = await sync.current.verify();
      if (!latest || !navigator.onLine) return;
      const [state, profile] = latest;
      const base = workspaceTarget(state, targetKey, problemId);
      if (profile.uid !== player.uid || !eligible(state, profile, base)) return;
      const fresh = targetIntel(state, base, profile.uid, Date.now());
      const changed = tacticalChanges(intel, fresh);
      if (changed && !window.confirm([`Target updated · ${fresh.best}`, fresh.gain, fresh.orders,
        fresh.caution, ...fresh.spells.map((spell) => spell.description), "Spend an attack anyway?"].filter(Boolean).join("\n"))) return;
      if (!eligible(state, profile, base)) return;
      setSubmissionResult(null);
      const result = await api.submitCode({
        problem_id: problemId, language, source_code: code, war_id: warId,
        target_slot: target.slot_position, telemetry: telemetry || null,
      });
      setSubmissionResult(result);
      saveDraft(draftKey, "resume", JSON.stringify({submitted:true}));
      setReport(result);
      void sync.current.refresh();
    } catch (err) {
      setSubmitError(err.message || "Attack could not be confirmed. Check the battlefield before trying again.");
      void sync.current.refresh();
    } finally {
      inFlight.current = false;
      setIsSubmitting(false);
    }
  }

  function guardNavigation(event) {
    if (inFlight.current || (temporary && !window.confirm("Draft is only in this tab. Leave without downloading a copy?"))) {
      event.preventDefault();
    }
  }

  const alternatives = canAttack ? war.problems.filter((base) => {
    if (base === target || base.assigned_to_clan !== target.assigned_to_clan || !base.problem_id) return false;
    const best = bestAttack(base, war);
    return !(best?.stars_earned === 3 && best.destruction_pct === 100);
  }) : [];
  const draftKey = player ? warDraftKey(player.uid, warId, targetKey, problemId) : null;
  return <div className="space-y-5 attack-workspace">
    <header className="battle-workspace__header">
      <div><Link onClick={guardNavigation} href={battleMapUrl(warId, targetKey)} className="battle-text-link">← Battlefield</Link><h1>Attack Workspace</h1></div>
      {target && <span className="battle-kicker">Base {target.slot_position} · {target.title}</span>}
      {alternatives.length > 0 && !isSubmitting && <details className="attack-switch">
        <summary>Switch target</summary>
        {alternatives.map((base) => {
          const key = baseKey(base, war);
          const next = targetIntel(war, base, player.uid, now);
          return <Link key={key} prefetch={false} onClick={guardNavigation}
            href={`/problems/${encodeURIComponent(base.problem_id)}?${new URLSearchParams({ warId, target: key })}`}>
            Base {base.slot_position} · {base.title} · {next.gain}
            {next.caution && <small>{next.caution}</small>}
          </Link>;
        })}
      </details>}
    </header>
    {war && <section className="attack-score" aria-label="Live battle score">
      {["a", "b"].map((team) => <div key={team} data-side={team}>
        <strong>{war[`clan_${team}_name`]}</strong>
        <span>{war[`clan_${team}_stars`]} ★ · {war[`clan_${team}_destruction`]}%</span>
      </div>)}
      {war.status === "battle" && war.battle_end && <BattleTimer battleDay targetTime={war.battle_end} label="Battle ends in" />}
      <strong>{remaining} / {war.attacks_per_member ?? 2} attacks left</strong>
      {battleError ? <p role="alert">{battleError}</p> : ended ? <p>Battle closed</p>
        : update && <button type="button" className="attack-update" onClick={() => {
          document.getElementById("attack-intel")?.focus();
          setUpdate("");
        }}>Target update · {update} →</button>}
    </section>}
    {!war && battleError && <p className="battle-notice" role="alert">{battleError}</p>}
    {(submitError || detailError) && <p className="battle-notice" role="alert">{submitError || detailError}</p>}
    <section id="attack-intel" tabIndex={-1} className="attack-intel" aria-live="polite" aria-label="Target updates">
      {war && !target && <p>Select an enemy base on the map.</p>}
      {ended ? <p>This war has ended. Return to the battlefield for final results.</p>
        : war && war.status !== "battle" ? <p>Attacks open during Battle Day.</p>
        : war && !remaining ? <p>No attacks left. You can still review your code.</p> : null}
      {target && <>
        <strong>{intel.best} · {intel.gain}</strong>
        {intel.orders && <p>{intel.orders}</p>}
        {intel.spells.map((spell) => <p key={spell.name}>{spell.name} · {spell.description}</p>)}
        {intel.presence && canAttack && <p className="battle-notice">{intel.presence}</p>}
      </>}
    </section>
    {problem ? <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="min-w-0 lg:col-span-5 lg:sticky lg:top-[155px] lg:max-h-[calc(100vh-175px)] lg:overflow-y-auto pr-1">
        <ChallengeBrief problem={problem} />
      </div>
      <div className="min-w-0 lg:col-span-7">
        {player && <CodeEditor assignedWarrior={target?.assigned_warrior_uid} onStorageFailure={setTemporary} key={draftKey || "war-editor"} problem={problem} warId={warId}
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
    : <PracticeWorkspace key={problemId} practiceRetry={params.get("retry") === "war"} sprint={params.get("cup") === "sprint"} problemId={problemId} />;
}
