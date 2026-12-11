"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import StarRating from "./StarRating";
import { battleMapUrl } from "@/lib/battle";

export default function BattleReport({ report, target, targetKey, warId, onClose }) {
  const dialog = useRef(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const passed = report.test_results.filter((test) => test.passed).length;
  const stars = report.stars_earned;
  const contribution = report.war_stars_added;
  const issue = {
    compilation_error: "Compilation failed. Open the execution console for details.",
    runtime_error: "The solution exited with a runtime error.",
    time_limit_exceeded: "The solution exceeded the time limit.",
    memory_limit_exceeded: "The solution exceeded the memory limit.",
  }[report.status];
  return (
    <dialog ref={dialog} className="battle-report" aria-labelledby="battle-report-title" onClose={onClose}>
      <p className="battle-kicker">Attack report · Base {target.slot_position}</p>
      <h2 id="battle-report-title">{stars === 3 ? "Perfect strike" : stars > 0 ? "Stars secured" : "Attack repelled"}</h2>
      <p className="battle-muted">{target.title}</p>
      <div className="battle-report__stars"><StarRating size={44} stars={stars} animate /></div>
      <dl className="battle-report__stats">
        <div><dt>Tests passed</dt><dd>{passed}/{report.test_results.length}</dd></div>
        <div><dt>Destruction</dt><dd>{report.destruction_pct}%</dd></div>
        <div><dt>Runtime</dt><dd>{report.total_time_ms} ms</dd></div>
      </dl>
      <p>{contribution > 0 ? `+${contribution} ${contribution === 1 ? "star" : "stars"} to your clan’s war score` : "Clan star total unchanged"}</p>
      {issue && <p className="battle-muted">{issue}</p>}
      <p className="battle-muted">Third star requires all tests passed in {report.third_star_time_ms} ms or less.</p>
      <div className="battle-report__actions">
        <Link autoFocus className="btn-primary" href={battleMapUrl(warId, targetKey, report.submission_id)}>Return to battlefield</Link>
        <button className="btn-secondary" type="button" onClick={() => dialog.current.close()}>Review code</button>
      </div>
    </dialog>
  );
}
