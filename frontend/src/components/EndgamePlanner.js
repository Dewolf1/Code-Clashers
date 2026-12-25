import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { attacksLeft, baseKey } from "@/lib/battle";

function Outcome({ result }) {
  const [stars, destruction] = result.opponent;
  const margin = result.stars - stars;
  const tie = result.destruction === destruction ? "Draw" :
    result.destruction > destruction ? "Lead on destruction" : "Behind on destruction";
  return <div className="endgame-outcome" role="status">
    <span className="battle-kicker">Projection · opponent holds</span>
    <strong>{result.stars}–{stars} ★ · {result.destruction}% vs {destruction}%</strong>
    <p>{margin ? `${margin > 0 ? "Lead" : "Trail"} by ${Math.abs(margin)} ★` : `Stars tied · ${tie}`}</p>
    <p>Opponent ceiling {result.ceiling[0]} ★ · {result.ceiling[1]}%. {result.secure
      ? "These results would secure victory." : "Victory is still open."}</p>
  </div>;
}

export default function EndgamePlanner({ war, side, roster, onInspect }) {
  const [steps, setSteps] = useState([]);
  const [preview, setPreview] = useState(null);
  const [notice, setNotice] = useState(null);
  const feedback = notice?.revision === war.planning_revision ? notice.text : "";
  function setFeedback(text) {
    setNotice({ text, revision: war.planning_revision });
  }
  const [busy, setBusy] = useState(false);
  const revision = war.planning_revision;
  const targets = war.problems.filter((base) => base.assigned_to_clan !== war[`clan_${side}_id`]);
  const members = war.planning_members.map((uid) => ({
    uid, name: roster?.find((member) => member.uid === uid)?.name || uid,
  }));
  const invalid = steps.some((step) => step.destruction === "" || step.destruction < 0 || step.destruction > 100);
  const result = preview?.revision === revision && preview.steps === steps ? preview.result : null;
  const valid = result && result.rows.every((row) => !row.error);
  const left = result?.left ?? Object.fromEntries(members.map(({ uid }) => [uid, attacksLeft(war, uid)]));
  const total = Object.values(left).reduce((sum, count) => sum + count, 0);

  useEffect(() => {
    if (!steps.length || invalid) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const result = await api.endgame(war.war_id, { action: "preview", revision, steps });
        if (current) setPreview({ revision, steps, result });
      } catch (error) {
        if (current) setNotice({ revision, text: error.message });
      }
    }, 180);
    return () => { current = false; clearTimeout(timer); };
  }, [war.war_id, revision, steps, invalid]);

  function edit(next) {
    setFeedback("");
    setSteps(next);
  }

  async function request(action) {
    setBusy(true);
    setFeedback("");
    try {
      const response = await api.endgame(war.war_id, { action, revision, steps: action === "share" ? steps : [] });
      if (action === "suggest") {
        if (response.steps.length) setSteps(response.steps);
        setFeedback(response.reason);
      } else setFeedback("Plan shared in Clan Comms.");
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setBusy(false);
    }
  }

  function add() {
    const warrior = members.find(({ uid }) => left[uid] > 0);
    const target = targets.find((base) => !steps.some((step) => step.slot === base.slot_position)) || targets[0];
    edit([...steps, { uid: warrior.uid, slot: target.slot_position, stars: 3, destruction: 100 }]);
  }

  return <details id="endgame-planner" className="endgame">
    <summary>Endgame planner · {total} simulated attacks left</summary>
    <p>Attempts per warrior · {members.map(({ uid, name }) => `${name} × ${left[uid]}`).join(" · ")}</p>
    <fieldset disabled={busy}>
      {steps.map((step, index) => {
        const row = result?.rows[index];
        const target = targets.find((base) => base.slot_position === step.slot);
        function update(change) {
          edit(steps.map((item, i) => i === index ? { ...item, ...change } : item));
        }
        function move(offset) {
          const next = [...steps];
          next.splice(index, 1);
          next.splice(index + offset, 0, step);
          edit(next);
        }
        return <div key={index} className="endgame-step" role="group" aria-label={`Attack ${index + 1}`}>
          <div className="endgame-actions">
            <strong>Attack {index + 1}</strong>
            {target && <button type="button" onClick={() => onInspect(baseKey(target, war))}>Inspect</button>}
            <button type="button" aria-label="Move up" disabled={!index} onClick={() => move(-1)}><ArrowUp size={16} /></button>
            <button type="button" aria-label="Move down" disabled={index === steps.length - 1} onClick={() => move(1)}><ArrowDown size={16} /></button>
            <button type="button" aria-label="Remove attack" onClick={() => edit(steps.filter((_, i) => i !== index))}><Trash2 size={16} /></button>
          </div>
          <label>Warrior<select value={step.uid} onChange={(event) => update({ uid: event.target.value })}>
            {!members.some((member) => member.uid === step.uid) && <option value={step.uid}>Unavailable</option>}
            {members.map(({ uid, name }) => <option key={uid} value={uid}>{name}</option>)}
          </select></label>
          <label>Enemy base<select value={step.slot} onChange={(event) => update({ slot: Number(event.target.value) })}>
            {targets.map((base) => <option key={base.slot_position} value={base.slot_position}>{base.slot_position} · {base.title} · {base.difficulty}</option>)}
          </select></label>
          <label>Stars<select value={step.stars} onChange={(event) => {
            const stars = Number(event.target.value);
            update({ stars, destruction: [0, 60, 100, 100][stars] });
          }}>{[0, 1, 2, 3].map((value) => <option key={value} value={value}>{value} ★</option>)}</select></label>
          <label>Destruction %<input type="number" min="0" max="100" step=".01" value={step.destruction}
            disabled={step.stars >= 2} onChange={(event) => update({
              destruction: event.target.value === "" ? "" : Number(event.target.value),
            })} /></label>
          {(step.destruction === "" || step.destruction < 0 || step.destruction > 100) &&
            <p role="alert">Enter destruction from 0 to 100%.</p>}
          {row && <p>{row.error || [`+${row.stars} ★ · +${row.destruction} clan destruction points`, ...row.warnings].join(" · ")}</p>}
        </div>;
      })}
      {valid && <Outcome result={result} />}
      <div className="endgame-actions">
        <button type="button" disabled={!total || !targets.length || (steps.length > 0 && !result)} onClick={add}>Add attack</button>
        <button type="button" onClick={() => request("suggest")}>{steps.length ? "Replace with suggestion" : "Suggest route"}</button>
        <button type="button" className="btn-primary" disabled={!valid} onClick={() => request("share")}>Share plan</button>
      </div>
    </fieldset>
    {feedback && <p role="status">{feedback}</p>}
  </details>;
}
