"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { replayUrl } from "@/lib/battle";
import PracticeWorkspace from "./PracticeWorkspace";

export default function ReplayRematch({ warId, eventId, broadcast, assignment, clan }) {
  const [context, setContext] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    const request = assignment ? api.getReviewAssignment(warId,clan,assignment) : api.getReplayRematch(warId,eventId);
    request.then(original => {
      if (active) setContext({original});
    }).catch(error => { if (active) setContext({error}); });
    return () => { active = false; };
  }, [warId,eventId,retry,assignment,clan]);
  const back = broadcast ? `/wars/${encodeURIComponent(warId)}/broadcast?${new URLSearchParams({replay:"1", event:eventId})}`
    : replayUrl(warId,eventId);
  return <main className="arena-container">
    <Link className="battle-text-link" href={assignment ? `/wars/${encodeURIComponent(warId)}#clan-review` : back}>← {assignment ? "Return to clan review" : "Return to replayed attack"}</Link>
    {context?.original?.goal && <p className="battle-notice">Practice goal · {context.original.goal}</p>}
    {!context ? <p role="status">Loading practice rematch…</p>
      : context.error ? <p className="battle-notice" role="alert">{context.error.status === 404
        ? "This attack or its practice challenge is unavailable."
        : <>Could not load this rematch. <button onClick={() => { setContext(null); setRetry(value => value+1); }}>Retry</button></>}</p>
      : <PracticeWorkspace problemId={context.original.problem_id} practiceRetry rematch={{warId,eventId:context.original.event || eventId,original:context.original,assignment:assignment ? {war:warId,clan,id:assignment} : null}} />}
  </main>;
}
