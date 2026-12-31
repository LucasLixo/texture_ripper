// Holds the document and its undo history.
const LIMIT = 100;
const MERGE_MS = 700;

// `normalize(doc)` keeps derived parts of the document consistent before a change is recorded.
export function createStore(initial, normalize = () => {}) {
  const past = [];
  const future = [];
  const listeners = new Set();
  let doc = initial;
  let merge = { key: null, at: 0 };

  const emit = () => listeners.forEach((listener) => listener());
  const snapshot = () => structuredClone(doc);

  // Records `before` as an undo step, unless nothing changed since it was taken.
  // Commits with the same `key` in quick succession become a single step.
  const commit = (before, key = null) => {
    normalize(doc);
    if (JSON.stringify(before) !== JSON.stringify(doc)) {
      const merged = key !== null && key === merge.key && Date.now() - merge.at < MERGE_MS;
      if (!merged) past.push(before);
      if (past.length > LIMIT) past.shift();
      future.length = 0;
      merge = { key, at: Date.now() };
    }
    emit();
  };

  const travel = (from, to) => {
    if (!from.length) return;
    merge = { key: null, at: 0 };
    to.push(doc);
    doc = from.pop();
    emit();
  };

  return {
    get doc() {
      return doc;
    },
    subscribe: (listener) => listeners.add(listener),
    emit,
    snapshot,
    commit,
    // Throws away a live edit, going back to `before`.
    restore(before) {
      doc = before;
      emit();
    },
    change(mutate, key) {
      const before = snapshot();
      mutate(doc);
      commit(before, key);
    },
    undo: () => travel(past, future),
    redo: () => travel(future, past),
  };
}
