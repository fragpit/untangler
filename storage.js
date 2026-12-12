function createLayoutStorage(model, report, getStorage = () => localStorage) {
  const key = 'untangler.' + model.config.id + '.v3';
  const historyKey = key + '.history';

  function load() {
    const session = { state: model.initialState(), dirty: false, past: [], future: [] };
    try {
      const raw = getStorage().getItem(key);
      if (raw !== null) {
        const state = JSON.parse(raw);
        if (!model.validState(state)) throw new Error('Invalid layout');
        for (const op of state.ops) delete op.grow;
        model.tidy(state);
        session.state = state;
        session.dirty = true;
      }
    } catch {
      report('Could not load the saved layout. Editing will replace it.');
    }
    try {
      const raw = getStorage().getItem(historyKey);
      if (raw !== null) {
        const history = model.unpackHistory(JSON.parse(raw));
        if (!history.past.length && !history.future.length) throw new Error('Invalid history');
        Object.assign(session, history);
      }
    } catch {
      report('Could not restore undo and redo history.');
    }
    return session;
  }

  function save({ state, dirty, past, future }) {
    try {
      const storage = getStorage();
      if (dirty) storage.setItem(key, JSON.stringify(state));
      else storage.removeItem(key);
    } catch {
      report('Could not save this layout. Changes may be lost when you leave.');
      return;
    }
    try {
      const storage = getStorage();
      if (past.length || future.length) storage.setItem(historyKey, JSON.stringify(model.packHistory({ past, future })));
      else storage.removeItem(historyKey);
      report('');
    } catch {
      try { getStorage().removeItem(historyKey); } catch {}
      report('Layout saved. Undo and redo history could not be saved.');
    }
  }

  return { load, save };
}

if (typeof module !== 'undefined') module.exports = createLayoutStorage;
