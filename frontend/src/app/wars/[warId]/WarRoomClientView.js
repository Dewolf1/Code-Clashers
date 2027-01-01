"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronRight, Crown, Crosshair, Shield, Swords, RotateCw, Flag, ClipboardList } from "lucide-react";
import { sounds } from "@/lib/sounds";
import useClanPresence from "@/hooks/useClanPresence";
import { api } from "@/lib/api";
import { summarizeMissedActivity, watchWarSnapshot } from "@/lib/war-sync";
import { useUser } from "@/context/UserContext";
import { activeAttackers, attackDebrief, attacksLeft, battleActivity, battleImpact, baseKey, battleSide, bestAttack, recommendTargets, reservationAt } from "@/lib/battle";
import { DefensePressure, DefenseReview } from "@/components/DefenseIntel";
import ClutchMode from "@/components/ClutchMode";
import WarIntro from "@/components/WarIntro";
import CommandDashboard from "@/components/CommandDashboard";
import WarriorSpecialization from "@/components/WarriorSpecialization";
import StrategyBoard from "@/components/StrategyBoard";
import ClanBattlePlan from "@/components/ClanBattlePlan";
import BattleTimer from "@/components/BattleTimer";
import StarRating from "@/components/StarRating";
import BattleCamera from "@/components/BattleCamera";
import BattleEnvironment from "@/components/BattleEnvironment";
import BattleTerritory, { BattleCastle, matchesTacticalFilter } from "@/components/BattleTerritory";
import AttackHandoff from "@/components/AttackHandoff";
import WarChatHUD from "@/components/WarChatHUD";
import { unfinishedDraft, warDraftKey } from "@/lib/editor-drafts";
import { LANG_LABELS } from "@/lib/practice";
import TargetComparison from "@/components/TargetComparison";
import TargetWatchlist from "@/components/TargetWatchlist";
import ClanReview from "@/components/ClanReview";
import { ClanAttackAvailability, BaseAttackHistory, BattleFeed, BattleSpells, SpectatorSpellEffects, WarResults } from "@/components/BattleDay";
import PreparationPanel, { ReconReport } from "@/components/PreparationPanel";
import "@/styles/preparation.css";
import "@/styles/battle-day.css";

function BattleOrders({ warId, target, roster, offline, onRefresh }) {
  const [order, setOrder] = useState(target.battle_order || "");
  const [warrior, setWarrior] = useState(target.assigned_warrior_uid || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const orderChanged = order !== (target.battle_order || "");
  const warriorChanged = warrior !== (target.assigned_warrior_uid || "");

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api.tagTarget(warId, {
        slot_position: target.slot_position,
        ...(orderChanged && { battle_order: order || null }),
        ...(warriorChanged && { assigned_to: warrior || null }),
      });
      onRefresh();
    } catch (err) {
      setError(err.message || "Could not update orders.");
    } finally {
      setSaving(false);
    }
  }

  return <form className="battle-orders prep-form" aria-label="Battle orders" onSubmit={save}>
    <span className="battle-kicker">Battle orders</span>
    <div className="battle-feed__filters" role="group" aria-label="Target order">
      {["Priority", "Hold", "Cleanup"].map((value) =>
        <button key={value} type="button" aria-pressed={order === value} disabled={saving}
          onClick={() => setOrder(order === value ? "" : value)}>{value}</button>)}
    </div>
    {order && <button className="battle-text-link" type="button" disabled={saving} onClick={() => setOrder("")}>Clear order</button>}
    <label>Assigned warrior
      <select disabled={saving || !roster?.length} value={warrior} onChange={(event) => setWarrior(event.target.value)}>
        <option value="">Unassigned</option>
        {warrior && !roster?.some((member) => member.uid === warrior) && <option value={warrior}>{target.tag}</option>}
        {roster?.map((member) => <option key={member.uid} value={member.uid}>{member.name}</option>)}
      </select>
    </label>
    <button className="btn-secondary" disabled={offline || saving || !(orderChanged || warriorChanged)}>
      {saving ? "Sending…" : "Send orders"}
    </button>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function TargetPlan({ warId, target, claim, user, available, offline, onRefresh }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function update(action) {
    setSaving(true);
    setError("");
    try {
      await api.updateTargetPlan(warId, {
        territory: target.assigned_to_clan, slot_position: target.slot_position,
        version: target.plan_version ?? 0, action,
      });
    } catch (err) {
      setError(err.message || "Could not update this target.");
    } finally {
      await onRefresh();
      setSaving(false);
    }
  }

  const mine = target.assigned_warrior_uid === user.uid;
  const pending = mine && target.assignment_status === "pending";
  const open = !target.assigned_warrior_uid && !claim && available;
  if (!claim && !target.assignment_status && !open && !error) return null;
  return <section className="target-plan" aria-label="Target plan">
    {target.assignment_status && <strong>Assignment {target.assignment_status}</strong>}
    {claim && <strong>{claim.label}</strong>}
    <fieldset disabled={offline || saving}>
      {open && <button type="button" onClick={() => update("reserve")}>Reserve for 5 min</button>}
      {claim?.uid === user.uid && <button type="button" onClick={() => update("release")}>Release reservation</button>}
      {pending && <>
        <button type="button" onClick={() => update("accept")}>Accept assignment</button>
        <button type="button" onClick={() => update("decline")}>Decline</button>
      </>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </section>;
}

function TargetSuggestions({ war, user, now, remaining, onInspect }) {
  const targets = recommendTargets(war, user, now);
  if (!targets.length) return null;

  return <section className="battle-suggestions" aria-label="Recommended targets">
    <h2 className="battle-kicker"><Crosshair size={15} aria-hidden="true" />
      {remaining === 1 ? "Recommended final attack" : "Recommended targets"}
    </h2>
    <div>
      {targets.map(({ base, available, reason }) => (
        <button type="button" key={base.slot_position} onClick={() => onInspect(baseKey(base, war))}>
          <span className="battle-suggestions__slot"><span className="sr-only">Base </span>{String(base.slot_position).padStart(2, "0")}</span>
          <span>
            <strong>{base.title}</strong>
            <small>{[base.assigned_warrior_uid && "Your assignment", base.battle_order, base.difficulty,
              `+${available} ★ available`].filter(Boolean).join(" · ")}</small>
            <span>{reason}</span>
          </span>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      ))}
    </div>
  </section>;
}

function ScorePreview({ war, target, best }) {
  const [stars, setStars] = useState(3);
  const defense = target.assigned_to_clan === war.clan_a_id ? "a" : "b";
  const attack = defense === "a" ? "b" : "a";
  const added = Math.max(0, stars - (best?.stars_earned ?? 0));
  const projected = war[`clan_${attack}_stars`] + added;
  const opposing = war[`clan_${defense}_stars`];
  const clan = war[`clan_${attack}_name`];

  return <section className="battle-score-preview" aria-label="Score preview">
    <h3 className="battle-kicker">Score preview</h3>
    <p>What if {clan} earns this many stars?</p>
    <div className="battle-feed__filters" role="group" aria-label="Hypothetical attack stars">
      {[0, 1, 2, 3].map((value) => <button type="button" key={value} aria-pressed={stars === value}
        aria-label={`${value} ${value === 1 ? "star" : "stars"}`} onClick={() => setStars(value)}>{value} ★</button>)}
    </div>
    <div aria-live="polite" aria-atomic="true">
      <strong>{clan} {projected} · {war[`clan_${defense}_name`]} {opposing}</strong>
      <p>+{added} {added === 1 ? "star" : "stars"} to {clan}. {projected === opposing
        ? "Stars would be tied. Higher clan destruction breaks the tie. Equal destruction is a draw."
        : `${clan} would ${projected > opposing ? "lead" : "trail"} by ${Math.abs(projected - opposing)}.`}</p>
    </div>
  </section>;
}

const MAP_FILTERS = [
  ["all", "All bases"],
  ["stars", "Stars available"],
  ["assigned", "My assigned targets"],
  ["spells", "Active spells"],
];

const PHASE = { battle: "Battle Day", preparation: "Preparation Day", ended: "War complete", searching: "Searching" };

function OpeningBriefing({ war, target, onInspect }) {
  const briefing = war.opening_briefing;
  const storageKey = "coc:battle-briefing:" + JSON.stringify([war.war_id, briefing.uid]);
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(storageKey) === "seen"; } catch { return false; }
  });
  function dismiss() {
    setDismissed(true);
    try { localStorage.setItem(storageKey, "seen"); } catch { /* Dismiss for this visit. */ }
  }
  if (dismissed) return null;
  const role = war.arsenal?.specialization;
  return <section className="prep-orders" aria-label="Battle Day briefing">
    <span className="battle-kicker">Battle Day briefing</span>
    <h2>{target ? `First target · Base ${target.slot_position} · ${target.title}` : "Awaiting a target assignment"}</h2>
    <p>Locked role · {role?.options?.[role.role]?.name || "No role recorded"}</p>
    <p>Clan plan · {briefing.plan_name || "No plan published yet"}</p>
    {briefing.plan_notes && <p>{briefing.plan_notes}</p>}
    <div className="strategy-actions">{target && <button className="btn-primary" onClick={() => onInspect(baseKey(target, war))}>Inspect first target</button>}
      <button className="btn-secondary" onClick={dismiss}>Dismiss briefing</button></div>
  </section>;
}

export default function WarRoomClientView({ warId }) {
  const params = useSearchParams();
  const reportId = params.get("report");
  const { refreshUser } = useUser();
  const [focusMode, setFocusMode] = useState(false);
  const [showPanels, setShowPanels] = useState(false);
  useEffect(() => {
    try { setFocusMode(localStorage.getItem("coc:battle-focus") === "on"); } catch { /* Storage is optional. */ }
  }, []);
  function toggleFocus() {
    const next = !focusMode;
    setFocusMode(next);
    setShowPanels(false);
    try { localStorage.setItem("coc:battle-focus", next ? "on" : "off"); } catch { /* Keep the session preference. */ }
  }
  const [pingHost, setPingHost] = useState(null);
  const [pings, setPings] = useState([]);
  const [now, setNow] = useState(Date.now);
  const [war, setWar] = useState(null);
  const [user, setUser] = useState(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [selection, setTargetSelection] = useState(null);
  const [inspecting, setInspecting] = useState(Boolean(params.get("target") || reportId));
  const [sheet, setSheet] = useState(() => params.get("target") || reportId ? "expanded" : "closed");
  const sheetLauncher = useRef(null);
  const mapRef = useRef(null);
  const intelRef = useRef(null);
  const [impact, setImpact] = useState(null);
  const [recentBases, setRecentBases] = useState(null);
  const [listView, setListView] = useState(false);
  const [comparison, setComparison] = useState(null);
  const compareRef = useRef(null);
  const [mapFilter, setMapFilter] = useState("all");
  const [spectatorSide, setSpectatorSide] = useState("a");
  const [sawPreparation, setSawPreparation] = useState(false);
  const [roster, setRoster] = useState(null);
  const [streamOnline, setStreamOnline] = useState(false);
  const [trainingReset, setTrainingReset] = useState(false);
  const [trainingError, setTrainingError] = useState("");
  const demo = warId === "demo_war";

  const [catchUp, setCatchUp] = useState(null);
  const missedUpdates = useRef(false);
  const streamInterrupted = useRef(false);
  const syncRef = useRef(null);
  const visibleTarget = useRef(null);

  useEffect(() => {
    let previousEvents = null;
    let lastSeen = null;
    const markAway = () => { missedUpdates.current = true; };
    let highlightTimer;
    let impactTimer;
    const sync = watchWarSnapshot(
      () => api.getWar(warId),
      (nextWar) => {
        const activity = battleActivity(nextWar);
        const events = new Set(activity.map(({ type, id }) => `${type}:${id}`));
        if (previousEvents && nextWar.status === "battle") {
          const fresh = activity.filter(({ type, id, base }) => base && !previousEvents.has(`${type}:${id}`));
          const touched = new Set(fresh.map(({ base }) => baseKey(base, nextWar)));
          const live = !document.hidden && navigator.onLine !== false && !missedUpdates.current && !streamInterrupted.current;
          const reset = lastSeen?.war.battle_start !== nextWar.battle_start;
          if (!live || reset) {
            setImpact(null);
          } else if (lastSeen?.war.status === "battle" && fresh.length) {
            const result = battleImpact(lastSeen.war, nextWar, fresh.filter((event) => event.type === "attack"));
            if (result) {
              setImpact(result);
              clearTimeout(impactTimer);
              impactTimer = setTimeout(() => setImpact(null), 4200);
              if (result.leader) sounds.playBattleCue("lead");
              else if (result.stars) sounds.playBattleCue("stars", result.stars);
            }
          }
          if (touched.size) {
            const currentTarget = visibleTarget.current;
            if (currentTarget) setTargetSelection((selected) => selected || currentTarget);
            setRecentBases(touched);
            clearTimeout(highlightTimer);
            highlightTimer = setTimeout(() => setRecentBases(null), 8000);
          }
        }
        if (document.hidden || navigator.onLine === false) {
          markAway();
        } else if (!streamInterrupted.current || nextWar.status === "ended" || !lastSeen) {
          if (missedUpdates.current && lastSeen) {
            setCatchUp(summarizeMissedActivity(lastSeen, nextWar, activity));
          }
          missedUpdates.current = false;
          lastSeen = { events, war: nextWar };
        }
        previousEvents = events;
        setNow(Date.now());
        setWar(nextWar);
        if (nextWar.status === "preparation") setSawPreparation(true);
        setError("");
      },
      (err) => { markAway(); setError(err.message || "Unable to reach the war server."); },
    );
    syncRef.current = sync;
    const wake = () => {
      if (document.hidden) markAway();
      else void sync.refresh();
    };
    window.addEventListener("offline", markAway);
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      sync.stop();
      clearTimeout(impactTimer);
      clearTimeout(highlightTimer);
      window.removeEventListener("offline", markAway);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [warId]);

  useEffect(() => {
    void syncRef.current?.refresh();
  }, [warId, revision]);

  useEffect(() => {
    let active = true;
    api.getMe().then((profile) => { if (active) setUser(profile); }).catch(() => {
      if (active) setUser(null);
    });
    return () => { active = false; };
  }, [warId]);

  const preparing = war?.status === "preparation";
  const battling = war?.status === "battle";
  const ended = war?.status === "ended";
  const tracking = battling && (Boolean(war.battle_end) || war.active_attacks?.length > 0 || war.problems.some((base) => base.reservation));
  useEffect(() => {
    if (!tracking) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [tracking]);
  const hasRating = Boolean(ended && war.contributions?.some((row) => row.uid === user?.uid && row.rating));
  const deadline = preparing ? war.preparation_end : battling ? war.battle_end : null;

  useEffect(() => {
    if (!battling) return;
    const stream = api.warEvents(warId);
    let refresh;
    const queueRefresh = () => {
      clearTimeout(refresh);
      refresh = setTimeout(() => void syncRef.current?.refresh(), 100);
    };
    stream.onopen = () => {
      streamInterrupted.current = false;
      setStreamOnline(true);
      void syncRef.current?.refresh();
    };
    stream.onerror = () => {
      streamInterrupted.current = true;
      missedUpdates.current = true;
      setStreamOnline(false);
    };
    stream.onmessage = ({ data }) => {
      try {
        const { type } = JSON.parse(data);
        if (["attack_presence", "attack_result", "spell_cast", "phase_changed", "demo_reset"].includes(type)) queueRefresh();
      } catch {
        // The next snapshot also recovers from malformed event frames.
      }
    };
    return () => { stream.close(); clearTimeout(refresh); };
  }, [battling, warId]);
  useEffect(() => {
    if (!deadline) return;
    const delay = Date.parse(deadline) - Date.now();
    if (delay <= 0) return;
    const timer = setTimeout(() => setRevision((value) => value + 1), delay + 100);
    return () => clearTimeout(timer);
  }, [deadline]);

  const side = war ? battleSide(war, user) : null;
  const memberList = JSON.stringify(war?.planning_members);
  const needsRoster = !demo && Boolean(side && user?.clan_id && (preparing || battling));
  useEffect(() => {
    if (!needsRoster) return;
    let active = true;
    api.getWarLobby().then((lobby) => {
      if (active) setRoster(lobby.war?.war_id === warId ? lobby.roster : []);
    }).catch(() => { if (active) setRoster([]); });
    return () => { active = false; };
  }, [needsRoster, user?.clan_id, warId, revision, memberList]);

  useEffect(() => {
    if (hasRating) refreshUser();
  }, [hasRating, refreshUser]);

  const remaining = war ? attacksLeft(war, user?.uid) : 0;
  const enemy = side === "a" ? "b" : "a";
  const alliedBases = side ? war.problems.filter((base) => base.assigned_to_clan === war[`clan_${side}_id`]) : [];
  const enemyBases = side ? war.problems.filter((base) => base.assigned_to_clan === war[`clan_${enemy}_id`]) : [];
  const armed = alliedBases.filter((base) => base.defense_traps.length > 0).length;
  const assigned = enemyBases.filter((base) => base.tag);
  const myTarget = user && enemyBases.find((base) => base.assigned_warrior_uid === user.uid);
  const preferredEnemy = myTarget
    || enemyBases.find((base) => !bestAttack(base, war)) || enemyBases[0];
  const report = useMemo(() => war && reportId && attackDebrief(war, reportId), [war, reportId]);
  const reportTarget = report?.base && baseKey(report.base, war);
  const requested = (selection?.reportId === reportId && selection.key) || reportTarget || params.get("target");
  function setSelection(key) {
    setTargetSelection({ key, reportId });
  }
  const target = war?.problems.find((base) => baseKey(base, war) === requested)
    || preferredEnemy
    || war?.problems[0];
  const targetKey = target && baseKey(target, war);
  const draftKey = side && user?.uid && target?.problem_id && target.assigned_to_clan === war[`clan_${enemy}_id`]
    ? warDraftKey(user.uid, warId, targetKey, target.problem_id) : null;
  const [draftRevision, setDraftRevision] = useState(0);
  useEffect(() => {
    if (!draftKey) return;
    function refreshDraft(event) {
      if (!event.key || event.key.startsWith(draftKey + ":")) setDraftRevision(value => value + 1);
    }
    window.addEventListener("storage", refreshDraft);
    return () => window.removeEventListener("storage", refreshDraft);
  }, [draftKey]);
  const draft = useMemo(() => unfinishedDraft(draftKey), [draftKey, draftRevision]);
  const scouting = inspecting && targetKey;
  const presence = useClanPresence(warId, needsRoster ? user.uid : null, war?.status,
    scouting ? "scouting" : "online", scouting || null);
  const best = target && bestAttack(target, war);
  useEffect(() => {
    visibleTarget.current = targetKey && !reportId ? { key: targetKey, reportId } : null;
  }, [targetKey, reportId]);

  if (!war) {
    return <div className="arena-container battle-page"><p role="status">{error || "Loading battlefield…"}</p>
      {error && <button className="btn-secondary" onClick={() => setRevision((value) => value + 1)}>Retry</button>}
    </div>;
  }

  const spectator = !side && (preparing || battling || ended);
  const viewSide = side || (spectator ? spectatorSide : null);
  const viewTargetLabel = viewSide ? target?.assigned_to_clan === war[`clan_${viewSide}_id`] ? "Allied base" : "Enemy base" : "Base";
  const enemyTarget = side && target?.assigned_to_clan === war[`clan_${enemy}_id`];
  const previousRecon = enemyTarget && war.spells.find((spell) => spell.spell_type === "recon" &&
    spell.cast_by_clan === war[`clan_${side}_id`] && spell.target_slot === target.slot_position);
  const showMobileAttackBar = Boolean(battling && side && user && target);
  function attackFor(base) {
    const eligible = user && side && base?.assigned_to_clan === war[`clan_${enemy}_id`];
    const canAttack = eligible && remaining > 0 && battling && !(Date.parse(war.battle_end) <= now) && !error;
    const claim = battling && eligible && reservationAt(base, now);
    const attackers = activeAttackers(war, base, now);
    const teammates = attackers.filter(entry => entry.attacker_uid !== user?.uid);
    const warning = canAttack && teammates.length
      ? `Already attacking · ${teammates.map(entry => entry.attacker_name).join(", ")}`
      : canAttack && claim && claim.uid !== user.uid ? `Reserved by ${claim.name}` : "";
    function checkTarget(event) {
      if (warning && !window.confirm(`${warning}. Prepare an attack anyway?`)) event.preventDefault();
    }
    const attackUrl = base && `/problems/${encodeURIComponent(base.problem_id)}?${new URLSearchParams({warId, target:baseKey(base,war)})}`;
    return { canAttack, claim, attackers, warning, checkTarget, attackUrl };
  }
  const { canAttack, claim, attackers, warning, checkTarget, attackUrl } = attackFor(target);

  const draftChanges = draft ? [
    ended && "The war has ended. Your draft is saved.",
    !ended && draft.meta && draft.meta.assigned !== (target.assigned_warrior_uid ?? null) &&
      `Assignment changed · ${target.tag || target.assigned_warrior_uid || "Unassigned"}`,
    best?.stars_earned === 3 && "All three stars have been earned on this base.",
  ].filter(Boolean).join(" · ") : "";
  const attackLabel = draft ? "Continue coding" : "Prepare attack";

  const canCompare = Boolean(battling && side && user?.uid);
  const comparisonScope = JSON.stringify([warId,side,user?.uid]);
  const comparing = canCompare && comparison?.scope === comparisonScope;
  const slots = comparing ? comparison.slots.map(key => enemyBases.some(base => baseKey(base,war) === key) ? key : "") : ["",""];
  function changeSlot(index, key) {
    const next = [...slots];
    next[index] = key;
    setComparison({scope:comparisonScope, slots:next});
  }
  function addCandidate(key) {
    if (!slots.includes(key)) changeSlot(slots[0] ? 1 : 0, key);
    compareRef.current?.focus();
  }

  async function resetTraining() {
    setTrainingReset(true);
    setTrainingError("");
    try {
      await api.resetDemoWar(warId);
      setRevision((value) => value + 1);
    } catch (err) {
      setTrainingError(err.message || "Training war reset failed.");
    } finally {
      setTrainingReset(false);
    }
  }

  function inspectBase(key, focusDesktop = true) {
    setInspecting(true);
    if (window.matchMedia?.("(max-width: 850px)").matches) {
      if (!intelRef.current?.contains(document.activeElement)) sheetLauncher.current = document.activeElement;
      flushSync(() => {
        setSelection(key);
        setSheet("expanded");
      });
    } else {
      setSelection(key);
      if (!focusDesktop) return;
    }
    intelRef.current?.focus();
  }

  function dismissSheet() {
    setInspecting(false);
    setSheet("closed");
    const launcher = sheetLauncher.current;
    const fallback = document.querySelector('.battle-node[aria-pressed="true"]');
    (launcher?.isConnected && launcher !== document.body ? launcher : fallback)?.focus();
  }

  const canPing = battling && side && !demo && user;
  const comms = {
    warId, uid: user?.uid, planningRevision: war.planning_revision, selected: targetKey, onInspect: inspectBase,
    bases: war.problems.map((base) => ({
      key: baseKey(base, war),
      label: `${base.assigned_to_clan === war.clan_a_id ? war.clan_a_name : war.clan_b_name} · Base ${base.slot_position} · ${base.title}`,
    })),
  };
  const activeFilterLabel = MAP_FILTERS.find(([value]) => value === mapFilter)?.[1];
  const hasFilterMatches = !battling || mapFilter === "all" || ["a", "b"].some((team) =>
    war.problems
      .filter((base) => base.assigned_to_clan === war[`clan_${team}_id`])
      .some((base) => matchesTacticalFilter(base, war, { filter: mapFilter, side: team, playerSide: side, playerUid: user?.uid })),
  );

  const territories = ["a", "b"].map((team) => <BattleTerritory onCompare={comparing && team === enemy ? addCandidate : undefined} comparisonSlots={slots} listView={listView} keyboardNavigation pings={canPing ? pings : undefined} impact={battling ? impact : null} now={now} key={team} war={war} side={team} playerSide={side} viewSide={viewSide} selected={targetKey} recentBases={battling ? recentBases : null} onSelect={(key) => inspectBase(key, false)} showBattleIntel={battling} filter={mapFilter} playerUid={user?.uid} />);
  return (
    <div className="arena-container battle-page" data-focus={battling && focusMode} data-panels={showPanels} data-mobile-attack-bar={showMobileAttackBar}>
      {(preparing || battling) && side && user && <WarIntro key={user.uid} war={war} uid={user.uid} map={mapRef}
        bypass={Boolean(error || params.get("target") || reportId || inspecting)} />}
      <header className="battle-title">
        <div><span className="battle-kicker">{demo ? "Training exercise" : `${war.war_size}v${war.war_size} Clan War`}</span><h1>War Room</h1></div>
        {battling && <button type="button" className="btn-secondary" aria-pressed={focusMode} onClick={toggleFocus}>Focus mode</button>}
        {battling && focusMode && <button type="button" className="battle-text-link" aria-expanded={showPanels}
          onClick={() => setShowPanels(value => !value)}>{showPanels ? "Hide" : "Show"} support panels</button>}
        {spectator && <Link className="btn-secondary" href={`/wars/${encodeURIComponent(warId)}/broadcast`}>Broadcast</Link>}
        {war.tournament_id && <Link href={`/tournaments?cup=${war.tournament_id}`} className="battle-text-link">Tournament bracket →</Link>}
        <Link href="/wars/history" className="battle-text-link"><Flag size={16} aria-hidden="true" /> War history</Link>
      </header>
      {error && <p className="battle-notice" role="status">Connection interrupted. Showing the last confirmed map. <button onClick={() => setRevision((value) => value + 1)}>Retry</button></p>}
      {trainingError && <p className="battle-notice" role="alert">{trainingError}</p>}
      {ended && side && war.defense_review && <DefenseReview review={war.defense_review} roster={roster} war={war} />}
      {ended && <WarResults war={war} playerSide={side} playerUid={user?.uid} />}
      {ended && side && user?.uid && !demo && <ClanReview key={JSON.stringify([warId,side,user.uid])}
        war={war} uid={user.uid} leader={user.clan_role === "leader"} clan={war[`clan_${side}_id`]} />}
      {!ended && <section className="battle-scoreboard" aria-label="War score">
        {["a", "b"].map((team) => (
          <div className="battle-score" data-side={team} key={team}>
            <Shield size={30} aria-hidden="true" />
            <div><strong>{war[`clan_${team}_name`]}</strong><small>{side === team ? "Your clan · " : ""}{war[`clan_${team}_destruction`]}% destruction</small></div>
            <b key={war[`clan_${team}_stars`]} data-scored={impact?.scoringSides.includes(team)}>{war[`clan_${team}_stars`]}</b>
          </div>
        ))}
        <div className="battle-clock">
          <span className="battle-kicker" role="status">{PHASE[war.status] || war.status}</span>
          {war.status === "battle" && war.battle_end && <BattleTimer battleDay targetTime={war.battle_end} label="Battle ends in" />}
          {war.status === "preparation" && war.preparation_end && <BattleTimer targetTime={war.preparation_end} label="Battle begins in" />}
        </div>
      </section>}
      {battling && side && user?.uid && war.opening_briefing?.uid === user.uid &&
        <OpeningBriefing key={JSON.stringify([warId,user.uid])} war={war} target={myTarget} onInspect={inspectBase} />}
      {(battling || ended) && side && user?.uid && <TargetWatchlist key={JSON.stringify(["watchlist",warId,user.uid])}
        war={war} uid={user.uid} target={target} offline={Boolean(error)} onInspect={inspectBase}
        onCompare={canCompare ? addCandidate : undefined} comparisonSlots={slots} enemyClan={war[`clan_${enemy}_id`]} />}
      {battling && side && user && <ClutchMode key={`${warId}:${user.uid}`} war={war} side={side} user={user} roster={roster} now={now} onInspect={inspectBase} />}
      {battling && side && user && <details className="command-drawer"><summary>Command dashboard</summary>
        <CommandDashboard now={now} war={war} side={side} user={user}
        roster={roster} onInspect={inspectBase} /></details>}
      {battling && impact?.leader && <div key={impact.id} role="status" className="battle-lead" data-side={impact.leader}>
        <Crown size={28} aria-hidden="true" />
        <div>
          <strong>{war[`clan_${impact.leader}_name`]} takes the lead</strong>
          <span>{war.clan_a_stars === war.clan_b_stars
            ? `Destruction tiebreak · ${war[`clan_${impact.leader}_destruction`]}%`
            : `${war.clan_a_name} ${war.clan_a_stars} ★ · ${war.clan_b_name} ${war.clan_b_stars} ★`}</span>
        </div>
      </div>}
      {preparing && <section className="prep-briefing" aria-label="Preparation orders">
        <div><h2>Preparation Orders</h2>
          <p className="battle-muted">Scout enemy bases, arm defenses, and assign attack targets.</p></div>
        {side && <dl><div><dt>Allied bases armed</dt><dd>{armed}/{alliedBases.length}</dd></div>
          <div><dt>Targets assigned</dt><dd>{assigned.length}/{enemyBases.length}</dd></div></dl>}
      </section>}
      {(preparing || battling) && side && user && war.arsenal?.specialization &&
        <WarriorSpecialization key={`${warId}:${user.uid}`} war={war} offline={Boolean(error)}
          onRefresh={() => syncRef.current?.refresh()} />}
      {(preparing || battling) && side && user && !demo &&
        <StrategyBoard key={`${warId}:${user.uid}:${side}:${user.clan_role}`} warId={warId} uid={user.uid}
          roster={roster || []} targets={enemyBases} onInspect={base => inspectBase(baseKey(base, war))} onPublish={() => syncRef.current?.refresh()} />}
      {preparing && side && !demo && <ClanBattlePlan presence={presence} war={war} roster={roster ?? []} targets={enemyBases} uid={user?.uid}
        offline={Boolean(error)} onSelect={(base) => inspectBase(baseKey(base, war))}
        onRefresh={() => setRevision((value) => value + 1)} />}
      {battling && myTarget && <p className="battle-notice">
        Assigned to base {myTarget.slot_position} · {myTarget.title}{" "}
        <button type="button" onClick={() => inspectBase(baseKey(myTarget, war))}>Open assigned base</button>
      </p>}
      {sawPreparation && war.status === "battle" && <p className="battle-notice" role="status">
        Battle Day is live. Defense traps are locked and attacks are open.
        {side && !enemyTarget && preferredEnemy && <> <button type="button" onClick={() => inspectBase(baseKey(preferredEnemy, war))}>Select enemy target</button></>}
      </p>}
      {report && <section className="battle-debrief" aria-labelledby="battle-debrief-title" role="status">
        <div>
          <p className="battle-kicker">Attack debrief</p>
          {report.tookLead && <p className="battle-kicker"><Crown size={18} aria-hidden="true" /> {report.tookLead} took the lead</p>}
          <StarRating key={report.id} stars={report.data.stars_earned} animate size={24} />
          <h2 id="battle-debrief-title">Base {report.data.target_position}{report.base && ` · ${report.base.title}`}</h2>
        </div>
        <dl>
          <div><dt>Attack result</dt><dd>{report.data.stars_earned}/3 stars · {report.data.destruction_pct}% destruction</dd></div>
          <div><dt>Clan score</dt><dd>{report.starsAdded > 0 ? `+${report.starsAdded}` : "0"} {report.starsAdded === 1 ? "star" : "stars"} added</dd></div>
          <div><dt>Base’s best destruction</dt><dd>{report.destructionChange === 0 ? "Unchanged"
            : `${report.destructionChange > 0 ? "+" : ""}${report.destructionChange} pts to ${report.data.destruction_pct}%`}</dd></div>
        </dl>
        {report.starsAdded === 0 && report.destructionChange === 0 && report.data.stars_earned > 0 &&
          <p className="battle-muted">An earlier attack still holds the base’s best result.</p>}
      </section>}
      <div id={ended ? "final-battlefield" : undefined} className="battle-layout" data-preparing={preparing} data-live-battle={battling || ended}>
        <section ref={mapRef} tabIndex={-1} className="battle-field" aria-label="Battlefield">
          <div className="battle-field__bar"><strong>Territory map</strong><span>{side && user ? preparing ? "Attacks open on Battle Day" : ended ? "Final standings" : `${remaining} / ${war.attacks_per_member ?? 2} attacks left` : "Spectating"}</span></div>
          <div className="battle-map-toolbar">
            {spectator && <div className="battle-feed__filters battle-map-filters" role="group" aria-label="Spectator perspective">
              {["a", "b"].map((team) => (
                <button key={team} type="button" aria-pressed={spectatorSide === team} onClick={() => setSpectatorSide(team)}>
                  View as {war[`clan_${team}_name`]}
                </button>
              ))}
            </div>}
            {battling && <div className="battle-feed__filters battle-map-filters" role="group" aria-label="Tactical map filters">
              {MAP_FILTERS.filter(([value]) => value !== "assigned" || (side && user)).map(([value, label]) =>
                <button key={value} type="button" aria-pressed={mapFilter === value} onClick={() => setMapFilter(value)}>
                  {label}
                </button>)}
            </div>}
          </div>
          {battling && mapFilter !== "all" && !hasFilterMatches && (
            <p className="battle-muted" role="status">No bases match {activeFilterLabel}.</p>
          )}
          <div className="battle-nav-tools">
            <button type="button" className="btn-secondary" aria-pressed={listView} onClick={() => setListView(!listView)}>List view</button>
            <p>On a base, use ↑ or ↓ for the previous or next base, ← or → to jump territories, and Enter or Space to inspect. Tab leaves each base normally.</p>
          </div>
          {canCompare && <button type="button" ref={compareRef} className="btn-secondary" aria-expanded={Boolean(comparing)}
            onClick={() => setComparison(comparing ? null : {scope:comparisonScope, slots:["",""]})}>Compare targets</button>}
          {comparing && <TargetComparison war={war} bases={enemyBases} slots={slots} changeSlot={changeSlot}
            attackFor={attackFor} onInspect={inspectBase} />}
          <BattleEnvironment war={war}>
            {listView ? <div className="battle-base-list">{territories}</div> :
            <BattleCamera large={war.war_size >= 10} selected={targetKey}>
              {territories}
            </BattleCamera>}
          </BattleEnvironment>
          <div className="battle-field__bar battle-field__footer"><span>Select a base to inspect its defenses</span>
            {demo && <button type="button" className="battle-demo-reset" disabled={trainingReset} onClick={resetTraining}>Reset training</button>}
            <button type="button" aria-label="Refresh battlefield" title="Refresh battlefield" onClick={() => setRevision((value) => value + 1)}><RotateCw size={16} /></button>
          </div>
          {battling && side && user && remaining > 0 && !error &&
            <TargetSuggestions war={war} user={user} now={now} remaining={remaining} onInspect={inspectBase} />}
        </section>
        <section ref={intelRef} data-sheet={battling && focusMode ? "inline" : sheet} onKeyDown={(event) => {
          if (!(battling && focusMode) && event.key === "Escape" && window.matchMedia?.("(max-width: 850px)").matches) dismissSheet();
        }} id="selected-war-base" tabIndex={-1} className="battle-intel" aria-label="Selected base">
          <div className="battle-sheet-controls">
            <button type="button" aria-expanded={sheet === "expanded"} aria-controls="base-sheet-content"
              onClick={() => setSheet(sheet === "expanded" ? "collapsed" : "expanded")}>
              {sheet === "collapsed" ? `Inspect · ${target?.title ?? "Base"}` : "Collapse base details"}
            </button>
            <button type="button" onClick={dismissSheet}>Close</button>
          </div>
          <div className="base-sheet-content" id="base-sheet-content">
            {target ? <>
              <span className="battle-kicker"><Crosshair size={16} aria-hidden="true" /> {viewTargetLabel} {String(target.slot_position).padStart(2, "0")}</span>
              <div className="battle-intel__crest" data-side={targetKey[0]}><BattleCastle destruction={best?.destruction_pct} size={47} /></div>
              <h2>{target.title}</h2>
              <span className={`battle-difficulty badge-${target.difficulty}`}>{target.difficulty}</span>
              {preparing ? side ? <PreparationPanel key={targetKey} war={war} target={target} clanId={war[`clan_${side}_id`]} user={user}
                roster={roster ?? []} offline={Boolean(error)} onRefresh={() => setRevision((value) => value + 1)} />
                : <p className="battle-muted">Clan members can scout and prepare defenses.</p> : <>
              <div className="battle-intel__stats">
                <div><span>Best attack</span><StarRating stars={best?.stars_earned ?? 0} size={21} /></div>
                <div><span>Destruction</span><strong>{best?.destruction_pct ?? 0}%</strong></div>
              </div>
              {canPing && <div className="ping-host" ref={setPingHost} />}
              {battling && enemyTarget && target.battle_order && <p className="prep-feedback">Order · {target.battle_order}</p>}
              {battling && enemyTarget && !demo && user?.clan_role === "leader" &&
                <BattleOrders key={JSON.stringify([targetKey, target.battle_order, target.assigned_warrior_uid])}
                  warId={warId} target={target} roster={roster} offline={Boolean(error)}
                  onRefresh={() => setRevision((value) => value + 1)} />}
              {enemyTarget && target.tag && <p className="prep-feedback">Assigned to {target.tag}</p>}
              {battling && enemyTarget && !demo && user &&
                <TargetPlan key={`plan-${targetKey}-${target.plan_version ?? 0}`} warId={warId} target={target} claim={claim} user={user}
                  available={remaining > 0 && !attackers.length} offline={Boolean(error)}
                  onRefresh={() => syncRef.current?.refresh()} />}
              {battling && enemyTarget && side && !demo && user?.uid && target.assigned_warrior_uid === user.uid &&
                <AttackHandoff key={targetKey} war={war} uid={user.uid} target={target} roster={roster ?? []}
                  offer={war.handoffs?.find(h => h.territory === target.assigned_to_clan && h.slot_position === target.slot_position && h.sender === user.uid)}
                  offline={Boolean(error)} refresh={() => syncRef.current?.refresh()} />}
              {previousRecon && <details className="prep-brief w-full"><summary>Recon report</summary><ReconReport scan={previousRecon} /></details>}
              {draft && <div className="battle-notice" aria-label="Saved attack draft">
                <strong>Saved draft · {LANG_LABELS[draft.language]}</strong>
                {Number.isFinite(draft.meta?.edited) && <p>Last edited {new Date(draft.meta.edited).toLocaleString()}</p>}
                {draftChanges && <p>{draftChanges}</p>}
              </div>}
              {warning && <p className="battle-notice" role="status">{warning}</p>}
              {canAttack ? <Link href={attackUrl} onClick={checkTarget} className="btn-primary battle-deploy"><Swords size={18} aria-hidden="true" /> {attackLabel}</Link>
                : <p className="battle-muted">{error ? "Reconnect to attack." : !user && demo ? "Connecting to the training profile…" : !side ? "Only clan members can attack." : !enemyTarget ? "Select an enemy base to attack." : ended || Date.parse(war.battle_end) <= now ? "This war has ended." : war.status !== "battle" ? "Attacks open during Battle Day." : "You’ve used all your attacks."}</p>}
              {battling && <ScorePreview key={`preview-${targetKey}`} war={war} target={target} best={best} />}
              {battling && side && user && <BattleSpells key={targetKey} war={war} base={target}
                clanId={war[`clan_${side}_id`]} officer={demo || ["leader", "elder"].includes(user.clan_role)}
                offline={Boolean(error)} onRefresh={() => setRevision((value) => value + 1)} />}
              </>}
              {(battling || ended) && side && !enemyTarget && <DefensePressure war={war} base={target} now={now} />}
              {(battling || ended) && <BaseAttackHistory war={war} base={target} best={best} />}
              {spectator && <SpectatorSpellEffects war={war} base={target} />}
            </> : <p className="battle-muted">No bases assigned.</p>}
          </div>
        </section>
        {(battling || ended) && <BattleFeed war={war} catchUp={catchUp} onDismiss={() => setCatchUp(null)} spectator={spectator} live={battling && streamOnline && !error} onSelect={inspectBase} />}
        {preparing && side && <div className="prep-coordination">
          <section className="prep-orders" aria-labelledby="prep-orders-title">
            <h2 id="prep-orders-title"><ClipboardList size={20} aria-hidden="true" /> Attack Plan</h2>
            {assigned.length ? <ul>{assigned.map((base) => <li key={baseKey(base, war)}>
              <button type="button" onClick={() => inspectBase(baseKey(base, war))}><strong>Base {base.slot_position} · {base.title}</strong><span>{base.tag}</span></button>
            </li>)}</ul> : <p className="battle-muted">Select an enemy base to claim it or assign it to a clanmate.</p>}
          </section>
          {!demo && user && <WarChatHUD {...comms} inline />}
        </div>}
      </div>
      {showMobileAttackBar && <section className="battle-mobile-attack" aria-label="Battle Day attack controls">
        <button type="button" className="battle-mobile-attack__target" aria-controls="selected-war-base" onClick={() => inspectBase(targetKey)}>
          <strong title={target.title}>Base {target.slot_position} · {target.title}</strong>
          {draft && <span>Saved draft · {LANG_LABELS[draft.language]} {draftChanges}</span>}
          {warning && <span>{warning}</span>}
          <span>{remaining} {remaining === 1 ? "attack" : "attacks"} left</span>
        </button>
        {canAttack ? <Link href={attackUrl} onClick={checkTarget} className="btn-primary">
          <Swords size={16} aria-hidden="true" /> {attackLabel}
        </Link> : <button className="btn-primary" type="button" disabled>Prepare attack</button>}
      </section>}
      {battling && needsRoster && <ClanAttackAvailability presence={presence} leader={user.clan_role === "leader"} war={war} roster={roster} targets={enemyBases}
        onSelect={(base) => inspectBase(baseKey(base, war))} onRetry={() => setRevision((value) => value + 1)} />}
      {canPing && <WarChatHUD key={`${warId}:${side}:${user.uid}`} pingHost={pingHost} onPings={setPings} {...comms} handoffWar={war} offline={Boolean(error)} liveOrders onPlanChange={() => syncRef.current?.refresh()} />}
    </div>
  );
}
