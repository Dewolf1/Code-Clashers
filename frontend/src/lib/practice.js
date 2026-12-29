export const LANG_LABELS = {
  python: "Python 3",
  javascript: "JavaScript (Node.js)",
  cpp: "C++ (GCC 17)",
  java: "Java 21",
  go: "Go",
};

export const DIFFICULTIES = ["easy", "medium", "hard"];

const VERDICTS = {
  accepted: "Accepted",
  wrong_answer: "Wrong answer",
  compilation_error: "Compilation error",
  runtime_error: "Runtime error",
  time_limit_exceeded: "Time limit exceeded",
  memory_limit_exceeded: "Memory limit exceeded",
  pending: "Pending",
  running: "Running",
};

export function verdictLabel(status) {
  return VERDICTS[status] || "No verdict";
}

export function practiceDraftKey(uid, problemId) {
  return `coc:draft:${uid || "guest"}:practice:${problemId}`;
}

export function lastPracticeDraft(uid) {
  try {
    return localStorage.getItem(`coc:practice:last:${uid || "guest"}`);
  } catch {
    return null;
  }
}

export function rememberPracticeDraft(uid, problemId) {
  try {
    localStorage.setItem(`coc:practice:last:${uid || "guest"}`, problemId);
  } catch {
    // Draft storage can be disabled by the browser.
  }
}

export function practiceMatches(problem, query, difficulty, progressFilter, solved) {
  const text = [problem.title, problem.category, ...(problem.tags || [])].join(" ").toLowerCase();
  return (!difficulty || problem.difficulty === difficulty) &&
    (!progressFilter || (progressFilter === "solved" ? solved : !solved)) &&
    query.trim().toLowerCase().split(/\s+/).every((word) => text.includes(word));
}
