// Holds the document and its undo history.
const LIMIT = 100;

export function createStore(initial) {
  const past = [];
  const future = [];
  const listeners = new Set();
  let doc = initial;

  const emit = () => listeners.forEach((listener) => listener());
  const snapshot = () => structuredClone(doc);

  // Records `before` as an undo step, unless nothing changed since it was taken.
  const commit = (before) => {
    if (JSON.stringify(before) !== JSON.stringify(doc)) {
      past.push(before);
      if (past.length > LIMIT) past.shift();
      future.length = 0;
    }
    emit();
  };

  const travel = (from, to) => {
    if (!from.length) return;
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
    change(mutate) {
      const before = snapshot();
      mutate(doc);
      commit(before);
    },
    undo: () => travel(past, future),
    redo: () => travel(future, past),
  };
}
