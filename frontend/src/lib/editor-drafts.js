import { LANG_LABELS } from "./practice";

// Preserve failed writes across client-side navigation, including a switch
// between two slots that happen to use the same challenge.
const unsavedDrafts = new Map();

export function saveDraft(key, field, value) {
  const id = `${key}:${field}`;
  try {
    localStorage.setItem(id, value);
    unsavedDrafts.delete(id);
  } catch {
    unsavedDrafts.set(id, value);
  }
}

export function isTemporaryDraft(key, language) {
  return Boolean(key && (unsavedDrafts.has(`${key}:language`) || unsavedDrafts.has(`${key}:${language}`)));
}

export function readDraft(key, field) {
  const id = `${key}:${field}`;
  if (unsavedDrafts.has(id)) return unsavedDrafts.get(id);
  try {
    return key ? localStorage.getItem(`${key}:${field}`) : null;
  } catch {
    return null;
  }
}

export function warDraftKey(uid, war, target, problem) {
  return `coc:draft:${uid}:${war}:${target}:${problem}`;
}

export function unfinishedDraft(key) {
  if (!key) return null;
  let meta;
  try { meta = JSON.parse(readDraft(key, "resume")); } catch { /* Older drafts have only code. */ }
  if (meta?.submitted) return null;
  const languages = [readDraft(key, "language"), meta?.language, ...Object.keys(LANG_LABELS)];
  const language = languages.find(lang => Object.hasOwn(LANG_LABELS, lang) && readDraft(key, lang) !== null);
  return language ? { language, meta } : null;
}
