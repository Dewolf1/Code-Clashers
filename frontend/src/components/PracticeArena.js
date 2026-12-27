"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Bookmark, Braces, Check, ChevronRight, Layers, Search } from "lucide-react";
import { api } from "@/lib/api";
import PracticeDifficulty from "./PracticeDifficulty";
import { useUser } from "@/context/UserContext";
import { DIFFICULTIES, lastPracticeDraft, practiceDraftKey, practiceMatches, verdictLabel } from "@/lib/practice";
import "@/styles/practice.css";

function ChallengeRow({ challenge, progress, hasDraft, saved, onBookmark }) {
  return <li className="practice-challenge-row"><Link href={`/problems/${encodeURIComponent(challenge.problem_id)}`} className="practice-challenge">
    <span className="practice-challenge__icon" data-solved={Boolean(progress?.solved)}>
      {progress?.solved ? <Check size={19} aria-hidden="true" /> : <Braces size={18} aria-hidden="true" />}
    </span>
    <span className="practice-challenge__main">
      <strong>{challenge.title}</strong>
      <small>{[challenge.category, ...(challenge.tags || []).filter((tag) => tag !== challenge.category).slice(0, 2)].filter(Boolean).join(" · ")}</small>
    </span>
    <PracticeDifficulty difficulty={challenge.difficulty} />
    <span className="practice-challenge__status">{progress?.solved ? "Solved" : hasDraft ? "Draft saved" : progress?.attempts ? verdictLabel(progress.last_status) : "New"}</span>
    <ChevronRight size={17} aria-hidden="true" />
  </Link>
    {onBookmark && <button className="practice-bookmark" type="button"
      aria-label={`Bookmark ${challenge.title}`} aria-pressed={saved}
      title={saved ? "Remove bookmark" : "Bookmark challenge"}
      onClick={() => onBookmark(challenge.problem_id)}>
      <Bookmark size={18} fill={saved ? "currentColor" : "none"} aria-hidden="true" />
    </button>}
  </li>;
}

function readBookmarks(storageKey) {
  if (!storageKey) return new Set();
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey));
    return new Set(Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export default function PracticeArena() {
  const { user, loading } = useUser();
  const uid = user?.uid;
  return <PracticeCatalog key={uid} uid={uid} loading={loading} />;
}

function PracticeCatalog({ uid, loading }) {
  const params = useSearchParams();
  const storageKey = uid ? `coc:practice:bookmarks:${uid}` : null;
  const [bookmarks, setBookmarks] = useState(() => readBookmarks(storageKey));
  const [bookmarkError, setBookmarkError] = useState(false);
  const savedToggle = useRef(null);
  const searchInput = useRef(null);
  const [catalog, setCatalog] = useState(null);
  const [progress, setProgress] = useState(null);
  const [drafts, setDrafts] = useState(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    api.listProblems().then((items) => { if (active) setCatalog({ items, retry }); })
      .catch(() => { if (active) setCatalog({ error: true, retry }); });
    return () => { active = false; };
  }, [retry]);

  useEffect(() => {
    if (loading || !catalog?.items || catalog.retry !== retry) return;
    let active = true;
    const ids = new Set();
    try {
      for (const item of catalog?.items || []) {
        const key = practiceDraftKey(uid, item.problem_id);
        if (["python", "javascript", "cpp", "java", "go"].some((lang) => localStorage.getItem(`${key}:${lang}`) !== null)) {
          ids.add(item.problem_id);
        }
      }
    } catch {
      // Storage may be unavailable in private browsing.
    }
    const localDrafts = { uid, ids, last: lastPracticeDraft(uid) };
    const request = uid ? api.getPracticeProgress() : Promise.resolve(null);
    request.then((result) => {
      if (!active) return;
      setDrafts(localDrafts);
      setProgress({ uid, entries: result?.entries || [], available: Boolean(result) });
    }).catch(() => {
      if (active) {
        setDrafts(localDrafts);
        setProgress({ uid, entries: [], available: false });
      }
    });
    return () => { active = false; };
  }, [uid, loading, retry, catalog]);

  const savedOnly = Boolean(uid) && params.get("saved") === "1";
  const query = params.get("q") || "";
  const difficulty = DIFFICULTIES.includes(params.get("difficulty")) ? params.get("difficulty") : "";
  const progressFilter = ["solved", "unsolved"].includes(params.get("status")) ? params.get("status") : "";
  const hasFilters = Boolean(query || difficulty || progressFilter || savedOnly);
  const current = catalog?.retry === retry ? catalog : null;
  const progressEntries = progress?.uid === uid ? progress?.entries || [] : [];
  const byChallenge = new Map(progressEntries.map((item) => [item.problem_id, item]));
  const all = current?.items || [];
  const canFilterProgress = progress?.uid === uid && progress?.available;
  const filtered = all.filter((item) => (!savedOnly || bookmarks.has(item.problem_id)) && practiceMatches(item, query, difficulty, canFilterProgress ? progressFilter : "", Boolean(byChallenge.get(item.problem_id)?.solved)))
    .sort((a, b) => DIFFICULTIES.indexOf(a.difficulty) - DIFFICULTIES.indexOf(b.difficulty) || a.title.localeCompare(b.title));
  const solved = all.filter((item) => byChallenge.get(item.problem_id)?.solved).length;
  const resume = all.find((item) => drafts?.uid === uid && item.problem_id === drafts?.last);

  function updateFilters(changes) {
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(changes)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    window.history.replaceState(null, "", url);
  }

  function filter(key, value) {
    updateFilters({ [key]: value });
  }

  function clearFilters() {
    updateFilters({ q: "", difficulty: "", status: "", saved: "" });
    searchInput.current?.focus();
  }

  function toggleBookmark(problemId) {
    const next = new Set(bookmarks);
    const removing = next.delete(problemId);
    if (!removing) next.add(problemId);
    try {
      localStorage.setItem(storageKey, JSON.stringify([...next]));
      if (removing && savedOnly) savedToggle.current?.focus();
      setBookmarks(next);
      setBookmarkError(false);
    } catch {
      setBookmarkError(true);
    }
  }

  return <div className="arena-container practice-page">
    <header className="practice-hero">
      <div><span className="battle-kicker"><Braces size={17} aria-hidden="true" /> Coding Challenges</span>
        <h1>Practice Arena</h1>
        <p>Choose a challenge, run your solution, and build up your solved list.</p>
      </div>
      {resume && <Link href={`/problems/${encodeURIComponent(resume.problem_id)}`} className="btn-primary practice-resume">
        <span><strong>Resume draft</strong><small>{resume.title}</small></span><ArrowRight size={18} aria-hidden="true" />
      </Link>}
    </header>

    <section className="practice-filters" aria-label="Filter challenges">
      <label className="practice-search"><Search size={18} aria-hidden="true" /><input ref={searchInput} type="search" aria-label="Search challenges"
        placeholder="Search challenges, categories, or tags" value={query} onChange={(event) => filter("q", event.target.value)} /></label>
      <div className="practice-filter-buttons" role="group" aria-label="Difficulty">
        {[["", "All"], ...DIFFICULTIES.map((id) => [id, id])].map(([id, label]) =>
          <button type="button" key={label} aria-pressed={difficulty === id} onClick={() => filter("difficulty", id)}>{label}</button>)}
      </div>
      <label className="practice-select"><span>Progress</span>
        <select aria-label="Progress" value={canFilterProgress ? progressFilter : ""} disabled={!canFilterProgress}
          onChange={(event) => filter("status", event.target.value)}>
          <option value="">All challenges</option><option value="solved">Solved</option><option value="unsolved">Unsolved</option>
        </select>
      </label>
      {uid && <button className="practice-bookmark practice-saved-filter" type="button"
        ref={savedToggle} aria-pressed={savedOnly} onClick={() => filter("saved", savedOnly ? "" : "1")}>
        <Bookmark size={16} aria-hidden="true" /> Saved
      </button>}
      {hasFilters && <button className="btn-secondary practice-clear-filters" type="button" onClick={clearFilters}>
        Clear filters
      </button>}
    </section>
    {bookmarkError && <p className="battle-notice" role="alert">Could not update bookmarks. Check that this browser allows local storage.</p>}

    {!current ? <p className="practice-empty battle-muted" role="status">Loading challenges…</p>
      : current.error ? <p className="battle-notice" role="alert">Challenges are unavailable. <button onClick={() => setRetry((value) => value + 1)}>Retry</button></p> : <>
        <section className="practice-catalog" aria-labelledby="practice-catalog-title">
          <header><div><h2 id="practice-catalog-title"><Layers size={20} aria-hidden="true" /> Challenges</h2>
            <p className="battle-muted" role="status">{filtered.length} {filtered.length === 1 ? "challenge" : "challenges"}</p></div>
            {canFilterProgress ? <div className="practice-overall"><strong>{solved} / {all.length} solved</strong>
              <progress aria-label="Challenges solved" value={solved} max={all.length || 1} /></div>
              : progress && <span className="battle-muted">{uid ? "Saved progress unavailable" : "Solve tracking requires an active session"}</span>}
          </header>
          {filtered.length ? <ul>{filtered.map((challenge) => <ChallengeRow key={challenge.problem_id}
            challenge={challenge} progress={byChallenge.get(challenge.problem_id)}
            hasDraft={drafts?.uid === uid && drafts?.ids.has(challenge.problem_id)}
            saved={bookmarks.has(challenge.problem_id)} onBookmark={uid ? toggleBookmark : null} />)}</ul>
            : <p className="practice-empty battle-muted">{
              !all.length ? "No challenges available yet."
                : savedOnly && !bookmarks.size ? "No bookmarks yet. Turn off Saved and bookmark a challenge to find it here."
                : savedOnly ? "No bookmarked challenges match these filters."
                : "No challenges match these filters."
            }</p>}
        </section>
      </>}
  </div>;
}
