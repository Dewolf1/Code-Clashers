"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { WAR_SPELLS } from "@/lib/battle";

export default function WarriorSpecialization({ war, offline, onRefresh }) {
  const { rules, specialization } = war.arsenal;
  const { role, options, used } = specialization;
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const preparing = war.status === "preparation";
  const chosen = preparing && draft?.previous === role ? draft.role : role;
  const perk = options[chosen];

  async function confirm() {
    setSaving(true);
    setMessage("");
    try {
      await api.chooseSpecialization(war.war_id, chosen, role);
      setMessage(`${perk.name} confirmed.`);
      setDraft(null);
    } catch (err) {
      setMessage(err.message || "Could not confirm your role.");
    } finally {
      await onRefresh();
      setSaving(false);
    }
  }
  return <section className="prep-orders prep-plan" aria-label="Warrior specialization">
    <header><div><span className="battle-kicker">Warrior specialization</span>
      <h2>{options[role].name}</h2></div>
      <span>{preparing ? "Preparation Day" : "Role locked"}</span></header>
    {preparing && <label>Preview role{" "}
      <select className="btn-secondary" value={chosen} disabled={saving} onChange={event => {
        setDraft({role:event.target.value, previous:role}); setMessage("");
      }}>{Object.entries(options).map(([id, item]) => <option key={id} value={id}>{item.name}</option>)}</select>
    </label>}
    {perk.spells.length ? <>
      <p>{perk.name} saves {perk.discount} clan mana on your first eligible cast.</p>
      <ul className="prep-plan__targets">{perk.spells.map(kind => <li key={kind}>
        <strong>{WAR_SPELLS[kind].name}</strong><span>{rules[kind].base_cost} → {used ? rules[kind].base_cost : rules[kind].base_cost - perk.discount} mana</span>
      </li>)}</ul>
      {perk.spells.includes("defensive_wall") && <p>Only leaders and elders can cast Defensive Wall.</p>}
    </> : <p>Neutral uses standard spell prices.</p>}
    <p className="battle-muted">{used ? "Your discount has been spent for this war." : "One discount per warrior per war."} Clan charges and cooldowns are shared.</p>
    {preparing && <><p className="battle-muted">Confirm during Preparation Day. Changing roles keeps any discount already spent.</p>
      <button className="btn-secondary" type="button" disabled={saving || offline || chosen === role} onClick={confirm}>
        {saving ? "Confirming…" : `Confirm ${perk.name}`}</button></>}
    {message && <p role="status">{message}</p>}
  </section>;
}
