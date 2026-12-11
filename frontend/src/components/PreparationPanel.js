"use client";

import { useEffect, useState } from "react";
import { Binoculars, Crosshair, FlaskConical, Shield, Trash2 } from "lucide-react";
import { api } from "@/lib/api";

function CasePreview({ input, output }) {
  return <dl className="prep-case">
    <div><dt>Input</dt><dd><pre>{input || "(empty)"}</pre></dd></div>
    <div><dt>Expected output</dt><dd><pre>{output || "(empty)"}</pre></dd></div>
  </dl>;
}

export function ReconReport({ scan }) {
  return <>
    <p className="battle-muted">{scan.effect_summary}</p>
    {scan.revealed_data && <>
      <strong>{scan.revealed_data.trap_name}</strong>
      <CasePreview input={scan.revealed_data.input} output={scan.revealed_data.expected_output} />
    </>}
  </>;
}

function ProblemBrief({ problemId }) {
  const [brief, setBrief] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    api.getProblem(problemId).then((data) => { if (active) setBrief(data); }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [problemId]);

  return (
    <details className="prep-brief">
      <summary>Challenge brief</summary>
      {brief ? <>
        <p>{brief.description}</p>
        {brief.examples?.[0] && <CasePreview input={brief.examples[0].input} output={brief.examples[0].output} />}
      </> : <p className="battle-muted">{failed ? "The challenge brief is unavailable." : "Loading challenge brief…"}</p>}
    </details>
  );
}

export default function PreparationPanel({ war, target, clanId, user, roster, offline, onRefresh }) {
  const [pending, setPending] = useState("");
  const [notice, setNotice] = useState(null);
  const [draft, setDraft] = useState({ trap_name: "", input: "", expected_output: "" });
  const [choice, setChoice] = useState(null);
  const officer = war.war_id === "demo_war" || ["leader", "elder"].includes(user?.clan_role);
  const enemy = target.assigned_to_clan !== clanId;
  const traps = target.defense_traps;
  const full = traps.length >= war.trap_capacity;
  const recon = war.spells.find((spell) => spell.spell_type === "recon" && spell.cast_by_clan === clanId && spell.target_slot === target.slot_position);
  const assignment = target.assigned_warrior_uid || "";
  const assignedToMe = assignment === user?.uid;
  const busy = Boolean(pending || offline || !user);

  async function perform(action, request, message) {
    if (busy) return;
    setPending(action);
    setNotice(null);
    try {
      const result = await request();
      setNotice({ text: message(result) });
      onRefresh();
    } catch (err) {
      setNotice({ error: true, text: err.message || "The order could not be saved." });
      onRefresh();
    } finally {
      setPending("");
    }
  }

  function assign(uid) {
    perform("assign", () => api.tagTarget(war.war_id, {
      slot_position: target.slot_position,
      assigned_to: uid || null,
    }), () => {
      setChoice(null);
      return uid ? "Target assignment saved." : "Target assignment cleared.";
    });
  }

  return (
    <div className="prep-panel">
      <ProblemBrief key={target.problem_id} problemId={target.problem_id} />
      {enemy ? <>
        <div className="prep-tool">
          <h3><Binoculars size={18} aria-hidden="true" /> Recon</h3>
          {recon ? <ReconReport scan={recon} /> : <>
            <p className="battle-muted">Reveal one defense trap on this enemy base.</p>
            <button className="btn-secondary" type="button" disabled={busy} onClick={() => perform(
              "recon", () => api.castSpell(war.war_id, { spell_type: "recon", target_slot: target.slot_position }),
              (result) => result.effect_summary,
            )}>{pending === "recon" ? "Scanning…" : "Scout defenses"}</button>
          </>}
        </div>
        <div className="prep-tool">
          <h3><Crosshair size={17} aria-hidden="true" /> Attack Assignment</h3>
          <p className="battle-muted">{target.tag ? `Assigned to ${target.tag}` : "Open target"}</p>
          {officer && roster.length ? <form className="prep-assignment" onSubmit={(event) => {
            event.preventDefault();
            assign(choice ?? assignment);
          }}>
            <select aria-label="Assign warrior" value={choice ?? assignment} disabled={busy} onChange={(event) => setChoice(event.target.value)}>
              <option value="">Unassigned</option>
              {roster.map((member) => <option key={member.uid} value={member.uid}>{member.name}</option>)}
            </select>
            <button className="btn-primary" disabled={busy || (choice ?? assignment) === assignment}>{pending === "assign" ? "Saving…" : "Save"}</button>
          </form> : (!assignment || assignedToMe) && <button className="btn-primary" type="button" disabled={busy}
            onClick={() => assign(assignedToMe ? null : user.uid)}>{assignedToMe ? "Release target" : "Claim target"}</button>}
        </div>
      </> : <>
        <div className="prep-tool">
          <h3><Shield size={18} aria-hidden="true" /> Defense Traps <span className="prep-count">{traps.length} / {war.trap_capacity}</span></h3>
          {traps.length === 0 && <p className="battle-muted">No traps armed on this base.</p>}
          {traps.map((trap) => <details className="prep-trap" key={trap.trap_id}>
            <summary>{trap.trap_name}</summary>
            <CasePreview input={trap.input} output={trap.expected_output} />
            {officer && <button type="button" className="prep-remove" disabled={busy} onClick={() => perform(
              "remove", () => api.removeDefenseTrap(war.war_id, target.slot_position, trap.trap_id), () => "Trap removed.",
            )}><Trash2 size={14} aria-hidden="true" /> Remove trap</button>}
          </details>)}
          {!officer && <p className="battle-muted">Clan leaders and elders can arm defenses.</p>}
        </div>
        {officer && !full && <div className="prep-tool">
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => perform(
            "generate", () => api.synthesizeTraps(war.war_id, target.slot_position),
            ({ traps_added }) => traps_added.length ? `${traps_added.length} boundary cases armed.` : "All available boundary cases are already armed.",
          )}><FlaskConical size={17} aria-hidden="true" /> {pending === "generate" ? "Generating…" : "Generate boundary cases"}</button>
          <details className="prep-brief">
            <summary>Arm a custom trap</summary>
            <form className="prep-form" onSubmit={(event) => {
              event.preventDefault();
              perform("add", () => api.addDefenseTrap(war.war_id, { ...draft, slot_position: target.slot_position }), () => {
                setDraft({ trap_name: "", input: "", expected_output: "" });
                return "Custom trap armed.";
              });
            }}>
              <label>Trap name<input value={draft.trap_name} maxLength={60} required onChange={(event) => setDraft({ ...draft, trap_name: event.target.value })} /></label>
              <label>Test input<textarea rows={3} value={draft.input} maxLength={1000} onChange={(event) => setDraft({ ...draft, input: event.target.value })} /></label>
              <label>Expected output<textarea rows={2} value={draft.expected_output} maxLength={1000} onChange={(event) => setDraft({ ...draft, expected_output: event.target.value })} /></label>
              <button className="btn-primary" disabled={busy || !draft.trap_name.trim()}>{pending === "add" ? "Arming…" : "Arm trap"}</button>
            </form>
          </details>
        </div>}
      </>}
      {notice && <p className={notice.error ? "battle-notice" : "prep-feedback"} role={notice.error ? "alert" : "status"}>{notice.text}</p>}
    </div>
  );
}
