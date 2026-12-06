(() => {
  const model = UntanglerModel;
  const byId = (id) => document.getElementById(id);
  const viewport = byId('viewport');
  const objectButtons = [...document.querySelectorAll('[data-object]')];
  const modeButtons = [...document.querySelectorAll('[data-mode-button]')];
  const viewButtons = [...document.querySelectorAll('[data-view]')];
  const axes = [...document.querySelectorAll('[data-axis]')];
  const selects = [byId('line-a'), byId('line-b')];
  const connected = byId('connected');
  const fold = byId('fold');
  const straighten = byId('straighten');
  const location = byId('location');
  const reverse = byId('reverse');
  const passButton = byId('pass');
  const tumblePassButton = byId('pass-tumble');
  const resetButton = byId('reset');
  const undoButton = byId('undo');
  const tip = byId('line-tip');
  const radians = THREE.MathUtils.degToRad;
  const degrees = THREE.MathUtils.radToDeg;
  const hint = {
    direct: 'Drag an object to rotate · Drag empty space to orbit · Right-drag to pan',
    move: 'Drag an object to move · Shift to move in depth',
    lines: 'Click a line or canopy attachment · Drag to orbit',
  };
  const passLabels = {
    canopy: 'Pass canopy through',
    left: 'Pass left riser through',
    right: 'Pass right riser through',
    risers: 'Pass both risers through',
  };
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
  } catch (error) {
    console.error(error);
    const feedback = byId('viewport-error');
    feedback.textContent = 'WebGL could not start. Open this page in a browser that supports WebGL 2.';
    feedback.hidden = false;
    for (const control of document.querySelectorAll('button:not(#theme), select, input')) control.disabled = true;
    return;
  }

  const storageKey = 'untangler.horizon150.v2';
  function validSavedPass(pass) {
    const range = model.passRange(pass.pair);
    return range && pass.location >= range.min && pass.location <= range.max && Math.abs(pass.turns) === 1 &&
      (pass.kind === undefined || (pass.kind === 'riser-tumble' && ['left', 'right'].includes(pass.object)));
  }

  let state = model.initialState();
  let restored = false;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved && Object.values(saved.angles).every(a => ['x', 'y', 'z'].every(k => Number.isFinite(a[k]))) &&
        ['canopy', 'left', 'right', 'risers'].every(k => saved.angles[k]) &&
        ['left', 'right', 'canopy'].every(k => saved.poses[k].position.length === 3 &&
          saved.poses[k].rotation.length === 4 && [...saved.poses[k].position, ...saved.poses[k].rotation].every(Number.isFinite)) &&
        (!saved.rotationOffsets || Object.values(saved.rotationOffsets).every(rotation =>
          Array.isArray(rotation) && rotation.length === 4 && rotation.every(Number.isFinite))) &&
        Number.isFinite(saved.fold) && saved.passes.every(validSavedPass)) {
      state = saved;
      state.connected = typeof saved.connected === 'boolean' ? saved.connected : true;
      model.updateOrientations(state);
      restored = true;
    }
  } catch {}
  function save() {
    try {
      if (dirty) localStorage.setItem(storageKey, JSON.stringify(state));
      else localStorage.removeItem(storageKey);
    } catch {}
  }
  window.addEventListener('pagehide', save);
  let object = 'canopy';
  let mode = 'direct';
  let pair = ['', ''];
  let locationRange = model.upperPass;
  let nextPick = 0;
  let animating = false;
  let dirty = restored;
  let gesture = null;
  let finishedMessage = '';
  const history = [];

  function appendLegend(label, color) {
    const legendItem = document.createElement('span');
    const swatch = document.createElement('i');
    swatch.style.backgroundColor = 'var(' + color + ')';
    legendItem.append(swatch, label);
    byId('legend').append(legendItem);
  }

  function appendOptions(label, color, lines) {
    for (const select of selects) {
      const optgroup = document.createElement('optgroup');
      optgroup.label = label;
      optgroup.dataset.color = 'var(' + color + ')';
      for (const { id } of lines) optgroup.append(new Option(id, id));
      select.append(optgroup);
    }
  }
  const lowerGroups = { AB: 'Lower A/B lines', CD: 'Lower C/D lines', steering: 'Lower steering lines' };
  for (const [key, label] of Object.entries(lowerGroups)) {
    appendOptions(label, model.stemColor, [...model.stems.values()].filter(stem => stem.group === key));
  }
  appendLegend('Lower lines', model.stemColor);
  for (const [key, group] of Object.entries(model.groups)) {
    appendLegend(group.label, group.color);
    appendOptions('Upper ' + group.label, group.color, model.lines.filter(line => line.group === key));
  }
  for (const select of selects) select.prepend(new Option('Select a line', ''));

  const turnButtons = [...document.querySelectorAll('[data-turn]')];
  function updatePoseControls() {
    const angles = model.rotationAngles(state, object);
    for (const input of axes) {
      const value = Math.round(degrees(angles[input.dataset.axis]));
      input.min = Math.min(-720, value - 90);
      input.max = Math.max(720, value + 90);
      input.value = value;
      input.nextElementSibling.value = value + '°';
    }
    fold.value = Math.round(state.fold * 100);
    byId('fold-value').value = fold.value + '%';
    byId('fold-control').hidden = object !== 'canopy';
  }

  function updateHistory() {
    undoButton.disabled = animating || history.length === 0;
    resetButton.disabled = animating || !dirty;
  }

  function validPair() {
    return Boolean(model.passRange(pair));
  }

  function canTumbleSingleRiser() {
    return !state.connected && (object === 'left' || object === 'right');
  }

  function updateControls() {
    for (const control of [...axes, ...selects, fold, straighten, location, reverse]) control.disabled = animating;
    straighten.setAttribute('aria-pressed', state.straighten === true);
    for (const button of modeButtons) button.disabled = animating && button.dataset.modeButton !== 'direct';
    connected.disabled = animating;
    connected.checked = state.connected;
    for (const button of objectButtons) {
      const key = button.dataset.object;
      button.disabled = animating || model.motionObject(state, key) !== key;
      button.setAttribute('aria-pressed', key === object);
      if (key === 'risers') button.textContent = state.connected ? 'Rig' : 'Both risers';
    }
    scene.setSelectedObject(object);
    passButton.disabled = animating || !validPair();
    tumblePassButton.hidden = !canTumbleSingleRiser();
    tumblePassButton.disabled = tumblePassButton.hidden || passButton.disabled;
    const harness = state.connected && object === 'risers';
    byId('pass-label').textContent = animating ? 'In progress…' : harness ? 'Pass rig through' : passLabels[object];
    for (const button of turnButtons) button.disabled = animating;
    const { upper, lower, left, right, flips, rowFlips } = model.winding(state);
    const counts = [['Overall', upper - lower], ['Left', left], ['Right', right],
      ['Left flip', flips.left], ['Right flip', flips.right], ['Left row flip', rowFlips.left], ['Right row flip', rowFlips.right]]
      .filter(([, turns]) => Math.abs(turns) >= 0.005)
      .map(([name, turns]) => name + ': ' + Number(turns.toFixed(2)));
    const riserTumbles = state.passes.filter(pass => pass.kind === 'riser-tumble').length;
    const pairTwists = state.passes.length - riserTumbles;
    if (pairTwists) counts.push('Pair twists: ' + pairTwists);
    if (riserTumbles) counts.push('Flip-throughs: ' + riserTumbles);
    byId('pass-count').textContent = counts.join(' · ') || 'No line twists';
    if (!animating) {
      let message = 'Select two different lines.';
      if (validPair()) message = 'Selected ' + pair.join(' and ') + '.';
      else if (pair.every(Boolean)) message = 'Select two lower lines or two upper lines.';
      byId('pass-message').textContent = finishedMessage || message;
    }
    updateHistory();
  }

  function recordEdit() {
    history.push({ state: structuredClone(state), dirty });
    if (history.length > 50) history.shift();
    dirty = true;
    finishedMessage = '';
    updateHistory();
  }

  function showState() {
    object = model.motionObject(state, object);
    scene.updateAssembly(state);
    updatePoseControls();
    updateControls();
  }

  function chooseObject(next) {
    object = model.motionObject(state, next);
    finishedMessage = '';
    updatePoseControls();
    updateControls();
  }

  function chooseMode(next) {
    mode = next;
    viewport.dataset.mode = mode;
    modeButtons.forEach((button) => button.setAttribute('aria-pressed', button.dataset.modeButton === mode));
    byId('scene-hint').textContent = hint[mode];
    tip.hidden = true;
    scene.setHover(null);
    scene.showAttachments(mode === 'lines');
  }

  function chooseView(view) {
    scene.setView(view);
    for (const button of viewButtons) button.setAttribute('aria-pressed', button.dataset.view === view);
  }

  function setPair(index, id) {
    const other = 1 - index;
    if (id && pair[other] === id) pair[other] = '';
    pair[index] = id;
    nextPick = pair[other] ? (id ? 0 : index) : other;
    finishedMessage = '';
    const lower = pair.some(id => model.stems.has(id));
    const range = lower ? model.lowerPass : model.upperPass;
    if (locationRange !== range) {
      locationRange = range;
      location.min = Math.round(range.min * 100);
      location.max = Math.round(range.max * 100);
      location.value = Math.round(range.initial * 100);
      location.setAttribute('aria-label', lower ? 'Pass height below the cascade' : 'Pass height above the cascade');
    }
    selects.forEach((select, slot) => {
      select.value = pair[slot];
      const swatch = select.previousElementSibling.querySelector('i');
      swatch.style.backgroundColor = model.stems.has(pair[slot])
        ? 'var(' + model.lowerSelectionColors[slot] + ')'
        : select.selectedOptions[0]?.parentElement.dataset.color || '';
      for (const option of select.options) option.disabled = Boolean(option.value && option.value === pair[1 - slot]);
    });
    scene.setPair(pair);
    updateControls();
  }

  objectButtons.forEach((button) => button.addEventListener('click', () => chooseObject(button.dataset.object)));
  connected.addEventListener('change', () => {
    recordEdit();
    state.connected = connected.checked;
    showState();
    save();
  });
  straighten.addEventListener('click', () => {
    recordEdit();
    state.straighten = !state.straighten;
    showState();
    save();
  });
  modeButtons.forEach((button) => button.addEventListener('click', () => chooseMode(button.dataset.modeButton)));
  viewButtons.forEach((button) => button.addEventListener('click', () => chooseView(button.dataset.view)));
  selects.forEach((select, index) => select.addEventListener('change', () => setPair(index, select.value)));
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

  for (const input of [...axes, fold]) {
    let recorded = false;
    input.addEventListener('change', () => { recorded = false; save(); });
    input.addEventListener('input', () => {
      if (animating) return;
      if (!recorded) {
        recordEdit();
        recorded = true;
      }
      if (input === fold) {
        state.fold = Number(fold.value) / 100;
        byId('fold-value').value = fold.value + '%';
      } else {
        const axis = input.dataset.axis;
        model.setRotationAxis(state, object, axis, radians(Number(input.value)));
        input.nextElementSibling.value = input.value + '°';
      }
      scene.updateAssembly(state);
      updateControls();
    });
  }

  function undo() {
    if (animating || !history.length) return;
    gesture = null;
    ({ state, dirty } = history.pop());
    finishedMessage = 'Last change undone.';
    showState();
    save();
  }

  undoButton.addEventListener('click', undo);
  window.addEventListener('keydown', (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.code !== 'KeyZ') return;
    if (!animating && history.length) {
      event.preventDefault();
      undo();
    }
  });

  resetButton.addEventListener('click', () => {
    gesture = null;
    recordEdit();
    state = model.initialState();
    dirty = false;
    setPair(0, '');
    setPair(1, '');
    nextPick = 0;
    chooseView('iso');
    chooseMode('direct');
    showState();
    save();
  });

  const canvas = scene.canvas;
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    scene.changeZoom(Math.exp(-event.deltaY * 0.0013));
  }, { passive: false });

  canvas.addEventListener('pointerdown', (event) => {
    if (gesture || (event.button !== 0 && event.button !== 2)) return;
    const primary = event.button === 0;
    const selecting = primary && mode === 'lines' && !animating;
    const body = primary && !selecting && !animating ? scene.pickBody(event) : null;
    if (body) chooseObject(body);
    const pan = !primary || (!body && event.shiftKey);
    let action = 'orbit';
    if (pan) action = 'pan';
    else if (body) action = mode === 'move' ? 'move' : 'rotate';
    gesture = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      startX: event.clientX, startY: event.clientY, distance: 0,
      action, object, selecting: selecting && !pan, edited: false,
      viewRotation: action === 'rotate' ? scene.viewRotation() : null,
    };
    canvas.setPointerCapture(event.pointerId);
  });

  canvas.addEventListener('pointermove', (event) => {
    if (mode === 'lines' && !gesture) {
      const id = scene.pickLine(event);
      tip.hidden = !id;
      tip.textContent = model.stems.has(id) ? id + ' · lower line' : id || '';
      tip.style.left = Math.min(event.offsetX, viewport.clientWidth - tip.offsetWidth - 13) + 'px';
      tip.style.top = Math.min(event.offsetY, viewport.clientHeight - 33) + 'px';
      scene.setHover(id);
      return;
    }
    if (!gesture || event.pointerId !== gesture.id) return;
    let dx = event.clientX - gesture.x;
    let dy = event.clientY - gesture.y;
    const firstMove = gesture.distance < 3;
    gesture.x = event.clientX;
    gesture.y = event.clientY;
    gesture.distance += Math.abs(dx) + Math.abs(dy);
    if (gesture.distance < 3) return;
    if (firstMove) {
      dx = event.clientX - gesture.startX;
      dy = event.clientY - gesture.startY;
    }

    if (gesture.action === 'pan') {
      scene.pan(dx, dy);
      return;
    }
    if (gesture.action === 'orbit' || animating) {
      viewButtons.forEach((button) => button.setAttribute('aria-pressed', 'false'));
      scene.orbit(dx, dy);
      return;
    }

    if (!gesture.edited) {
      recordEdit();
      gesture.edited = true;
    }
    if (gesture.action === 'move') {
      model.translate(state, gesture.object, scene.screenOffset(dx, dy, event.shiftKey));
    } else {
      const drag = event.shiftKey ? [0, 0, dx] : [dy, dx, 0];
      model.rotateFromView(state, gesture.object, gesture.viewRotation, model.vector(drag).multiplyScalar(0.011));
    }
    showState();
  });

  canvas.addEventListener('pointerleave', () => {
    tip.hidden = true;
    scene.setHover(null);
  });

  canvas.addEventListener('pointerup', (event) => {
    if (!gesture || event.pointerId !== gesture.id) return;
    if (gesture.selecting && gesture.distance < 3 && !animating) {
      const id = scene.pickLine(event);
      if (id) {
        const index = pair.indexOf(id);
        if (index >= 0) {
          setPair(index, '');
          nextPick = index;
        } else {
          setPair(nextPick, id);
        }
      }
    }
    finishGesture();
  });

  canvas.addEventListener('lostpointercapture', (event) => {
    if (gesture?.id === event.pointerId) finishGesture();
  });

  function finishGesture() {
    if (gesture.edited) save();
    gesture = null;
  }

  function animate(sample, commit) {
    if (animating) return;
    gesture = null;
    recordEdit();
    animating = true;
    chooseMode('direct');
    updateControls();
    const start = performance.now();
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1500;
    function frame(now) {
      const t = duration ? model.clamp((now - start) / duration, 0, 1) : 1;
      if (t < 1) {
        scene.updateAssembly(sample(t * t * (3 - 2 * t)), true);
        requestAnimationFrame(frame);
      } else {
        commit();
        animating = false;
        showState();
        save();
      }
    }
    requestAnimationFrame(frame);
  }

  turnButtons.forEach(button => button.addEventListener('click', () => {
    const angle = Number(button.dataset.turn) * Math.PI * 2;
    const axis = button.dataset.turnAxis;
    const both = object === 'risers';
    const canopy = object === 'canopy';
    const start = model.centerOf(state, object);
    const other = model.centerOf(state, canopy ? 'risers' : 'canopy');
    animate(t => {
      const next = structuredClone(state);
      next.spine = ['risers', 'canopy'].map(key => model.centerOf(state, key).toArray());
      model.rotate(next, object, axis, angle * t);
      if (axis === 'x' && (both || canopy)) {
        const sweep = Math.sin(Math.PI * t) ** 2;
        const delta = other.clone().sub(start).multiplyScalar(sweep * (both ? 0.55 : 1));
        delta.z += Math.sin(angle * t) * 1.4;
        if (canopy) next.fold += (1 - next.fold) * sweep;
        model.translate(next, object, delta);
      }
      return next;
    }, () => model.rotate(state, object, axis, angle));
  }));

  function passThroughPair(tumble) {
    if (animating || !validPair() || (tumble && !canTumbleSingleRiser())) return;
    const pass = { object, pair: [...pair], location: Number(location.value) / 100,
      turns: reverse.checked ? -1 : 1 };
    if (tumble) pass.kind = 'riser-tumble';
    const finalState = structuredClone(state);
    model.addPass(finalState, pass);
    const reversing = finalState.passes.length < state.passes.length;
    const paths = model.routes(state);
    const [a, b] = pair.map(id => {
      const points = model.pathFor(paths, id);
      return points[Math.round(pass.location * (points.length - 1))];
    });
    const center = a.clone().lerp(b, 0.5);
    const harness = state.connected && object === 'risers' ? model.harnessFrame(state) : null;
    const guided = harness || object === 'canopy' || tumble || model.passRange(pair) === model.lowerPass;
    const start = harness ? harness.center : model.centerOf(state, object);
    const across = b.clone().sub(a);
    if (across.lengthSq() < 1e-8) across.set(1, 0, 0);
    across.normalize();
    const normal = across.clone().cross(Math.abs(across.y) < 0.95
      ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1)).normalize();
    const radius = harness ? Math.hypot(Math.max(0.6, harness.span / 2 + 0.1), 0.7) : 0.85;
    animate(t => {
      const next = structuredClone(state);
      next.spine = ['risers', 'canopy'].map(key => model.centerOf(state, key).toArray());
      const travel = Math.sin(Math.PI * t) ** 2;
      const offset = center.clone().sub(start).multiplyScalar(travel);
      offset.addScaledVector(normal, -Math.sin(2 * Math.PI * t) * pass.turns * Math.max(1, radius));
      if (t > 0.5) offset.addScaledVector(across, 2 * radius * Math.sin(2 * Math.PI * t) ** 2);
      model.translate(next, object, offset);
      if (object === 'canopy') next.fold += (1 - next.fold) * travel;
      if (tumble) {
        model.rotate(next, object, 'x', pass.turns * Math.PI * 2 * t);
        next.angles[object].x = state.angles[object].x;
      }
      const progress = guided ? model.clamp((t - 0.68) / 0.32, 0, 1) : t;
      if (guided && t > 0.32 && t < 0.68) {
        const opening = Math.sin(Math.PI * (t - 0.32) / 0.36) ** 2;
        next.previewGap = { pair: pass.pair, location: pass.location, across: across.toArray(),
          center: center.toArray(), clearance: 2.2 * radius, opening };
      }
      if (reversing) next.passes.at(-1).progress = 1 - progress;
      else next.passes.push({ ...pass, progress });
      return next;
    }, () => {
      state = finalState;
      finishedMessage = (tumble ? 'Riser flipped through ' : 'Passed through ') + pass.pair.join(' and ') + '.';
    });
  }

  passButton.addEventListener('click', () => passThroughPair(false));
  tumblePassButton.addEventListener('click', () => passThroughPair(true));

  selects[0].value = '';
  selects[1].value = '';
  showState();
})();
