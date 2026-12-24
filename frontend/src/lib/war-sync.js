// Coalesce invalidations while a snapshot is loading. One follow-up read is
// enough because the snapshot contains the entire committed battlefield.
export function watchWarSnapshot(load, onSnapshot, onError) {
  let stopped = false;
  let loading = false;
  let pending = false;
  let timer;
  let checks = [];

  function finishChecks(snapshot) {
    for (const resolve of checks) resolve(snapshot);
    checks = [];
  }

  async function refresh() {
    if (stopped) return;
    if (loading) {
      pending = true;
      return;
    }
    clearTimeout(timer);
    loading = true;
    try {
      const snapshot = await load();
      if (!stopped) onSnapshot(snapshot);
      if (!pending) finishChecks(snapshot);
    } catch (error) {
      if (!stopped) onError(error);
      if (!pending) finishChecks(null);
    } finally {
      loading = false;
      if (!stopped) {
        if (pending) {
          pending = false;
          void refresh();
        } else {
          timer = setTimeout(refresh, 5000);
        }
      }
    }
  }

  return {
    refresh,
    // Launches need a read started after the click, including any queued invalidations.
    verify() {
      if (stopped) return Promise.resolve(null);
      return new Promise((resolve) => {
        checks.push(resolve);
        void refresh();
      });
    },
    stop() {
      stopped = true;
      finishChecks(null);
      clearTimeout(timer);
    },
  };
}

export function summarizeMissedActivity(lastSeen, war, activity) {
  const missed = activity.filter(({ type, id, data }) =>
    data.spell_type !== "recon" && !lastSeen.events.has(`${type}:${id}`))
    .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  if (!missed.length) return null;
  const attacks = missed.filter((event) => event.type === "attack").length;
  const changes = [];
  for (const side of ["a", "b"]) {
    const parts = [];
    for (const field of ["stars", "destruction"]) {
      const key = `clan_${side}_${field}`;
      const delta = Number(((war[key] ?? 0) - (lastSeen.war[key] ?? 0)).toFixed(2));
      if (!delta) continue;
      const unit = field === "destruction" ? "pts destruction" : Math.abs(delta) === 1 ? "star" : "stars";
      parts.push(`${delta > 0 ? "+" : ""}${delta} ${unit}`);
    }
    if (parts.length) changes.push(`${war[`clan_${side}_name`]} ${parts.join(", ")}`);
  }
  return { attacks, spells: missed.length - attacks, changes, first: `${missed[0].type}:${missed[0].id}` };
}
