(() => {
  const topology = UntanglerTopology;
  const spacingKey = 'untangler.rowSpacing.v2';
  let chordScale = 1;
  try {
    const saved = Number(localStorage.getItem(spacingKey));
    if (saved >= 1 && saved <= 1.6) chordScale = saved;
  } catch {}
  const canopyKey = 'untangler.canopy';
  let canopyId = new URLSearchParams(window.location.search).get('canopy');
  if (!topology.canopies.some(item => item.id === canopyId)) {
    try { canopyId = localStorage.getItem(canopyKey); } catch {}
  }
  const canopy = topology.canopies.find(item => item.id === canopyId) ?? topology.canopies[0];
  const buildConfig = () => {
    const config = canopy.build();
    return config.rowSpacing ? { ...config, chordScale } : config;
  };
  let model = topology.createModel(buildConfig());
  const straightLines = model.config.cascades === false;
  const byId = (id) => document.getElementById(id);
  const meta = model.config.meta;
  byId('model-maker').textContent = meta.maker;
  byId('model-kind').textContent = meta.type;
  byId('model-name').textContent = meta.name;
  byId('model-note').textContent = meta.note;
  byId('manual-label').textContent = meta.chart.label;
  byId('manual-link').href = window.location.protocol === 'file:' ? meta.chart.local : meta.chart.href;
  document.title = meta.name + ' | Untangler';
  const canopySelect = byId('canopy-select');
  for (const item of topology.canopies) canopySelect.append(new Option(item.label, item.id));
  canopySelect.value = canopy.id;
  canopySelect.addEventListener('change', () => {
    try { localStorage.setItem(canopyKey, canopySelect.value); } catch {
      window.location.search = '?canopy=' + encodeURIComponent(canopySelect.value);
      return;
    }
    window.location.search = '';
  });
  if (model.config.singleRiser || model.config.fixedRisers) {
    for (const element of document.querySelectorAll('[data-object="left"], [data-object="right"], .connection-control')) element.hidden = true;
  }
  if (!model.config.rowSpacing) document.querySelector('.row-spacing').hidden = true;
  const viewport = byId('viewport');
  const objectButtons = [...document.querySelectorAll('[data-object]')];
  const modeButtons = [...document.querySelectorAll('[data-mode-button]')];
  const viewButtons = [...document.querySelectorAll('[data-view]')];
  const opButtons = [...document.querySelectorAll('[data-op]')];
  const selects = [...document.querySelectorAll('[data-slot]')];
  const splitSelect = document.getElementById('split-add');
  const reverseBox = document.getElementById('reverse');
  const passModeButtons = [...document.querySelectorAll('[data-pass-mode]')];
  const connected = byId('connected');
  const location = byId('location');
  const passButton = byId('pass');
  const swapButton = byId('swap');
  const clearButton = byId('clear-gaps');
  const resetButton = byId('reset');
  const clearSelectionButton = byId('clear-selection');
  const guideNext = byId('guide-next');
  const guidePlay = byId('guide-play');
  const guideHide = byId('guide-hide');
  const undoButton = byId('undo');
  const redoButton = byId('redo');
  const randomButton = byId('random');
  const randomDialog = byId('random-dialog');
  const stepsValue = byId('steps-value');
  const opsList = byId('ops-list');
  const tip = byId('line-tip');
  const passTarget = byId('pass-target');
  const sceneHint = byId('scene-hint');
  const hint = {
    direct: 'Drag sideways to twist, up or down to flip · Shift-drag to roll · Click a line to mark it · Drag empty space to orbit · Right-drag to pan',
    move: 'Drag the canopy or the rig to move it · Shift to move in depth',
    lines: 'Click lines for the entry gap, then the exit gap · Drag to orbit',
    split: 'Click the lines that stay on one side of the pass · Drag to orbit',
  };
  const dragTurnRate = 0.022;
  const bodyNames = { canopy: 'canopy', rig: 'rig', left: 'left riser', right: 'right riser' };
  let scene;
  const themeButton = byId('theme');
  function applyTheme(theme) {
    const root = document.documentElement;
    root.dataset.theme = theme;
    const dark = theme === 'dark';
    themeButton.setAttribute('aria-pressed', dark);
    themeButton.title = dark ? 'Switch to light theme' : 'Switch to dark theme';
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue('--page').trim();
    scene?.updateTheme();
  }
  applyTheme(document.documentElement.dataset.theme || 'light');
  themeButton.addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(theme);
    try { localStorage.setItem('untangler.theme', theme); } catch {}
  });

  try {
    scene = createUntanglerScene(viewport, model);
    scene.setCanopyScale(model.canopyFrame.scale);
  } catch (error) {
    console.error(error);
    const feedback = byId('viewport-error');
    feedback.textContent = 'WebGL could not start. Open this page in a browser that supports WebGL 2.';
    feedback.hidden = false;
    for (const control of document.querySelectorAll('button:not(#theme), select, input')) control.disabled = true;
    return;
  }

  const warning = byId('storage-warning');
  const storage = createLayoutStorage(model, message => {
    warning.textContent = message;
    warning.hidden = !message;
  });
  const historyLimit = 50;
  let { state, dirty, past: history, future } = storage.load();
  function save() {
    storage.save({ state, dirty, past: history, future });
  }
  function rememberState() {
    history.push({ state: structuredClone(state), dirty });
    future.length = 0;
    if (history.length > historyLimit) history.shift();
  }
  window.addEventListener('pagehide', () => {
    if (gesture?.edited || animating) save();
  });

  function shareLink(steps, level) {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('random', steps);
    url.searchParams.set('level', level);
    url.searchParams.set('canopy', canopy.id);
    return url.toString();
  }

  function readLevel(value) {
    const level = Number.parseInt(value, 10);
    return [1, 2, 3].includes(level) ? level : 1;
  }

  let sharedMessage = '';
  const query = new URLSearchParams(window.location.search);
  if (query.has('random')) {
    const steps = Math.min(20, Math.max(1, Number.parseInt(query.get('random'), 10) || 2));
    const seed = Number.parseInt(query.get('seed'), 10);
    const level = readLevel(query.get('level'));
    rememberState();
    state = model.initialState(true);
    const made = model.randomTangle(state, steps, Number.isFinite(seed) ? topology.seededRandom(seed) : Math.random, level);
    dirty = true;
    sharedMessage = 'Opened a random tangle of ' + made + (made === 1 ? ' move' : ' moves') + ', level ' + model.levels[level] + '. Untangle it!';
    window.history.replaceState(null, '', window.location.pathname);
    save();
  }

  let object = 'canopy';
  let mode = 'direct';
  let gaps = ['', '', '', '', '', ''];
  let viaOn = false;
  const viaToggle = byId('via-toggle');
  const slotOrder = () => (viaOn ? [0, 1, 4, 5, 2, 3] : [0, 1, 2, 3]);
  let nextPick = 0;
  let animating = false;
  let gesture = null;
  let aim = null;
  let preview = null;
  let finishedMessage = sharedMessage;

  function appendLegend(label, color) {
    const item = document.createElement('span');
    const swatch = document.createElement('i');
    swatch.style.backgroundColor = 'var(' + color + ')';
    item.append(swatch, label);
    byId('legend').append(item);
  }

  function appendOptions(label, color, lines) {
    for (const select of [...selects, splitSelect]) {
      const optgroup = document.createElement('optgroup');
      optgroup.label = label;
      optgroup.dataset.color = 'var(' + color + ')';
      for (const { id } of lines) optgroup.append(new Option(id, id));
      select.append(optgroup);
    }
  }
  if (straightLines) {
    for (const [key, group] of Object.entries(model.groups)) {
      appendLegend(group.label, group.color);
      appendOptions(group.label, group.color, model.stems.filter(stem => stem.group === key));
    }
  } else {
    const colorLower = Boolean(model.config.colorLower);
    for (const [key, label] of Object.entries(model.config.lowerGroups)) {
      appendOptions(label, colorLower ? model.groups[key].color : '--line-lower', model.stems.filter(stem => stem.group === key));
    }
    if (!colorLower) appendLegend('Lower lines', '--line-lower');
    for (const [key, group] of Object.entries(model.groups)) {
      appendLegend(group.label, group.color);
      appendOptions('Upper ' + group.label, group.color, model.leaves.filter(leaf => leaf.group === key));
    }
  }
  for (const select of [...selects, splitSelect]) select.prepend(new Option('Select a line', ''));
  splitSelect.value = '';
  let passMode = 'gaps';
  let splitLines = [];
  let inspectedLines = [];

  function body() {
    return model.motionBody(state, object);
  }

  function sceneObject() {
    const current = body();
    return current === 'rig' ? 'risers' : current;
  }

  function show() {
    scene.update(model.evaluate(state, { preview }), state.connected);
  }

  function gapZone() {
    const first = passMode === 'split' ? splitLines[0] : gaps.find(Boolean);
    return first ? model.zoneOf(first) : 'upper';
  }

  function passRequest() {
    const range = model.lineRange(gapZone());
    const t = range.min + Number(location.value) / 100 * (range.max - range.min);
    if (passMode === 'split') return { object, mode: 'split', lines: [...splitLines], reverse: reverseBox.checked, t };
    const request = { object, entry: gaps.slice(0, 2), exit: gaps.slice(2, 4), t };
    if (viaOn) request.via = gaps.slice(4, 6);
    return request;
  }

  function updateHistory() {
    undoButton.disabled = animating || history.length === 0;
    redoButton.disabled = animating || future.length === 0;
    randomButton.disabled = animating;
    const highlighted = focusedStep !== null || gaps.some(Boolean) || splitLines.length > 0 || inspectedLines.length > 0;
    resetButton.disabled = animating || !(dirty || highlighted);
  }

  const openGroups = new Set();
  let focusedStep = null;

  function focusStep(n) {
    closeGuide();
    focusedStep = focusedStep === n ? null : n;
    if (focusedStep === null) syncGaps();
    updateControls();
  }

  function clearFocus() {
    if (focusedStep === null) return;
    focusedStep = null;
    syncGaps();
  }

  function historyRow(entry) {
    const item = document.createElement('li');
    item.classList.toggle('cancelled', !entry.active);
    const number = document.createElement('span');
    number.className = 'op-number';
    number.textContent = '#' + entry.n;
    const label = document.createElement('span');
    label.textContent = entry.text;
    item.append(number, label);
    if (!entry.active) item.title = 'Undone by a later operation';
    if (entry.action) {
      item.classList.add('step');
      item.classList.toggle('focused', focusedStep === entry.n);
      item.tabIndex = 0;
      item.setAttribute('role', 'button');
      item.setAttribute('aria-pressed', focusedStep === entry.n);
      item.title = (entry.active ? '' : 'Undone by a later operation. ') + 'Click to show this step in the scene';
      item.addEventListener('click', () => focusStep(entry.n));
      item.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        focusStep(entry.n);
      });
    }
    return item;
  }

  let renderedLog;
  let renderedLength;
  let renderedFocus;
  function renderOpsList() {
    if (renderedLog === state.log && renderedLength === state.log?.length && renderedFocus === focusedStep) return;
    renderedLog = state.log;
    renderedLength = state.log?.length;
    renderedFocus = focusedStep;
    opsList.replaceChildren();
    const log = state.log ?? [];
    if (!log.length) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'No operations. The lines are untangled.';
      opsList.append(empty);
      return;
    }
    for (let i = 0; i < log.length; i++) {
      const entry = log[i];
      if (!entry.group) {
        opsList.append(historyRow(entry));
        continue;
      }
      const members = [];
      while (i < log.length && log[i].group === entry.group) members.push(log[i++]);
      i--;
      const item = document.createElement('li');
      item.className = 'group';
      item.classList.toggle('cancelled', members.every(member => !member.active));
      const details = document.createElement('details');
      details.open = openGroups.has(entry.group);
      details.addEventListener('toggle', () => {
        if (details.open) openGroups.add(entry.group);
        else openGroups.delete(entry.group);
      });
      const summary = document.createElement('summary');
      const left = members.filter(member => member.active).length;
      const levelName = model.levels[state.randomLevel] ? ' · ' + model.levels[state.randomLevel] : '';
      summary.textContent = 'Random tangle' + levelName + ', ' + members.length + (members.length === 1 ? ' move' : ' moves') +
        (left === members.length ? '' : ' · ' + left + ' left');
      const list = document.createElement('ol');
      list.className = 'ops-list';
      for (const member of members) list.append(historyRow(member));
      details.append(summary, list);
      item.append(details);
      opsList.append(item);
    }
  }

  function updateControls() {
    if (aim) clearAim();
    if (mode === 'direct') sceneHint.textContent = directHint();
    for (const control of [...selects, location, swapButton, clearButton, connected, ...opButtons, splitSelect, reverseBox, viaToggle, ...passModeButtons]) control.disabled = animating;
    for (const button of modeButtons) button.disabled = animating && button.dataset.modeButton !== 'direct';
    connected.checked = state.connected;
    for (const button of objectButtons) {
      const key = button.dataset.object;
      const reachable = !(state.connected && (key === 'left' || key === 'right'));
      button.disabled = animating || !reachable;
      button.setAttribute('aria-pressed', key === object);
      if (key === 'risers') button.textContent = state.connected ? 'Rig' : 'Both risers';
    }
    const focused = focusedStep === null ? null : (state.log ?? []).find(entry => entry.n === focusedStep && entry.action);
    if (focusedStep !== null && !focused) focusedStep = null;
    scene.setSelectedObject(focused ? (focused.action.body === 'rig' ? 'risers' : focused.action.body) : sceneObject());
    const request = passRequest();
    const complete = passMode === 'split' ? splitLines.length > 0 : slotOrder().every(slot => gaps[slot]);
    const error = complete && !animating ? model.validatePass(state, request) : null;
    const plan = complete && !error && !animating ? model.passPreview(state, request) : null;
    passButton.disabled = animating || !complete || Boolean(error);
    const name = body() === 'rig' && !state.connected ? 'both risers' : bodyNames[body()];
    byId('pass-label').textContent = animating ? 'In progress…' : 'Pass ' + name + ' through';
    scene.setFaded(plan && !focused && !guideStep ? plan.sides[1] : []);
    if (focused && !animating) {
      const guide = model.actionGuide(state, focused.action);
      scene.setSelection({ entry: guide.first, exit: guide.second });
      if (guide.arc) scene.setArc(guide.arc);
      else scene.setCut(guide.arrow);
    } else if (guideStep && !animating) {
      if (guideStep.arc) scene.setArc(guideStep.arc);
      else scene.setCut(guideStep.arrow);
    } else scene.setCut(plan?.arrow ?? null);
    if (!animating) {
      let message = 'Choose the entry and exit gaps.';
      if (passMode === 'split') {
        message = complete
          ? error || request.lines.join(', ') + (request.lines.length === 1 ? ' stays' : ' stay') + ' on one side, every other line on the other. The red arrow shows where and which way the body passes.'
          : 'Choose the lines that stay on one side.';
      } else if (complete) {
        const middle = request.via ? ', middle ' + request.via.join('|') : '';
        message = error || 'Entry ' + request.entry.join('|') + middle + ', exit ' + request.exit.join('|') + '. The red arrow goes between ' +
          bundleName(plan.sides[0]) + ' and ' + bundleName(plan.sides[1], true).replace(/^All the/, 'all the') + '.';
      } else if (gaps.some(Boolean)) message = 'Choose ' + slotOrder().filter(slot => !gaps[slot]).length + ' more line(s).';
      byId('pass-message').textContent = finishedMessage || message;
    }
    const count = state.ops.length;
    byId('pass-count').textContent = count
      ? 'Tangled · ' + count + (count === 1 ? ' knot left' : ' knots left')
      : 'Untangled';
    renderGuide();
    renderOpsList();
    updateHistory();
  }

  let guideOn = false;
  let guideStep = null;
  let guideTimer = null;

  function findGuideStep() {
    guideStep = guideOn ? model.nextStep(state) : null;
    if (guideStep) {
      const { arrow, arc } = model.actionGuide(state, guideStep.action);
      Object.assign(guideStep, { arc, arrow });
    }
    scene.setKnot(guideStep);
  }

  function stopPlaying() {
    clearTimeout(guideTimer);
    guideTimer = null;
  }

  function openGuide() {
    guideOn = true;
    focusedStep = null;
    syncGaps();
    setInspectedLines([]);
    findGuideStep();
    updateControls();
  }

  function closeGuide() {
    stopPlaying();
    guideOn = false;
    findGuideStep();
  }

  function bundleName(ids, rest) {
    const lines = model.zoneOf(ids[0]) === 'lower' ? model.stems : model.leaves;
    const inside = new Set(ids);
    const same = list => list.length === inside.size && list.every(line => inside.has(line.id));
    const count = ' (' + ids.length + ')';
    if (same(lines)) return 'All lines' + count;
    for (const side of ['left', 'right']) {
      if (!model.config.singleRiser && same(lines.filter(line => line.riser === side))) return 'All ' + side + ' lines' + count;
    }
    const groups = [...new Set(lines.filter(line => inside.has(line.id)).map(line => line.group))];
    if (same(lines.filter(line => groups.includes(line.group)))) {
      const lower = model.config.lowerGroups;
      return groups.map(key => (lower && lines === model.stems ? lower[key] : model.groups[key].label)).join(' + ') + count;
    }
    if (rest) return 'All the other lines' + count;
    return ids.length <= 6 ? ids.join(', ') : ids.slice(0, 5).join(', ') + ' and ' + (ids.length - 5) + ' more';
  }

  function guideText(step) {
    const { action } = step;
    const name = { canopy: 'the canopy', rig: 'the rig', left: 'the left riser', right: 'the right riser' }[action.body];
    const times = count => (count > 1 ? ', ' + count + ' times' : '');
    const turns = step.turns === 0.5 ? 'half a turn' : step.turns === 1 ? 'one full turn' : step.turns + ' turns';
    const look = step.kind === 'block' && step.second.length
      ? 'The first bundle is twisted by ' + turns + '. The other lines are not twisted here.'
      : step.second.length
      ? 'Two bundles. Each is twisted by ' + turns + ', one clockwise, the other counterclockwise.'
      : 'One bundle twisted by ' + turns + '.';
    const why = {
      twist: 'The rig or the canopy turned around.',
      flip: 'The rig or the canopy ' + (step.axis === 'x' ? 'flipped' : 'rolled') + ' through the lines between these two bundles.',
      pass: 'The rig or the canopy went through the gap between these two bundles.',
      block: 'Half of an earlier knot: its other half is already gone or sits higher up.',
    }[step.kind];
    let move;
    if (action.kind === 'twist') {
      const turn = name + ' ' + (action.halfTurns > 0 ? 'clockwise' : 'counterclockwise') + ' by ' + Math.abs(action.halfTurns) * 180 + '°, seen from above';
      move = ['left', 'right'].includes(action.body) && state.connected ? 'Unhook ' + name + ', turn it' + turn.slice(name.length) + ', and hook it back.' : 'Turn ' + turn + '.';
    } else if (action.kind === 'flip') {
      const forward = action.turns > 0;
      move = (action.axis === 'x' ? 'Flip ' + name + (forward ? ' forward' : ' back') : 'Roll ' + name + (forward ? ' to the left' : ' to the right')) +
        ' by a full turn' + times(Math.abs(action.turns)) + '.';
    } else move = 'Pass ' + name + ' between the two bundles along the arrow' + times(Math.abs(action.turns)) + '.';
    return { look, why, move };
  }

  function renderGuide() {
    const tangled = state.ops.length > 0;
    const playing = guideTimer !== null;
    byId('guide-intro').hidden = Boolean(guideStep);
    byId('guide-intro').textContent = !tangled
      ? 'The lines are untangled. Make a random tangle and this guide will show how to clear it, knot by knot.'
      : guideOn && !guideStep && !animating
        ? 'No single move removes a knot here. Use Undo or try a move of your own.'
        : 'Do not look at the whole tangle. Start at the rig and take only the first knot above it.';
    byId('guide-step').hidden = !guideStep;
    guideNext.disabled = animating || playing || !tangled || (guideOn && !guideStep);
    byId('guide-next-label').textContent = guideStep ? 'Do this step' : 'Show the first knot';
    guidePlay.disabled = !playing && (animating || !tangled || (guideOn && !guideStep));
    guidePlay.textContent = playing ? 'Stop' : 'Play all steps';
    guideHide.hidden = !guideOn || !tangled;
    if (!guideStep) return;
    const left = state.ops.length;
    byId('guide-count').textContent = (guideStep.index ? 'Knot ' + (guideStep.index + 1) + ' from the rig' : 'The knot nearest to the rig') +
      ' · ' + left + (left === 1 ? ' knot left' : ' knots left');
    const text = guideText(guideStep);
    byId('guide-look').textContent = text.look;
    byId('guide-why').textContent = text.why;
    byId('guide-do').textContent = text.move;
    byId('guide-bundles').replaceChildren(...[guideStep.first, guideStep.second].filter(ids => ids.length).map((ids, index) => {
      const item = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = bundleName(ids, index === 1);
      item.append(document.createElement('i'), label);
      return item;
    }));
  }

  function doGuideStep() {
    if (animating || !guideStep) return;
    if (gesture?.kind) {
      stopPlaying();
      return;
    }
    const { action, index } = guideStep;
    const message = guideText(guideStep).move;
    const knot = state.ops[index];
    object = action.body === 'rig' ? 'risers' : action.body;
    const turnsRig = knot.kind === 'twist' && action.body === 'rig' && knot.body === 'canopy' && knot.halfTurns % 2 === 0;
    const shown = turnsRig ? { ...knot, body: 'rig', halfTurns: -knot.halfTurns } : { ...knot };
    const ghost = { ...state, ops: state.ops.map(op => (op === knot ? shown : op)) };
    const axis = action.kind === 'flip' ? new THREE.Vector3(action.axis === 'x' ? 1 : 0, 0, action.axis === 'z' ? 1 : 0) : null;
    animate(1100, t => {
      if (axis) scene.setTilt({ objects: tiltObjects(), axis, angle: action.turns * 2 * Math.PI * t });
      if (knot.kind === 'twist') shown.angle = shown.halfTurns * Math.PI * (1 - t);
      else shown.grow = Math.max(0.02, 1 - t);
      scene.update(model.evaluate(ghost), state.connected);
    }, () => {
      scene.setTilt(null);
      recordEdit();
      model.applyStep(state, action);
      finishedMessage = 'Done: ' + message;
    });
  }

  function playNext() {
    stopPlaying();
    if (!guideOn || !guideStep) {
      updateControls();
      return;
    }
    guideTimer = setTimeout(doGuideStep, 2200);
    updateControls();
  }

  guideNext.addEventListener('click', () => {
    if (guideStep) doGuideStep();
    else openGuide();
  });
  guidePlay.addEventListener('click', () => {
    if (guideTimer !== null) {
      stopPlaying();
      updateControls();
      return;
    }
    if (!guideOn) openGuide();
    playNext();
  });
  guideHide.addEventListener('click', () => {
    closeGuide();
    updateControls();
  });

  function refresh() {
    if (body() !== object && object !== 'risers' && object !== 'canopy') object = 'risers';
    show();
    findGuideStep();
    if (guideTimer !== null) {
      playNext();
      return;
    }
    updateControls();
  }

  function recordEdit() {
    clearFocus();
    rememberState();
    dirty = true;
    finishedMessage = '';
    updateHistory();
  }

  function chooseObject(next) {
    object = state.connected && (next === 'left' || next === 'right') ? 'risers' : next;
    finishedMessage = '';
    updateControls();
  }

  function setInspectedLines(ids) {
    inspectedLines = ids;
    scene.setInspected(inspectedLines);
    clearSelectionButton.hidden = inspectedLines.length === 0;
    byId('clear-selection-label').textContent = 'Clear selection (' + inspectedLines.length + ')';
    updateHistory();
  }

  function inspectLine(id) {
    const stemOf = line => model.strand(line)?.stem;
    if (inspectedLines.includes(id)) setInspectedLines(inspectedLines.filter(line => line !== id));
    else setInspectedLines([...inspectedLines.filter(line => stemOf(id) !== line && stemOf(line) !== id), id]);
  }

  function chooseMode(next) {
    hideAim();
    if (next === 'lines') setInspectedLines([]);
    mode = next;
    viewport.dataset.mode = mode;
    modeButtons.forEach(button => button.setAttribute('aria-pressed', button.dataset.modeButton === mode));
    const hintKey = mode === 'lines' && passMode === 'split' ? 'split' : mode;
    sceneHint.textContent = mode === 'direct' ? directHint() : hint[hintKey];
    tip.hidden = true;
    scene.setHover(null);
    scene.showAttachments(mode === 'lines');
  }

  function chooseView(view) {
    hideAim();
    scene.setView(view);
    if (mode === 'direct') sceneHint.textContent = directHint();
    for (const button of viewButtons) button.setAttribute('aria-pressed', button.dataset.view === view);
  }

  function renderSplitLines() {
    const list = byId('split-lines');
    list.replaceChildren();
    if (!splitLines.length) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'No lines yet';
      list.append(empty);
    }
    for (const id of splitLines) {
      const item = document.createElement('li');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Remove ' + id);
      remove.addEventListener('click', () => toggleSplitLine(id));
      item.append(id, remove);
      list.append(item);
    }
  }

  function toggleSplitLine(id) {
    if (!id) return;
    clearFocus();
    const zoneBefore = gapZone();
    const stemOf = line => model.strand(line)?.stem;
    if (splitLines.includes(id)) splitLines = splitLines.filter(line => line !== id);
    else {
      const related = splitLines.findIndex(other => stemOf(id) === other || stemOf(other) === id);
      if (related >= 0) splitLines[related] = id;
      else splitLines.push(id);
    }
    if (gapZone() !== zoneBefore) location.value = 50;
    finishedMessage = '';
    syncGaps();
    updateControls();
  }

  function choosePassMode(next) {
    passMode = next;
    passModeButtons.forEach(button => button.setAttribute('aria-pressed', button.dataset.passMode === passMode));
    byId('gap-fields').hidden = passMode !== 'gaps';
    byId('split-fields').hidden = passMode !== 'split';
    swapButton.hidden = passMode !== 'gaps';
    if (mode === 'lines') sceneHint.textContent = passMode === 'split' ? hint.split : hint.lines;
    finishedMessage = '';
    syncGaps();
    updateControls();
  }

  function syncGaps() {
    renderSplitLines();
    if (passMode === 'split') {
      scene.setSelection({ entry: splitLines, exit: [] });
      return;
    }
    for (const select of selects) {
      const slot = Number(select.dataset.slot);
      select.value = gaps[slot];
      for (const option of select.options) option.disabled = Boolean(option.value && gaps[slot ^ 1] === option.value);
    }
    scene.setSelection({ entry: [...gaps.slice(0, 2), ...(viaOn ? gaps.slice(4, 6) : [])], exit: gaps.slice(2, 4) });
  }

  function setGap(index, id) {
    clearFocus();
    const zoneBefore = gapZone();
    if (id && gaps[index ^ 1] === id) gaps[index ^ 1] = '';
    gaps[index] = id;
    const order = slotOrder();
    const empty = order.find(slot => !gaps[slot]);
    nextPick = empty ?? order[(order.indexOf(index) + 1) % order.length];
    if (gapZone() !== zoneBefore) location.value = 50;
    finishedMessage = '';
    syncGaps();
    updateControls();
  }

  objectButtons.forEach(button => button.addEventListener('click', () => chooseObject(button.dataset.object)));
  connected.addEventListener('change', () => {
    recordEdit();
    state.connected = connected.checked;
    if (state.connected && (object === 'left' || object === 'right')) object = 'risers';
    refresh();
    save();
  });
  modeButtons.forEach(button => button.addEventListener('click', () => chooseMode(button.dataset.modeButton)));
  viewButtons.forEach(button => button.addEventListener('click', () => chooseView(button.dataset.view)));
  selects.forEach(select => select.addEventListener('change', () => setGap(Number(select.dataset.slot), select.value)));
  viaToggle.addEventListener('change', () => {
    viaOn = viaToggle.checked;
    for (const label of document.querySelectorAll('.via-slot')) label.hidden = !viaOn;
    if (!viaOn) gaps[4] = gaps[5] = '';
    nextPick = slotOrder().find(slot => !gaps[slot]) ?? 0;
    finishedMessage = '';
    syncGaps();
    updateControls();
  });
  location.addEventListener('input', updateControls);
  const spacingInput = byId('row-spacing');
  const spacingValue = byId('row-spacing-value');
  spacingInput.value = Math.round(chordScale * 100);
  spacingValue.value = spacingInput.value + '%';
  spacingInput.addEventListener('input', () => {
    chordScale = Number(spacingInput.value) / 100;
    spacingValue.value = spacingInput.value + '%';
    model = topology.createModel(buildConfig());
    scene.setCanopyScale(model.canopyFrame.scale);
    refresh();
  });
  spacingInput.addEventListener('change', () => {
    try { localStorage.setItem(spacingKey, String(chordScale)); } catch {}
  });
  reverseBox.addEventListener('change', updateControls);
  passModeButtons.forEach(button => button.addEventListener('click', () => choosePassMode(button.dataset.passMode)));
  splitSelect.addEventListener('change', () => {
    toggleSplitLine(splitSelect.value);
    splitSelect.value = '';
  });
  swapButton.addEventListener('click', () => {
    gaps = [...gaps.slice(2, 4), ...gaps.slice(0, 2), ...gaps.slice(4, 6)];
    finishedMessage = '';
    syncGaps();
    updateControls();
  });
  clearButton.addEventListener('click', () => {
    gaps = ['', '', '', '', '', ''];
    splitLines = [];
    nextPick = 0;
    finishedMessage = '';
    syncGaps();
    updateControls();
  });
  byId('zoom-in').addEventListener('click', () => scene.changeZoom(1.15));
  byId('zoom-out').addEventListener('click', () => scene.changeZoom(1 / 1.15));

  const workbench = viewport.closest('.workbench');
  const fullscreenButton = byId('fullscreen');
  const outsideWorkbench = document.querySelectorAll('.site-header, .workspace-heading, .model-note');
  let windowedAspect;
  function syncFullscreen() {
    const expanded = document.fullscreenElement === workbench || workbench.classList.contains('is-expanded');
    const label = expanded ? 'Exit fullscreen' : 'Enter fullscreen';
    fullscreenButton.setAttribute('aria-label', label);
    fullscreenButton.title = label;
    scene.setFramingAspect(expanded ? windowedAspect : null);
  }

  function setWindowExpanded(expanded) {
    workbench.classList.toggle('is-expanded', expanded);
    document.body.classList.toggle('scene-expanded', expanded);
    for (const element of outsideWorkbench) element.inert = expanded;
    syncFullscreen();
    fullscreenButton.focus({ preventScroll: true });
  }

  document.addEventListener('fullscreenchange', syncFullscreen);
  fullscreenButton.addEventListener('click', async () => {
    if (document.fullscreenElement === workbench) {
      await document.exitFullscreen();
      return;
    }
    if (workbench.classList.contains('is-expanded')) {
      setWindowExpanded(false);
      return;
    }
    const { width, height } = viewport.getBoundingClientRect();
    windowedAspect = height ? width / height : null;
    if (document.fullscreenEnabled && workbench.requestFullscreen) {
      try {
        await workbench.requestFullscreen();
        return;
      } catch {}
    }
    setWindowExpanded(true);
  });
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !workbench.classList.contains('is-expanded')) return;
    event.preventDefault();
    setWindowExpanded(false);
  });

  function undo() {
    if (animating || !history.length) return;
    stopPlaying();
    gesture = null;
    preview = null;
    clearFocus();
    future.push({ state: structuredClone(state), dirty });
    ({ state, dirty } = history.pop());
    finishedMessage = 'Last change undone.';
    refresh();
    save();
  }
  function redo() {
    if (animating || !future.length) return;
    stopPlaying();
    gesture = null;
    preview = null;
    clearFocus();
    history.push({ state: structuredClone(state), dirty });
    ({ state, dirty } = future.pop());
    finishedMessage = 'Change redone.';
    refresh();
    save();
  }

  let randomSteps = 2;
  const levelInputs = [...document.querySelectorAll('input[name="level"]')];
  function chosenLevel() {
    return readLevel(levelInputs.find(input => input.checked)?.value);
  }
  levelInputs.forEach(input => input.addEventListener('change', () => setRandomSteps(randomSteps)));
  function setRandomSteps(value) {
    randomSteps = Math.min(20, Math.max(1, value));
    stepsValue.value = randomSteps;
    byId('steps-minus').disabled = randomSteps <= 1;
    byId('steps-plus').disabled = randomSteps >= 20;
    byId('share-link').value = shareLink(randomSteps, chosenLevel());
  }
  byId('copy-link').addEventListener('click', async () => {
    const field = byId('share-link');
    try {
      await navigator.clipboard.writeText(field.value);
      byId('copy-link').textContent = 'Copied';
    } catch {
      field.select();
      byId('copy-link').textContent = 'Press ⌘C';
    }
  });
  byId('steps-minus').addEventListener('click', () => setRandomSteps(randomSteps - 1));
  byId('steps-plus').addEventListener('click', () => setRandomSteps(randomSteps + 1));
  randomButton.addEventListener('click', () => {
    if (animating) return;
    stopPlaying();
    updateControls();
    byId('copy-link').textContent = 'Copy link';
    setRandomSteps(randomSteps);
    randomDialog.returnValue = '';
    randomDialog.showModal();
    byId('steps-generate').focus();
  });
  randomDialog.addEventListener('close', () => {
    if (randomDialog.returnValue !== 'generate') return;
    openGroups.clear();
    gesture = null;
    preview = null;
    recordEdit();
    const level = chosenLevel();
    const made = model.randomTangle(state, randomSteps, Math.random, level);
    finishedMessage = 'Made a random tangle of ' + made + (made === 1 ? ' move' : ' moves') + ', level ' + model.levels[level] + '. Untangle it!';
    refresh();
    save();
  });

  undoButton.addEventListener('click', undo);
  redoButton.addEventListener('click', redo);
  window.addEventListener('keydown', event => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    const wantsRedo = (event.code === 'KeyZ' && event.shiftKey) || (event.code === 'KeyY' && !event.shiftKey);
    const wantsUndo = event.code === 'KeyZ' && !event.shiftKey;
    if (wantsRedo && !animating && future.length) {
      event.preventDefault();
      redo();
    } else if (wantsUndo && !animating && history.length) {
      event.preventDefault();
      undo();
    }
  });

  clearSelectionButton.addEventListener('click', () => setInspectedLines([]));

  resetButton.addEventListener('click', () => {
    closeGuide();
    gesture = null;
    preview = null;
    recordEdit();
    state = model.initialState();
    dirty = false;
    object = 'canopy';
    gaps = ['', '', '', '', '', ''];
    viaOn = false;
    viaToggle.checked = false;
    for (const label of document.querySelectorAll('.via-slot')) label.hidden = true;
    splitLines = [];
    nextPick = 0;
    focusedStep = null;
    setInspectedLines([]);
    reverseBox.checked = false;
    finishedMessage = '';
    scene.setTilt(null);
    scene.setHover(null);
    scene.setCut(null);
    choosePassMode('gaps');
    syncGaps();
    chooseMode('direct');
    refresh();
    chooseView('iso');
    save();
  });

  function animate(duration, frame, done) {
    animating = true;
    updateControls();
    const start = performance.now();
    const length = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : duration;
    function step(now) {
      const t = length ? Math.min(1, (now - start) / length) : 1;
      frame(t * t * (3 - 2 * t));
      if (t < 1) requestAnimationFrame(step);
      else {
        animating = false;
        done();
        refresh();
        save();
      }
    }
    requestAnimationFrame(step);
  }

  function outcome(result, message) {
    if (result.op) return message;
    return state.ops.length ? message + ' It cancelled or merged with an earlier move.' : message + ' The lines are untangled.';
  }

  function grow(op, message) {
    finishedMessage = message;
    if (!op) {
      refresh();
      save();
      return;
    }
    animate(650, t => {
      op.grow = Math.max(0.02, t);
      show();
    }, () => { delete op.grow; });
  }

  function commitTwist(halfTurns, fromAngle) {
    if (!halfTurns) {
      if (!fromAngle) return;
      const start = fromAngle;
      animate(180, t => {
        preview = model.twistPreview(state, object, start * (1 - t));
        show();
      }, () => { preview = null; });
      return;
    }
    const target = halfTurns * Math.PI;
    const start = fromAngle ?? 0;
    animate(fromAngle === undefined ? 600 : 200, t => {
      preview = model.twistPreview(state, object, start + (target - start) * t);
      show();
    }, () => {
      preview = null;
      recordEdit();
      const result = model.addTwist(state, object, halfTurns);
      finishedMessage = outcome(result, 'Twisted the ' + bodyNames[body()] + ' ' + (halfTurns > 0 ? 'clockwise' : 'counterclockwise') + ' by ' + Math.abs(halfTurns) * 180 + '°.');
    });
  }

  function commitFlip(axis, turns) {
    if (!turns) return;
    recordEdit();
    const result = model.addFlip(state, object, axis, turns);
    const direction = axis === 'x' ? (turns > 0 ? 'Flipped forward' : 'Flipped back') : (turns > 0 ? 'Rolled left' : 'Rolled right');
    const done = direction.split(' ');
    grow(result.op, outcome(result, done[0] + ' the ' + bodyNames[body()] + ' ' + done[1] + ' by ' + Math.abs(turns) * 360 + '°.'));
  }

  opButtons.forEach(button => button.addEventListener('click', () => {
    if (animating) return;
    const turn = Number(button.dataset.turn);
    if (button.dataset.op === 'twist') commitTwist(turn);
    else commitFlip(button.dataset.axis, turn);
  }));

  passButton.addEventListener('click', () => {
    if (animating) return;
    commitPass(passRequest());
  });

  function commitPass(request) {
    const error = model.validatePass(state, request);
    if (error) {
      finishedMessage = error;
      updateControls();
      return;
    }
    recordEdit();
    const result = model.addPass(state, request);
    const done = !request.entry
      ? 'Passed the ' + bodyNames[body()] + ' between ' + request.lines.join(', ') + ' and the rest' + (request.reverse ? ' in reverse.' : '.')
      : 'Passed the ' + bodyNames[body()] + ' through ' + request.entry.join('|') + ' and out through ' + request.exit.join('|') + '.';
    grow(result.op, outcome(result, done));
  }

  function tiltObjects() {
    const current = body();
    if (current === 'canopy') return ['canopy'];
    if (current === 'rig') return ['risers', 'left', 'right'];
    return [current];
  }

  function nearestAxis(vector) {
    const horizontal = new THREE.Vector3(vector.x, 0, vector.z);
    if (Math.abs(horizontal.x) >= Math.abs(horizontal.z)) return { name: 'x', sign: Math.sign(horizontal.x) || 1, vector: new THREE.Vector3(Math.sign(horizontal.x) || 1, 0, 0) };
    return { name: 'z', sign: Math.sign(horizontal.z) || 1, vector: new THREE.Vector3(0, 0, Math.sign(horizontal.z) || 1) };
  }

  const canvas = scene.canvas;

  function canAim() {
    return mode === 'direct' && state.connected && object === 'risers' && !animating && !guideOn && focusedStep === null;
  }

  function directHint() {
    if (!canAim()) return state.connected ? 'Select Rig, then click a gap · ' + hint.direct : hint.direct;
    const { toward } = scene.screenAxes();
    if (Math.hypot(toward.x, toward.z) < 0.35) return 'Orbit to a side view to pass the rig through the lines.';
    return 'Drag empty space to orbit · Click a gap to pass the rig away from you · Click a line to mark it';
  }

  function clearAim() {
    aim = null;
    passTarget.hidden = true;
    syncGaps();
  }

  function hideAim() {
    if (aim) updateControls();
  }

  function aimAt(event) {
    const { origin, direction } = scene.passRay(event);
    return model.rigPassAt(state, origin, direction);
  }

  function previewAim(event) {
    if (scene.pickBody(event) || pickedLine(event)) return hideAim();
    const plan = aimAt(event);
    if (!plan) return hideAim();
    aim = { request: plan.request, x: event.clientX, y: event.clientY };
    const { entry, exit } = plan.request;
    passTarget.hidden = false;
    passTarget.style.left = event.offsetX + 'px';
    passTarget.style.top = event.offsetY + 'px';
    sceneHint.textContent = 'Click to pass the rig · Entry ' + entry.join(' | ') + ' → Exit ' + exit.join(' | ');
    scene.setFaded([]);
    scene.setSelection({ entry, exit });
    scene.setCut(plan.arrow);
  }

  function clickScene(event) {
    if (gesture.aimed && canAim()) return commitPass(gesture.aimed);
    const id = pickedLine(event);
    if (id) return inspectLine(id);
    if (!canAim()) return;
    const plan = aimAt(event);
    if (plan) commitPass(plan.request);
  }

  function pickedLine(event) {
    const id = scene.pickLine(event);
    return id && straightLines && model.zoneOf(id) === 'upper' ? model.strand(id).stem : id;
  }
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    hideAim();
    scene.changeZoom(Math.exp(-event.deltaY * 0.0013));
  }, { passive: false });

  canvas.addEventListener('pointerdown', event => {
    if (gesture || (event.button !== 0 && event.button !== 2)) return;
    const aimed = aim?.x === event.clientX && aim.y === event.clientY ? aim.request : null;
    hideAim();
    const primary = event.button === 0;
    const selecting = primary && mode === 'lines' && !animating;
    const picked = primary && !selecting && !animating ? scene.pickBody(event) : null;
    if (picked) chooseObject(picked);
    const pan = !primary || (!picked && event.shiftKey);
    let action = 'orbit';
    if (pan) action = 'pan';
    else if (picked) action = mode === 'move' ? 'move' : 'rotate';
    gesture = {
      id: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY,
      distance: 0, action, aimed, selecting: selecting && !pan, edited: false, kind: null, angle: 0,
    };
    canvas.setPointerCapture(event.pointerId);
  });

  canvas.addEventListener('pointermove', event => {
    if (!gesture && canAim()) return previewAim(event);
    if (mode === 'lines' && !gesture) {
      const id = pickedLine(event);
      tip.hidden = !id;
      const name = straightLines ? (id === 'C' ? 'Centre line' : 'Line ' + id) : id + (model.zoneOf(id) === 'lower' ? ' · lower line' : ' · upper line');
      tip.textContent = id ? name : '';
      tip.style.left = Math.min(event.offsetX, viewport.clientWidth - tip.offsetWidth - 13) + 'px';
      tip.style.top = Math.min(event.offsetY, viewport.clientHeight - 33) + 'px';
      scene.setHover(id);
      return;
    }
    if (!gesture || event.pointerId !== gesture.id) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    gesture.x = event.clientX;
    gesture.y = event.clientY;
    gesture.distance += Math.abs(dx) + Math.abs(dy);
    if (gesture.distance < 3) return;
    if (gesture.action === 'pan') {
      scene.pan(dx, dy);
      return;
    }
    if (gesture.action === 'orbit' || animating) {
      viewButtons.forEach(button => button.setAttribute('aria-pressed', 'false'));
      scene.orbit(dx, dy);
      if (canAim()) sceneHint.textContent = directHint();
      return;
    }
    if (gesture.action === 'move') {
      const current = body();
      if (current !== 'canopy' && current !== 'rig') {
        finishedMessage = 'Move works on the canopy and the rig. Connect the risers to move them together.';
        updateControls();
        return;
      }
      if (!gesture.edited) {
        recordEdit();
        gesture.edited = true;
      }
      const offset = scene.screenOffset(dx, dy, event.shiftKey);
      const key = current === 'canopy' ? 'canopy' : 'rig';
      const next = state.offsets[key].map((value, i) => value + offset.getComponent(i));
      const other = state.offsets[key === 'canopy' ? 'rig' : 'canopy'];
      const height = key === 'canopy' ? next[1] - other[1] : other[1] - next[1];
      if (height < -2.5) next[1] = key === 'canopy' ? other[1] - 2.5 : other[1] + 2.5;
      state.offsets[key] = next;
      show();
      return;
    }
    if (!gesture.kind) {
      const totalX = event.clientX - gesture.startX;
      const totalY = event.clientY - gesture.startY;
      if (Math.hypot(totalX, totalY) < 6) return;
      const { right, toward } = scene.screenAxes();
      if (event.shiftKey) {
        gesture.kind = 'flip';
        gesture.axis = nearestAxis(toward);
        gesture.useX = true;
      } else if (Math.abs(totalX) > Math.abs(totalY)) {
        gesture.kind = 'twist';
        gesture.sign = Math.sign(-toward.z * right.x + toward.x * right.z) || 1;
      } else {
        gesture.kind = 'flip';
        gesture.axis = nearestAxis(right);
        gesture.useX = false;
      }
    }
    if (gesture.kind === 'twist') {
      gesture.angle += dx * dragTurnRate * gesture.sign;
      preview = model.twistPreview(state, object, gesture.angle);
      show();
    } else {
      gesture.angle += (gesture.useX ? dx : dy) * dragTurnRate;
      scene.setTilt({ objects: tiltObjects(), axis: gesture.axis.vector, angle: gesture.angle });
      const turns = Math.round(gesture.angle / (Math.PI * 2));
      finishedMessage = turns ? 'Release to ' + (gesture.axis.name === 'x' ? 'flip' : 'roll') + ' by ' + turns * 360 + '°.' : 'Keep dragging for a full turn.';
      updateControls();
    }
  });

  canvas.addEventListener('pointerleave', () => {
    hideAim();
    tip.hidden = true;
    scene.setHover(null);
  });

  canvas.addEventListener('pointerup', event => {
    if (!gesture || event.pointerId !== gesture.id) return;
    if (mode === 'direct' && gesture.action === 'orbit' && gesture.distance < 3 && !animating) {
      clickScene(event);
    }
    if (gesture.selecting && gesture.distance < 3 && !animating) {
      const id = pickedLine(event);
      if (id && passMode === 'split') toggleSplitLine(id);
      else if (id) {
        const order = slotOrder();
        const filled = order.filter(slot => gaps[slot] === id);
        const open = order.find(slot => !gaps[slot]);
        const stemOf = line => model.strand(line)?.stem;
        const related = order.find(slot => gaps[slot] && (stemOf(id) === gaps[slot] || stemOf(gaps[slot]) === id));
        if (filled.length && (open === undefined || filled.some(slot => (slot ^ 1) === open))) {
          const slot = filled[filled.length - 1];
          setGap(slot, '');
          nextPick = slot;
        } else if (!filled.length && related !== undefined) setGap(related, id);
        else setGap(open ?? nextPick, id);
      }
    }
    finishGesture();
  });

  canvas.addEventListener('lostpointercapture', event => {
    if (gesture?.id === event.pointerId) finishGesture();
  });

  function finishGesture() {
    const done = gesture;
    gesture = null;
    if (done.action === 'move' && done.edited) {
      findGuideStep();
      updateControls();
      save();
    }
    if (done.kind === 'twist') commitTwist(Math.round(done.angle / Math.PI), done.angle);
    if (done.kind === 'flip') {
      scene.setTilt(null);
      finishedMessage = '';
      commitFlip(done.axis.name, Math.round(done.axis.sign * done.angle / (Math.PI * 2)));
      updateControls();
    }
  }

  syncGaps();
  chooseMode('direct');
  refresh();
})();
