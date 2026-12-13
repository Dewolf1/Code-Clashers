// Coalesce invalidations while a snapshot is loading. One follow-up read is
// enough because the snapshot contains the entire committed battlefield.
export function watchWarSnapshot(load, onSnapshot, onError) {
  let stopped = false;
  let loading = false;
  let pending = false;
  let timer;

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
    } catch (error) {
      if (!stopped) onError(error);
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
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
