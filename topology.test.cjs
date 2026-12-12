const assert = require('node:assert/strict');
const test = require('node:test');
const { createModel, seededRandom, horizon150, davinciComma110, beamer3, blackoutPlus18 } = require('./topology.js');

const model = createModel(horizon150());
function oracleFor(model) {
  const baseTurns = Object.fromEntries([true, false].map(connected => {
    const evaluation = model.evaluate(model.initialState(connected));
    return [connected, { lower: model.measure(evaluation, 'lower'), upper: model.measure(evaluation, 'upper') }];
  }));
  return (state, label) => {
    const algebra = model.windings(state);
    const fractional = state.ops.some(op => op.kind === 'twist' && (op.body === 'left' || op.body === 'right') && op.halfTurns % 2);
    for (const zone of ['lower', 'upper']) {
      const measured = model.measure(model.evaluate(state), zone);
      const base = baseTurns[state.connected][zone].turns;
      assert.ok(measured.closest > 1e-3, `${label}: ${zone} lines come within ${measured.closest}`);
      for (const [key, total] of measured.turns) {
        const value = total - base.get(key);
        const expected = algebra[zone].get(key) ?? 0;
        const error = Math.abs(value - expected);
        if (fractional) assert.ok(error < 0.5, `${label}: ${zone} ${key} geometry ${value} vs algebra ${expected}`);
        else assert.ok(error < 1e-6, `${label}: ${zone} ${key} geometry ${value} vs algebra ${expected}`);
      }
    }
  };
}

const assertOracle = oracleFor(model);

function pairsOf(ids) {
  const pairs = [];
  for (let a = 0; a < ids.length; a++) {
    for (let b = a + 1; b < ids.length; b++) pairs.push(ids[a] < ids[b] ? ids[a] + '|' + ids[b] : ids[b] + '|' + ids[a]);
  }
  return pairs;
}

function randomSequence(model, random) {
  const pick = list => list[Math.floor(random() * list.length)];
  const detachable = !model.config.singleRiser && !model.config.fixedRisers;
  const state = model.initialState(random() < 0.5);
  const steps = 1 + Math.floor(random() * 6);
  for (let step = 0; step < steps; step++) {
    if (detachable && random() < 0.2) state.connected = !state.connected;
    const object = pick(state.connected ? ['canopy', 'risers'] : ['canopy', 'risers', 'left', 'right']);
    const choice = random();
    if (choice < 0.3) model.addTwist(state, object, pick([-2, -1, 1, 2, 4]));
    else if (choice < 0.55) model.addFlip(state, object, pick(['x', 'z']), pick([-1, 1, 2]));
    else {
      const zone = pick(['lower', 'upper']);
      const body = model.motionBody(state, object);
      const pool = (zone === 'lower' ? model.stems : model.leaves)
        .filter(line => body === 'canopy' || body === 'rig' || line.riser === body).map(line => line.id);
      const range = model.lineRange(zone);
      const t = range.min + random() * (range.max - range.min);
      const roll = random();
      const request = roll < 0.3
        ? { object, mode: 'split', lines: [...new Set([pick(pool), pick(pool), pick(pool)].slice(0, 1 + Math.floor(random() * 3)))], reverse: random() < 0.5, t }
        : roll < 0.55 && (body === 'canopy' || body === 'rig')
          ? { object, entry: [pick(pool), pick(pool)], via: [pick(pool), pick(pool)], exit: [pick(pool), pick(pool)], t }
          : { object, entry: [pick(pool), pick(pool)], exit: [pick(pool), pick(pool)], t };
      model.addPass(state, request);
    }
  }
  return state;
}

function zoneSigns(state, zone, groups) {
  const algebra = model.windings(state)[zone];
  return groups.map(ids => pairsOf(ids).map(key => algebra.get(key) ?? 0));
}

test('the untangled layout keeps every line apart and has no windings', () => {
  for (const connected of [true, false]) {
    const state = model.initialState(connected);
    assert.equal(model.windings(state).lower.size + model.windings(state).upper.size, 0);
    assertOracle(state, 'canonical');
  }
});

test('geometry winds every pair exactly as the operations say, for random sequences', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let run = 0; run < 120; run++) {
    const state = randomSequence(model, random);
    assertOracle(state, 'run ' + run + ' ' + state.ops.map(model.describe).join(', '));
  }
});

test('stretching the canopy front to back spreads the rows without changing how they wind', () => {
  const origin = model.canopyFrame.origin;
  for (const chordScale of [1.3, 1.6]) {
    const wide = createModel({ ...horizon150(), chordScale });
    const check = oracleFor(wide);
    const gap = { object: 'risers', entry: ['L-UBR3', 'L-UBR4'], exit: ['R-C1', 'R-D1'], t: 0.725 };
    const recorded = model.initialState();
    assert.ok(model.addPass(recorded, gap).op);
    assert.deepEqual(wide.windings(recorded), model.windings(recorded));
    assert.deepEqual(wide.nextStep(recorded), model.nextStep(recorded));
    assert.deepEqual(wide.evaluate(recorded).poses, model.evaluate(recorded).poses);
    const generated = item => {
      const state = item.initialState();
      item.randomTangle(state, 6, seededRandom(39), 3);
      return state;
    };
    assert.deepEqual(generated(wide), generated(model));
    assert.deepEqual(wide.canopyFrame.scale, [1.6, 1.6, 1.6 * 1.36 * chordScale]);
    for (const leaf of wide.leaves) {
      const narrow = model.leaves.find(line => line.id === leaf.id);
      assert.equal(leaf.top[0], narrow.top[0], leaf.id);
      assert.equal(leaf.top[1], narrow.top[1], leaf.id);
      assert.ok(Math.abs(leaf.top[2] - origin[2] - chordScale * (narrow.top[2] - origin[2])) < 1e-9, leaf.id);
    }
    let seed = 11;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let run = 0; run < 40; run++) {
      const state = randomSequence(wide, random);
      assert.deepEqual(wide.windings(state), model.windings(state));
      check(state, `chord ${chordScale} run ${run} ` + state.ops.map(wide.describe).join(', '));
    }
  }
});

test('row spacing does not stretch canopies without adjustable rows', () => {
  for (const build of [davinciComma110, beamer3, blackoutPlus18]) {
    const item = createModel({ ...build(), chordScale: 1.6 });
    assert.deepEqual(item.canopyFrame, createModel(build()).canopyFrame);
  }
});

test('the canopy and its lines are scaled about the riser links, the rig keeps its size', () => {
  const small = createModel({ ...horizon150(), canopyScale: 1 });
  const link = horizon150().riserPose.left[1] + horizon150().linkHeight;
  for (const leaf of model.leaves) {
    const top = small.leaves.find(line => line.id === leaf.id).top;
    assert.ok(Math.abs(leaf.top[0] - 1.6 * top[0]) < 1e-9, leaf.id);
    assert.ok(Math.abs(leaf.top[1] - link - 1.6 * (top[1] - link)) < 1e-9, leaf.id);
    assert.ok(Math.abs(leaf.top[2] - 1.6 * top[2]) < 1e-9, leaf.id);
  }
  assert.deepEqual(model.stems.map(stem => stem.anchor), small.stems.map(stem => stem.anchor));
  const poses = [model, small].map(item => item.evaluate(item.initialState(true)).poses);
  assert.deepEqual(poses[0].left.position, poses[1].left.position);
});

test('the brake lines run behind the rear lines and bend to the toggle near the riser', () => {
  const plain = horizon150();
  plain.stems = plain.stems.map(({ forkBack, bend, ...stem }) => stem);
  const straight = createModel(plain);
  const gap = (item, t) => {
    const { cfg } = item.sectionAt(item.initialState(true), 'lower', t);
    const brake = item.stems.findIndex(stem => stem.id === 'L-LBR');
    return Math.min(...cfg.flatMap((p, i) => i === brake ? [] : [Math.hypot(p[0] - cfg[brake][0], p[1] - cfg[brake][1])]));
  };
  for (const t of [model.forkT / 4, model.forkT / 2, model.forkT * 0.9]) {
    assert.ok(gap(model, t) > gap(straight, t) + 0.1, `${t}: ${gap(model, t)} vs ${gap(straight, t)}`);
  }
  const fork = id => model.stems.find(stem => stem.id === id).fork;
  const brake = fork('L-LBR');
  assert.ok(brake[1] < straight.stems.find(stem => stem.id === 'L-LBR').fork[1] - 0.5);
  for (const id of ['L-CD1', 'L-CD2', 'L-CD3', 'L-CD4']) assert.ok(brake[1] < fork(id)[1] - 1, id);
  assert.deepEqual(model.stems.find(stem => stem.id === 'L-LBR').anchor, straight.stems.find(stem => stem.id === 'L-LBR').anchor);
  for (const zone of ['lower', 'upper']) {
    const state = model.initialState(true);
    if (zone === 'upper') model.addPass(state, { object: 'canopy', entry: ['L-A1', 'R-A4'], exit: ['R-D1', 'L-C3'], t: 0.6 });
    model.addFlip(state, 'canopy', 'z', 1);
    const op = model.evaluate(state).ops.find(item => item.kind === 'flip');
    assert.equal(op.zone, zone);
    const lines = zone === 'lower' ? model.stems : model.leaves;
    const sides = op.clusters.map(cluster => new Set(cluster.members.map(i => lines[i].link ?? (/^[LR]-[AB]/.test(lines[i].id) ? 'front' : 'rear'))));
    assert.deepEqual(sides.map(side => [...side].sort()), [['front'], ['rear']], zone);
  }
});

test('twists of line groups stay apart across a twist of the whole body and join once it is undone', () => {
  for (const [direction, after] of [[-1, ['Rig flip forward 720° (= canopy back)']], [1, []]]) {
    const state = model.initialState(true);
    model.addTwist(state, 'canopy', 2);
    model.addFlip(state, 'risers', 'x', 1);
    model.addFlip(state, 'canopy', 'x', direction);
    assert.equal(state.ops.length, 3, state.ops.map(model.describe).join(' | '));
    assertOracle(state, 'apart ' + direction);
    model.addTwist(state, 'canopy', -2);
    assert.deepEqual(state.ops.map(model.describe), after);
  }
});

function rawJournal(item, random) {
  const pick = list => list[Math.floor(random() * list.length)];
  const detached = !item.config.singleRiser && !item.config.fixedRisers && random() < 0.4;
  const state = item.initialState(!detached);
  for (let seq = 1; seq <= 6; seq++) {
    const body = pick(detached ? ['canopy', 'rig', 'left', 'right'] : ['canopy', 'rig']);
    const kind = random();
    if (kind < 0.8) {
      const place = body === 'canopy' ? { zone: 'upper', t: 0.6, end: 'top' } : { zone: 'lower', t: 0.1, end: 'bottom' };
      const op = kind < 0.45
        ? { kind: 'twist', body, halfTurns: pick([-3, -2, -1, 1, 2, 3]), ...place, seq }
        : { kind: 'flip', body, axis: pick(['x', 'x', 'z']), turns: pick([-1, 1]), ...place, seq };
      if (body === 'canopy') state.ops.push(op);
      else state.ops.unshift(op);
      continue;
    }
    const zone = pick(item.lineZones);
    const pool = (zone === 'lower' ? item.stems : item.leaves)
      .filter(line => body === 'canopy' || body === 'rig' || line.riser === body).map(line => line.id);
    const [entry, exit] = [[pick(pool), pick(pool)], [pick(pool), pick(pool)]];
    if (entry[0] === entry[1] || exit[0] === exit[1] || entry.every(id => exit.includes(id))) continue;
    const range = item.lineRange(zone);
    const t = range.min + random() * (range.max - range.min);
    state.ops.splice(Math.floor(random() * (state.ops.length + 1)), 0, { kind: 'pass', body, entry, exit, turns: 1, zone, t, seq });
  }
  return state;
}

test('simplifying moves half twists past other operations without changing how lines wind', async t => {
  for (const [halfTurns, left] of [[1, 'back'], [2, 'forward'], [27, 'back']]) {
    for (const [object, turn] of [['risers', -halfTurns], ['canopy', halfTurns]]) {
      await t.test(`a rig flip between a ${halfTurns * 180}° rig twist and its undo by the ${object}`, () => {
        const state = model.initialState(true);
        model.addTwist(state, 'risers', halfTurns);
        model.addFlip(state, 'risers', 'x', 1);
        const flipped = model.windings(state).lower;
        const within = pairsOf(['L-AB1', 'L-AB4', 'L-CD1', 'L-CD4']);
        const total = flipped.get('L-AB1|R-AB1');
        const expected = within.map(key => (flipped.get(key) ?? 0) - total);
        model.addTwist(state, object, turn);
        assert.deepEqual(state.ops.map(op => [op.kind, op.body, op.axis]), [['flip', 'rig', 'x']]);
        assert.match(model.describe(state.ops[0]), new RegExp(`^Rig flip ${left} 360°`));
        const lower = model.windings(state).lower;
        assert.deepEqual(within.map(key => lower.get(key)), expected);
        assert.equal(lower.get('L-AB1|R-AB1'), undefined);
        assert.deepEqual(state.log.map(entry => entry.active), [false, true, true]);
        assertOracle(state, `${halfTurns * 180} ${object}`);
      });
    }
  }
  for (const halfTurns of [26, 27]) {
    await t.test(`a pass between the blocks above a ${halfTurns * 180}° twist joins the flips below it once it is undone`, () => {
      const state = model.initialState(true);
      model.addTwist(state, 'risers', halfTurns);
      model.addFlip(state, 'risers', 'x', 2);
      assert.deepEqual(model.addPass(state, { object: 'risers', entry: ['L-A1', 'R-A1'], exit: ['L-D1', 'R-D1'], t: 0.6 }).error, undefined);
      assert.equal(state.ops.length, 3);
      model.addTwist(state, 'risers', -halfTurns);
      assert.deepEqual(state.ops.map(op => [op.kind, op.turns]), [['flip', halfTurns % 2 ? -3 : 1]]);
    });
  }
  for (const config of [horizon150(), davinciComma110(), beamer3(), blackoutPlus18()]) {
    await t.test(`random lists for ${config.id}`, () => {
      const item = createModel(config);
      for (const seed of [3, 19, 77]) {
        let value = seed;
        const random = () => (value = (value * 16807) % 2147483647) / 2147483647;
        for (let run = 0; run < 80; run++) {
          const state = rawJournal(item, random);
          const label = `seed ${seed} run ${run} ` + state.ops.map(item.describe).join(', ');
          const before = netWindings(state, item);
          item.simplify(state);
          const after = netWindings(state, item);
          for (const key of new Set([...before.keys(), ...after.keys()])) {
            assert.ok(Math.abs((before.get(key) ?? 0) - (after.get(key) ?? 0)) < 1e-9, `${label} => ${state.ops.map(item.describe).join(', ')}: ${key}`);
          }
        }
      }
    });
  }
});

test('a round reserve on a single riser winds its lines exactly as the operations say', () => {
  const comma = createModel(davinciComma110());
  const check = oracleFor(comma);
  check(comma.initialState(), 'comma canonical');
  assert.equal(comma.stems.length, 17);
  assert.equal(comma.leaves.length, 17);
  assert.deepEqual(comma.lineZones, ['lower']);
  for (const seed of [5, 17, 42]) {
    let value = seed;
    const random = () => (value = (value * 16807) % 2147483647) / 2147483647;
    for (let run = 0; run < 40; run++) {
      const state = randomSequence(comma, random);
      assert.equal(state.connected, true);
      check(state, `comma seed ${seed} run ${run} ` + state.ops.map(comma.describe).join(', '));
    }
  }
});

test('a round reserve keeps relative motion: rig and canopy flips through the centre cancel', () => {
  const comma = createModel(davinciComma110());
  for (const axis of ['x', 'z']) {
    const state = comma.initialState();
    comma.addFlip(state, 'risers', axis, 1);
    comma.addFlip(state, 'canopy', axis, 1);
    assert.deepEqual(state.ops, [], axis);
    comma.addTwist(state, 'canopy', 2);
    comma.addTwist(state, 'risers', 2);
    assert.deepEqual(state.ops, [], axis + ' twist');
  }
});

test('a body passed in at the back, across the middle and out at the back twists the lines inside its path', () => {
  const beamer = createModel(beamer3());
  const state = beamer.initialState();
  const request = { object: 'risers', entry: ['L-W9', 'L-M1'], via: ['L-M5', 'R-M5'], exit: ['R-M1', 'R-W9'], t: 0.2 };
  assert.equal(beamer.validatePass(state, request), null);
  beamer.addPass(state, request);
  const op = beamer.evaluate(state).ops.find(item => item.kind === 'pass');
  const inside = op.clusters.find(cluster => cluster.members.length < 10).members.map(i => beamer.stems[i].id).sort();
  assert.deepEqual(inside, ['L-M1', 'L-M2', 'L-M3', 'R-M1', 'R-M2', 'R-M3']);
  oracleFor(beamer)(state, 'bent pass');
  assert.equal(beamer.passPreview(beamer.initialState(), request).arrow.length, 5);
  const back = beamer.initialState();
  beamer.addPass(back, request);
  beamer.addPass(back, { ...request, entry: request.exit, exit: request.entry });
  assert.deepEqual(back.ops, []);
});

test('entering and leaving beside the same line passes the body around that line', () => {
  const state = model.initialState();
  const request = { object: 'risers', entry: ['L-A4', 'L-B4'], exit: ['L-A4', 'L-A3'], t: 0.7 };
  assert.equal(model.validatePass(state, request), null);
  model.addPass(state, request);
  assert.equal(state.ops[0].mode, 'split');
  assert.deepEqual(state.ops[0].lines, ['L-A4']);
  assertOracle(state, 'around one line');
  assert.match(model.validatePass(model.initialState(), { object: 'risers', entry: ['L-B2', 'L-A2'], exit: ['L-B2', 'L-C2'], t: 0.7 }), /cannot be split/);
});

function netWindings(state, item = model) {
  const turns = item.windings(state);
  const key = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
  const net = new Map();
  for (let a = 0; a < item.paths.length; a++) {
    for (let b = a + 1; b < item.paths.length; b++) {
      const [x, y] = [item.paths[a], item.paths[b]];
      if (x.stem === y.stem || x.leaf === y.leaf) continue;
      const lower = turns.lower.get(key(item.stems[x.stem].id, item.stems[y.stem].id)) ?? 0;
      const upper = turns.upper.get(key(item.leaves[x.leaf].id, item.leaves[y.leaf].id)) ?? 0;
      if (Math.abs(lower + upper) > 1e-9) net.set(key(x.id, y.id), lower + upper);
    }
  }
  return net;
}

test('a Rogallo whose middle lines join branches from both risers winds as the operations say', () => {
  const beamer = createModel(beamer3());
  const check = oracleFor(beamer);
  check(beamer.initialState(), 'beamer canonical');
  assert.equal(beamer.leaves.filter(leaf => leaf.stemIds.length === 2).length, 9);
  assert.equal(beamer.paths.length, 38);
  for (const seed of [5, 17, 42]) {
    let value = seed;
    const random = () => (value = (value * 16807) % 2147483647) / 2147483647;
    for (let run = 0; run < 40; run++) {
      const state = randomSequence(beamer, random);
      assert.equal(state.connected, true);
      check(state, `beamer seed ${seed} run ${run} ` + state.ops.map(beamer.describe).join(', '));
    }
  }
});

test('a paraglider follows the line plan and winds its lines exactly as the operations say', () => {
  const wing = createModel(blackoutPlus18());
  const check = oracleFor(wing);
  check(wing.initialState(), 'paraglider canonical');
  assert.equal(wing.stems.length, 28);
  assert.equal(wing.leaves.length, 58);
  const count = (side, pattern) => wing.leaves.filter(leaf => leaf.id.startsWith(side) && pattern.test(leaf.id));
  for (const side of ['L-', 'R-']) {
    for (const row of 'ABCD') {
      for (let i = 1; i <= 3; i++) assert.deepEqual(wing.stems.find(stem => stem.id === side + row + i).leaves, [side + row + 'm' + (2 * i - 1), side + row + 'm' + (2 * i)]);
    }
    assert.equal(count(side, /m\d$/).reduce((sum, leaf) => sum + leaf.fan.length, 0), 48, side + ' top lines of rows A-D');
    assert.equal(count(side, /STt$/)[0].fan.length, 7, side + ' stabilo top lines');
    assert.equal(count(side, /BrL\d$/).reduce((sum, leaf) => sum + leaf.fan.length, 0), 24, side + ' 8 middle and 16 top brake lines');
  }
  const twisted = wing.initialState();
  wing.addTwist(twisted, 'canopy', 1);
  const fans = wing.evaluate(twisted).fans;
  for (const leaf of wing.leaves) {
    const top = wing.evaluate(twisted).upper.get(leaf.id).at(-1);
    assert.ok(fans.get(leaf.id).some(([from]) => Math.hypot(...from.map((value, k) => value - top[k])) < 1e-9), leaf.id + ' forks where its upper line ends');
  }
  const roll = upper => {
    const flip = { kind: 'flip', body: 'canopy', axis: 'z', turns: 1, zone: 'upper', t: 0.5, end: 'top' };
    const above = { kind: 'pass', body: 'canopy', mode: 'split', lines: ['L-Am1'], zone: 'upper', t: 0.9, turns: 1 };
    const op = wing.evaluate({ ...wing.initialState(), ops: upper ? [above, flip] : [flip] }).ops.at(-1);
    assert.equal(op.zone, upper ? 'upper' : 'lower');
    const front = op.clusters.find(cluster => cluster.sign === 1).members;
    return front.flatMap(i => (upper ? [wing.leaves[i].id] : wing.stems[i].leaves)).sort();
  };
  assert.deepEqual(roll(true), roll(false), 'a canopy roll splits the same lines above and below the forks');
  assert.deepEqual(roll(false), wing.leaves.filter(leaf => /^[LR]-[AB]m/.test(leaf.id)).map(leaf => leaf.id).sort(), 'the front side holds the A and B rows');
  for (const seed of [5, 17, 42]) {
    let value = seed;
    const random = () => (value = (value * 16807) % 2147483647) / 2147483647;
    for (let run = 0; run < 30; run++) {
      const state = randomSequence(wing, random);
      check(state, `paraglider seed ${seed} run ${run} ` + state.ops.map(wing.describe).join(', '));
    }
  }
});

test('simplifying a Rogallo list never changes how separate paths wind around each other', () => {
  for (const item of [createModel(beamer3()), createModel(davinciComma110())]) {
    let value = 13;
    const random = () => (value = (value * 16807) % 2147483647) / 2147483647;
    const pick = list => list[Math.floor(random() * list.length)];
    for (let run = 0; run < 40; run++) {
      const state = item.initialState();
      const expected = new Map();
      for (let step = 0; step < 6; step++) {
        const alone = item.initialState();
        const object = pick(['canopy', 'risers']);
        const kind = random();
        const zone = pick(item.lineZones);
        const pool = (zone === 'lower' ? item.stems : item.leaves).map(line => line.id);
        const range = item.lineRange(zone);
        const request = { object, entry: [pick(pool), pick(pool)], exit: [pick(pool), pick(pool)], t: range.min + random() * (range.max - range.min) };
        const twist = pick([-2, 2, 4]);
        const axis = pick(['x', 'z']);
        const turns = pick([-1, 1]);
        if (kind < 0.6) {
          for (const target of [state, alone]) {
            if (kind < 0.3) item.addTwist(target, object, twist);
            else item.addFlip(target, object, axis, turns);
          }
        } else if (!item.addPass(state, request).error) {
          assert.equal(item.applyStep(alone, state.log.at(-1).action).error, undefined);
        }
        for (const [key, net] of netWindings(alone, item)) expected.set(key, (expected.get(key) ?? 0) + net);
        const actual = netWindings(state, item);
        for (const key of new Set([...expected.keys(), ...actual.keys()])) {
          assert.ok(Math.abs((expected.get(key) ?? 0) - (actual.get(key) ?? 0)) < 1e-9,
            `${item.config.id} run ${run} step ${step} ${key}: ${state.ops.map(item.describe).join(', ')}`);
        }
      }
    }
  }
});

test('the two branches of a middle line wound around each other are not a tangle', () => {
  const beamer = createModel(beamer3());
  const state = beamer.initialState();
  beamer.addPass(state, { object: 'risers', mode: 'split', lines: ['L-M5', 'R-M5'], reverse: false, t: 0.2 });
  const pair = beamer.paths.filter(path => path.id.startsWith('M5/')).map(path => path.id).sort().join(',');
  assert.ok(state.ops.every(op => op.kind !== 'block' || op.set.join(',') !== pair));
  assert.ok(!netWindings(state, beamer).has(pair.replace(',', '|')));
});

test('simplifying the list never changes how lines from different cascades wind around each other', () => {
  let seed = 31;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = list => list[Math.floor(random() * list.length)];
  for (let run = 0; run < 80; run++) {
    const connected = random() < 0.5;
    const state = model.initialState(connected);
    const expected = new Map();
    for (let step = 0; step < 8; step++) {
      const object = pick(connected ? ['canopy', 'risers'] : ['canopy', 'risers', 'left', 'right']);
      const alone = model.initialState(connected);
      const kind = random();
      const twist = pick([-2, 2, 4]);
      const axis = pick(['x', 'z']);
      const turns = pick([-1, 1]);
      const zone = pick(['lower', 'upper']);
      const body = model.motionBody(state, object);
      const pool = (zone === 'lower' ? model.stems : model.leaves)
        .filter(line => body === 'canopy' || body === 'rig' || line.riser === body).map(line => line.id);
      const range = model.lineRange(zone);
      const request = { object, entry: [pick(pool), pick(pool)], exit: [pick(pool), pick(pool)], t: range.min + random() * (range.max - range.min) };
      if (kind < 0.6) {
        for (const target of [state, alone]) {
          if (kind < 0.3) model.addTwist(target, object, twist);
          else model.addFlip(target, object, axis, turns);
        }
      } else if (!model.addPass(state, request).error) {
        assert.equal(model.applyStep(alone, state.log.at(-1).action).error, undefined);
      }
      for (const [key, value] of netWindings(alone)) expected.set(key, (expected.get(key) ?? 0) + value);
      const actual = netWindings(state);
      const keys = new Set([...expected.keys(), ...actual.keys()]);
      for (const key of keys) {
        assert.ok(Math.abs((expected.get(key) ?? 0) - (actual.get(key) ?? 0)) < 1e-9,
          `run ${run} step ${step} ${key}: ${state.ops.map(model.describe).join(', ')}`);
      }
    }
  }
});

/**
 * Signed turns of one path around another, counted from their crossings seen from the side.
 * Positive turns go from x to z on the way up, as in model.measure.
 */
function linkingTurns(a, b) {
  const [cos, sin] = [Math.cos(0.37), Math.sin(0.37)];
  const view = path => path.map(([x, y, z]) => [x * cos + z * sin, y, z * cos - x * sin]);
  const [p, q] = [view(a), view(b)];
  let crossings = 0;
  for (let i = 0; i + 1 < p.length; i++) {
    for (let j = 0; j + 1 < q.length; j++) {
      const u = p[i + 1].map((value, k) => value - p[i][k]);
      const v = q[j + 1].map((value, k) => value - q[j][k]);
      const w = q[j].map((value, k) => value - p[i][k]);
      const turn = u[0] * v[1] - u[1] * v[0];
      if (Math.abs(turn) < 1e-15) continue;
      const s = (w[0] * v[1] - w[1] * v[0]) / turn;
      const t = (w[0] * u[1] - w[1] * u[0]) / turn;
      if (s < 0 || s >= 1 || t < 0 || t >= 1) continue;
      crossings -= Math.sign(turn) * Math.sign(p[i][2] + u[2] * s - q[j][2] - v[2] * t);
    }
  }
  return crossings / 2;
}

/**
 * The path of a line dragged behind the rig, from the rig up: the rig rises on the near side,
 * goes through the gap along the heading and comes down on the far side, next to its bundle.
 * The rig tumbles on the way, so the place of the line in the bundle turns with it.
 */
function draggedLine(anchor, centre, heading, gapSide) {
  const offset = anchor.map((value, k) => value - centre[k]);
  const along = offset[0] * heading[0] + offset[1] * heading[1];
  const across = offset[0] * gapSide[0] + offset[1] * gapSide[1];
  const point = (angle, lift) => {
    const forward = Math.cos(angle) - 1 + along * Math.cos(angle);
    const aside = across + 0.25 * angle / Math.PI;
    return [
      centre[0] + heading[0] * forward + gapSide[0] * aside,
      lift - Math.sin(angle) - along * Math.sin(angle),
      centre[1] + heading[1] * forward + gapSide[1] * aside,
    ];
  };
  const loop = Array.from({ length: 401 }, (_, i) => point(2 * Math.PI * i / 400, 0));
  return [point(0, 9), ...loop, point(2 * Math.PI, -9)].reverse();
}

test('a body drags its lines through a gap, and that sets which way both bundles wind', async t => {
  const helix = phase => Array.from({ length: 201 }, (_, i) => {
    const angle = phase + 2 * Math.PI * i / 200;
    return [Math.cos(angle), i / 20, Math.sin(angle)];
  });
  assert.equal(linkingTurns(helix(0.1), helix(Math.PI + 0.1)), 1, 'the reference counts a turn from x to z as positive');

  const base = model.measure(model.evaluate(model.initialState(true)), 'lower').turns;
  const [left, right] = [['L-AB3', 'L-AB4'], ['R-AB3', 'R-AB4']];
  const [front, rear] = [['L-AB3', 'L-AB4'], ['L-CD3', 'L-CD4']];
  const corner = { entry: ['L-AB2', 'L-AB3'], exit: ['L-AB4', 'L-CD4'] };
  const rows = { entry: ['L-AB1', 'R-AB1'], exit: ['L-CD1', 'R-CD1'] };
  const pass = (object, { entry, exit }) => state => model.addPass(state, { object, entry, exit, t: 0.2 });
  const reverse = ({ entry, exit }) => ({ entry: exit, exit: entry });
  const flip = (object, axis, turns) => state => model.addFlip(state, object, axis, turns);
  const [forward, back, toLeft, toRight] = [[0, 1], [0, -1], [-1, 0], [1, 0]];
  const cases = [
    ['rig passed from front to rear', pass('risers', rows), back, [[left, toRight], [right, toLeft]]],
    ['rig passed from rear to front', pass('risers', reverse(rows)), forward, [[left, toRight], [right, toLeft]]],
    ['canopy passed from front to rear', pass('canopy', rows), back, [[left, toRight], [right, toLeft]]],
    ['rig passed around the front left corner', pass('risers', corner), back, [[left, toRight], [right, toLeft]]],
    ['rig passed back around the front left corner', pass('risers', reverse(corner)), forward, [[left, toRight], [right, toLeft]]],
    ['rig flipped forward', flip('risers', 'x', 1), forward, [[left, toRight], [right, toLeft]]],
    ['rig flipped back', flip('risers', 'x', -1), back, [[left, toRight], [right, toLeft]]],
    ['canopy flipped forward', flip('canopy', 'x', 1), back, [[left, toRight], [right, toLeft]]],
    ['rig rolled left', flip('risers', 'z', 1), toLeft, [[front, back], [rear, forward]]],
    ['rig rolled right', flip('risers', 'z', -1), toRight, [[front, back], [rear, forward]]],
  ];
  for (const [name, move, heading, bundles] of cases) {
    await t.test(name, () => {
      const state = model.initialState(true);
      const result = move(state);
      assert.ok(result.op, result.error);
      const { turns } = model.measure(model.evaluate(state), 'lower');
      for (const [pair, gapSide] of bundles) {
        const anchors = pair.map(id => model.stems.find(stem => stem.id === id).anchor);
        const centre = [0, 1].map(k => (anchors[0][k] + anchors[1][k]) / 2);
        const paths = anchors.map(anchor => draggedLine(anchor, centre, heading, gapSide));
        const expected = linkingTurns(...paths);
        assert.equal(Math.abs(expected), 1);
        assert.equal(Math.round(turns.get(pair.join('|')) - base.get(pair.join('|'))), expected, pair.join(' and '));
      }
    });
  }
});

test('a riser passed between its rows twists the front row and the rear row in opposite directions', () => {
  const state = model.initialState(false);
  const result = model.addPass(state, { object: 'left', entry: ['L-AB4', 'L-CD4'], exit: ['L-AB1', 'L-CD1'], t: 0.25 });
  assert.ok(result.op, result.error);
  const front = ['L-AB1', 'L-AB2', 'L-AB3', 'L-AB4'];
  const rear = ['L-CD1', 'L-CD2', 'L-CD3', 'L-CD4', 'L-LBR'];
  const [frontTurns, rearTurns] = zoneSigns(state, 'lower', [front, rear]);
  assert.equal(new Set(frontTurns).size, 1);
  assert.equal(new Set(rearTurns).size, 1);
  assert.equal(Math.abs(frontTurns[0]), 1);
  assert.equal(frontTurns[0], -rearTurns[0]);
  const lower = model.windings(state).lower;
  for (const a of front) for (const b of rear) assert.equal(lower.get(a < b ? a + '|' + b : b + '|' + a), undefined);
  assert.ok([...lower.keys()].every(key => !key.includes('R-')));
  assertOracle(state, 'rows');
});

test('entering through the front row and leaving between the rows splits the lines along that path', () => {
  const state = model.initialState(false);
  const result = model.addPass(state, { object: 'left', entry: ['L-AB1', 'L-AB2'], exit: ['L-AB4', 'L-CD4'], t: 0.25 });
  assert.ok(result.op, result.error);
  const enclosed = ['L-AB2', 'L-AB3', 'L-AB4'];
  const rest = ['L-AB1', 'L-CD1', 'L-CD2', 'L-CD3', 'L-CD4', 'L-LBR'];
  const [inside, outside] = zoneSigns(state, 'lower', [enclosed, rest]);
  assert.equal(new Set(inside).size, 1);
  assert.equal(new Set(outside).size, 1);
  assert.equal(inside[0], -outside[0]);
  assertOracle(state, 'front to side');
});

test('aiming between lines picks both gaps and preserves the visible split', () => {
  const state = model.initialState();
  const height = model.sectionAt(state, 'lower', 0.25).world[0][1];
  const front = [0, 0, -1];
  const point = [0, height, 20];
  const { request } = model.rigPassAt(state, point, front);
  assert.deepEqual(request.entry, ['L-AB1', 'R-AB1']);
  assert.deepEqual(request.exit, ['L-CD1', 'R-CD1']);
  assert.ok(model.addPass(state, request).op);
  const flip = model.initialState();
  model.addFlip(flip, 'risers', 'x', -1);
  assert.deepEqual(model.windings(state), model.windings(flip));
  assertOracle(state, 'aim through the centre');
  const back = model.rigPassAt(state, [0, height, -20], [0, 0, 1]);
  assert.deepEqual(back.request.entry, [...request.exit].reverse());
  model.addPass(state, back.request);
  assert.equal(state.ops.length, 0);
  assert.equal(model.rigPassAt(state, [20, height, 20], front), null);
  assert.equal(model.rigPassAt(state, point, [0, -1, 0]), null);
  assert.equal(model.rigPassAt(model.initialState(false), point, front), null);
  const upper = model.sectionAt(state, 'upper', 0.72).world;
  const tip = model.rigPassAt(state, [5.2, upper[0][1], 20], front);
  assert.deepEqual(tip.request.entry, ['R-A3', 'R-A4']);
  assert.deepEqual(tip.request.exit, ['R-B4', 'R-A4']);
  assert.deepEqual(tip.request.lines, ['R-A4']);
  const diagonal = model.rigPassAt(state, [12, height, 16], [-0.6, 0, -0.8]);
  const lower = model.sectionAt(state, 'lower', 0.25).world;
  const onRight = lower.flatMap(([x, , z], i) => x * 0.8 > z * 0.6 ? [model.stems[i].id] : []);
  assert.deepEqual(diagonal.request.lines, onRight);
  assert.ok(model.addPass(state, diagonal.request).op);
  assertOracle(state, 'oblique pass');

  for (const make of [horizon150, davinciComma110, beamer3, blackoutPlus18]) {
    const item = createModel({ ...make(), chordScale: 1.8 });
    const moved = item.initialState();
    moved.offsets.rig = [-2, 1, 1];
    moved.offsets.canopy = [1, 2, 3];
    const { world } = item.sectionAt(moved, 'upper', 0.72);
    const origin = [0.41, world[0][1] + 2, 22.44];
    const plan = item.rigPassAt(moved, origin, [0, -0.1, -1]);
    assert.ok(plan, item.config.id);
    const selected = item.leaves.filter((leaf, i) => world[i][0] > origin[0]);
    assert.deepEqual(plan.request.lines, selected.map(leaf => item.config.cascades === false ? leaf.stem : leaf.id));
    const result = item.addPass(moved, plan.request);
    assert.ok(result.op, result.error);
    assert.equal(result.op.zone, item.config.cascades === false ? 'lower' : 'upper');
    assert.ok(item.validState(moved));
    assert.deepEqual(item.actionGuide(moved, moved.log[0].action).first, plan.request.entry);
  }
});

test('a pass reversed through the same gaps cancels the first one', () => {
  const state = model.initialState(true);
  model.addPass(state, { object: 'canopy', entry: ['L-A1', 'L-A2'], exit: ['L-D2', 'L-D3'], t: 0.7 });
  assert.equal(state.ops.length, 1);
  const result = model.addPass(state, { object: 'canopy', entry: ['L-D3', 'L-D2'], exit: ['L-A2', 'L-A1'], t: 0.7 });
  assert.equal(result.op, null);
  assert.equal(state.ops.length, 0);
});

test('only the motion between canopy and rig matters, not which of them moved', () => {
  const flips = model.initialState(true);
  model.addFlip(flips, 'risers', 'x', 1);
  model.addFlip(flips, 'canopy', 'x', 1);
  assert.equal(flips.ops.length, 0, 'a jumper rolling forward is undone by the canopy flipping forward through the centre');

  const doubled = model.initialState(true);
  model.addFlip(doubled, 'risers', 'x', 1);
  model.addFlip(doubled, 'canopy', 'x', -1);
  assert.equal(doubled.ops.length, 1, 'the same twist made from both ends is one entry');
  assert.equal(Math.abs(doubled.ops[0].turns), 2);

  const twists = model.initialState(true);
  model.addTwist(twists, 'canopy', 1);
  model.addTwist(twists, 'risers', 1);
  assert.equal(twists.ops.length, 0, 'turning both ends the same way is a turn of the whole system');

  const rolls = model.initialState(false);
  model.addFlip(rolls, 'risers', 'z', -2);
  model.addFlip(rolls, 'canopy', 'z', -2);
  assert.equal(rolls.ops.length, 0);
});

test('a move is undone by its opposite move, not by an older equivalent one', () => {
  const state = model.initialState(true);
  model.addFlip(state, 'risers', 'x', 1);
  model.addTwist(state, 'risers', 2);
  model.addTwist(state, 'canopy', -2);
  model.addTwist(state, 'canopy', 2);
  assert.deepEqual(state.ops.map(op => [op.kind, op.body]), [['twist', 'rig'], ['flip', 'rig']]);

  const flips = model.initialState(true);
  model.addFlip(flips, 'risers', 'x', 1);
  model.addPass(flips, { object: 'canopy', entry: ['L-A1', 'L-A2'], exit: ['L-D3', 'L-D4'], t: 0.7 });
  model.addPass(flips, { object: 'canopy', entry: ['L-A1', 'L-A2'], exit: ['L-D3', 'L-D4'], t: 0.8 });
  assert.equal(flips.ops.length, 2);
  assert.equal(flips.ops.find(op => op.kind === 'pass').turns, 2, 'the same pass twice is one entry ×2');
  assert.match(model.describe(flips.ops.find(op => op.kind === 'pass')), /×2/);
  model.addPass(flips, { object: 'risers', entry: ['L-D3', 'L-D4'], exit: ['L-A1', 'L-A2'], t: 0.75 });
  assert.equal(flips.ops.find(op => op.kind === 'pass').turns, 1);
  assertOracle(flips, 'merged passes');
});

test('a rig flip is undone by turning each detached riser on its own', () => {
  const state = model.initialState(true);
  model.addFlip(state, 'risers', 'x', 1);
  state.connected = false;
  model.addTwist(state, 'right', 2);
  assert.deepEqual(state.ops.map(op => op.kind), ['block']);
  assert.match(model.describe(state.ops[0]), /^Left block twist 360° \(undo: left riser counterclockwise\)$/);
  assert.equal([...model.windings(state).lower.keys()].filter(key => key.startsWith('R-')).length, 0);
  assertOracle(state, 'one riser unwound');
  assert.ok(model.validState(JSON.parse(JSON.stringify(state))), 'a block twist survives saving and loading');
  assert.ok(model.evaluate(state).marks[0].position[0] < 0, 'the mark sits next to the left block');
  model.addTwist(state, 'left', -2);
  assert.equal(state.ops.length, 0);

  const wrongWay = model.initialState(true);
  model.addFlip(wrongWay, 'risers', 'x', 1);
  wrongWay.connected = false;
  model.addTwist(wrongWay, 'right', -2);
  assert.equal(wrongWay.ops.length, 2, 'turning the riser the wrong way adds a second twist');
  assertOracle(wrongWay, 'riser turned the wrong way');
});

test('the history keeps every move and crosses out the ones later moves undid', () => {
  const state = model.initialState(true);
  model.addFlip(state, 'risers', 'x', 1);
  state.connected = false;
  model.addTwist(state, 'right', -2);
  const active = () => state.log.map(entry => entry.n + (entry.active ? '' : 'x'));
  assert.deepEqual(active(), ['1', '2'], 'a move in the same direction does not cross anything out');
  assert.deepEqual(model.evaluate(state).marks.map(mark => mark.label).sort(), ['360°', '720°']);
  model.addTwist(state, 'right', 2);
  assert.deepEqual(active(), ['1', '2x', '3']);
  assert.match(state.log[1].text, /^Right riser twist counterclockwise 360°$/, 'an entry keeps the move as it was made');
  model.addTwist(state, 'right', 2);
  assert.deepEqual(active(), ['1', '2x', '3', '4'], 'a half undone flip stays');
  model.addTwist(state, 'left', -2);
  assert.deepEqual(active(), ['1x', '2x', '3', '4', '5']);
  assert.equal(state.ops.length, 0);
  assert.ok(model.validState(JSON.parse(JSON.stringify(state))));
});

test('history follows actual cancellations across independent and obstructed moves', () => {
  const state = model.initialState();
  model.addFlip(state, 'risers', 'x', 1);
  model.addFlip(state, 'risers', 'z', 1);
  model.addFlip(state, 'risers', 'x', -1);
  assert.equal(state.ops.length, 3);
  assert.deepEqual(state.log.map(e => e.active), [true, true, true]);
  model.addFlip(state, 'risers', 'x', 1);
  model.addFlip(state, 'risers', 'z', -1);
  assert.deepEqual(state.log.map(e => e.active), [true, false, false, true, true]);
  model.addFlip(state, 'risers', 'x', -1);
  assert.equal(state.ops.length, 0);
  assert.deepEqual(state.log.map(e => e.active), [false, false, false, true, true, true]);
});

test('merged random moves keep individual history contributions through partial undo', () => {
  const state = model.initialState();
  model.randomTangle(state, 3, () => 0.1, 1);
  assert.equal(state.ops.length, 1);
  model.addTwist(state, 'canopy', 2);
  assert.deepEqual(state.log.map(e => e.active), [true, true, false, true]);
  model.applyStep(state, model.nextStep(state).action);
  assert.equal(state.ops.length, 0);
  assert.deepEqual(state.log.map(e => e.active), [false, false, false, true, true]);
});

test('a split knot retains the sources of both blocks across reloads', () => {
  for (const [build, seed] of [[horizon150, 21], [davinciComma110, 6], [blackoutPlus18, 28]]) {
    const item = createModel(build());
    const state = item.initialState();
    item.randomTangle(state, 8, seededRandom(seed), 3);
    const legacy = structuredClone(state);
    delete legacy.historyVersion;
    for (const op of legacy.ops) delete op.sources;
    for (const entry of legacy.log) entry.remaining = {};
    item.restore(legacy);
    assert.deepEqual(legacy, state);
    while (state.ops.length) {
      const step = item.nextStep(state);
      assert.ok(step);
      item.applyStep(state, step.action);
    }
    assert.ok(state.log.filter(entry => entry.group).every(entry => !entry.active), build.name);
  }
});

test('a body passed between chosen lines and the rest leaves the chosen lines outside the twist', () => {
  const state = model.initialState(true);
  const result = model.addPass(state, { object: 'risers', mode: 'split', lines: ['L-LBR'], t: 0.25 });
  assert.ok(result.op, result.error);
  const lower = model.windings(state).lower;
  assert.ok(![...lower.keys()].some(key => key.includes('L-LBR')), 'the brake line is not wound around the others');
  assert.equal(lower.size, 17 * 16 / 2, 'every other lower line pair is twisted');
  assertOracle(state, 'brake line vs rest');
  assert.ok(model.validState(JSON.parse(JSON.stringify(state))));
  model.addPass(state, { object: 'canopy', mode: 'split', lines: ['L-LBR'], t: 0.3, reverse: true });
  assert.equal(state.ops.length, 0, 'the same pass in reverse undoes it, whichever end moves');

  const detached = model.initialState(false);
  assert.ok(model.addPass(detached, { object: 'left', mode: 'split', lines: ['L-AB2', 'L-AB3', 'L-AB4'], t: 0.25 }).op);
  assertOracle(detached, 'front lines vs rest');
  assert.match(model.validatePass(detached, { object: 'left', mode: 'split', lines: ['R-AB1'], t: 0.25 }), /own lines/);
  assert.match(model.validatePass(model.initialState(true), { object: 'canopy', mode: 'split', lines: ['L-A2', 'L-A3'], t: 0.7 }), /straight pass/);
  assert.equal(model.passPreview(model.initialState(true), { object: 'risers', mode: 'split', lines: ['L-LBR'], t: 0.25 }).arrow.length, 2);
});

test('a pass through gaps acts on the knot that the same gaps can undo', async t => {
  const there = { object: 'risers', entry: ['L-A4', 'L-B4'], exit: ['R-A4', 'R-B4'], t: 0.725 };
  const back = { ...there, entry: there.exit, exit: there.entry };
  const tips = ['L-A4', 'R-A4'];
  const frontRow = model.leaves.filter(leaf => leaf.group === 'A').map(leaf => leaf.id).sort();
  const knot = reverse => {
    const state = model.initialState(true);
    assert.ok(model.addPass(state, { object: 'risers', mode: 'split', lines: tips, reverse, t: 0.725 }).op);
    return state;
  };
  for (const [name, reverse, undo, repeat] of [['one way', false, back, there], ['the other way', true, there, back]]) {
    await t.test(`front tips wound ${name}`, () => {
      const healed = knot(reverse);
      assert.deepEqual(model.passPreview(healed, undo).sides[0], tips);
      model.addPass(healed, undo);
      assert.deepEqual(healed.ops, []);
      assert.ok(healed.log.every(entry => !entry.active || entry.n === healed.log.at(-1).n));
      assert.match(healed.log.at(-1).text, /^Rig through .*A4.* → .*A4/);
      const doubled = knot(reverse);
      model.addPass(doubled, repeat);
      assert.equal(doubled.ops.length, 1);
      assert.equal(Math.abs(doubled.ops[0].turns), 2);
      assert.ok(model.validState(JSON.parse(JSON.stringify(doubled))));
    });
  }
  await t.test('without such a knot the whole front row stays on one side', () => {
    const state = model.initialState(true);
    assert.deepEqual([...model.passPreview(state, there).sides[0]].sort(), frontRow);
    model.addPass(state, there);
    assert.deepEqual([...model.passPreview(state, back).sides[0]].sort(), frontRow);
    model.addPass(state, back);
    assert.deepEqual(state.ops, []);
  });
});

test('the arrow of a pass leaves the same lines on each side as the pass itself', () => {
  const bare = model.initialState(true);
  const tangled = model.initialState(true);
  model.addPass(tangled, { object: 'risers', mode: 'split', lines: ['L-A4', 'R-A4'], t: 0.55 });
  model.addFlip(tangled, 'canopy', 'x', 1);
  model.addFlip(tangled, 'canopy', 'z', 1);
  const [bottom, top] = [0.46, 0.95].map(t => model.sectionAt(bare, 'upper', t).world[0][1]);
  const index = new Map(model.leaves.map((leaf, i) => [leaf.id, i]));
  const left = model.leaves.filter(leaf => leaf.riser === 'left').map(leaf => leaf.id);
  const mirror = id => 'R' + id.slice(1);
  let checked = 0;
  for (const state of [bare, tangled]) {
    for (const first of left) {
      for (const second of left) {
        if (first >= second) continue;
        const request = { object: 'risers', entry: [first, second], exit: [mirror(first), mirror(second)], t: 0.55 };
        if (model.validatePass(state, request)) continue;
        const { arrow: [from, to], sides } = model.passPreview(state, request);
        const section = model.sectionAt(state, 'upper', 0.46 + 0.49 * (from[1] - bottom) / (top - bottom)).world;
        const sideOf = id => {
          const point = section[index.get(id)];
          return Math.sign((to[0] - from[0]) * (point[2] - from[2]) - (to[2] - from[2]) * (point[0] - from[0]));
        };
        const [one, other] = sides.map(ids => new Set(ids.map(sideOf)));
        const label = request.entry.join('|') + ' with ' + state.ops.length + ' knots';
        assert.equal(one.size, 1, label);
        assert.equal(other.size, 1, label);
        assert.notEqual([...one][0], [...other][0], label);
        const length = Math.hypot(to[0] - from[0], to[2] - from[2]);
        const along = section.map(point => ((point[0] - from[0]) * (to[0] - from[0]) + (point[2] - from[2]) * (to[2] - from[2])) / length);
        assert.ok(Math.min(...along) > 3 && Math.max(...along) < length - 3, label + ': both ends stick out of the lines');
        checked++;
      }
    }
  }
  assert.ok(checked > 200);
});

test('a pass preview separates the lines in the displayed knot before insertion', () => {
  const state = model.initialState();
  const t = model.lineRange('lower').min;
  const object = 'risers';
  assert.ok(model.addPass(state, { object, entry: ['L-AB4', 'L-CD4'], exit: ['R-AB4', 'R-CD4'], t }).op);
  const request = { object, entry: ['L-AB1', 'R-AB1'], exit: ['L-CD1', 'R-CD1'], t };
  const { arrow: [a, b], sides } = model.passPreview(state, request);
  const paths = model.evaluate(state).lower;
  for (const [i, side] of sides.entries()) {
    for (const id of side) {
      const point = paths.get(id).find(p => Math.abs(p[1] - a[1]) < 1e-9);
      assert.ok(point, id);
      const sign = Math.sign((b[0] - a[0]) * (point[2] - a[2]) - (b[2] - a[2]) * (point[0] - a[0]));
      assert.equal(sign, i === 0 ? 1 : -1, id);
    }
  }
});

test('a random tangle makes the chosen number of valid moves and keeps them as a history group', () => {
  let seed = 19;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const [connected, steps] of [[true, 1], [true, 5], [false, 8], [true, 12]]) {
    const state = model.initialState(connected);
    model.addFlip(state, 'canopy', 'x', 1);
    const made = model.randomTangle(state, steps, random);
    assert.equal(made, steps);
    assert.ok(state.ops.length > 0);
    assert.equal(state.log.length, steps, 'every generated move stays in the history');
    assert.ok(state.log.every(entry => entry.group === 'random' && entry.active));
    assertOracle(state, 'random tangle of ' + steps);
    assert.ok(model.validState(JSON.parse(JSON.stringify(state))));
    model.addTwist(state, 'canopy', 2);
    assert.equal(state.log.at(-1).n, steps + 1, 'the next move continues the numbering');
    assert.equal(state.log.at(-1).group, undefined);
  }
});

test('random tangles keep to the moves of their difficulty level', () => {
  let seed = 23;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const row = id => id.slice(2).replace(/\d+$/, '');
  for (const level of [1, 2, 3]) {
    for (let run = 0; run < 6; run++) {
      const state = model.initialState(true);
      const steps = 3 + run;
      assert.equal(model.randomTangle(state, steps, random, level), steps, 'level ' + level + ' makes every requested move');
      const actions = state.log.map(entry => entry.action);
      for (const action of actions) {
        assert.ok(['canopy', 'rig'].includes(action.body));
        if (level === 1) {
          assert.ok((action.kind === 'twist' && Math.abs(action.halfTurns) === 2) || (action.kind === 'flip' && action.axis === 'x'),
            'AFF uses only symmetric flips and full twists');
        }
        if (level === 2 && action.kind === 'pass') {
          const rows = [...action.entry, ...action.exit].map(row);
          assert.ok(!action.mode, 'Living Legend passes go through two gaps');
          assert.deepEqual(new Set(rows.slice(0, 2)).size, 1);
          assert.deepEqual(new Set(rows.slice(2)).size, 1);
          assert.notEqual(rows[0], rows[2], 'entry and exit are in the front and rear rows');
          assert.deepEqual(action.entry.map(id => id.replace(/[A-Z]+(?=\d)/, '')), action.exit.map(id => id.replace(/[A-Z]+(?=\d)/, '')), 'the exit mirrors the entry');
        }
        if (level === 2) assert.ok(action.kind !== 'flip' || action.axis === 'x');
      }
      assertOracle(state, 'level ' + level + ' run ' + run);
    }
  }
});

test('each recorded step can be shown again with its lines, body and direction', () => {
  const state = model.initialState(true);
  model.addFlip(state, 'risers', 'x', 1);
  model.addTwist(state, 'canopy', -1);
  model.addPass(state, { object: 'risers', mode: 'split', lines: ['L-LBR'], t: 0.25 });
  model.addPass(state, { object: 'canopy', entry: ['L-A1', 'L-A2'], exit: ['L-D3', 'L-D4'], t: 0.7 });
  const [flip, twist, split, gaps] = state.log.map(entry => model.actionGuide(state, entry.action));
  assert.equal(flip.object, 'rig');
  assert.ok(flip.first.every(id => id.startsWith('L-')) && flip.second.every(id => id.startsWith('R-')), 'a flip shows its two sides');
  assert.equal(flip.arrow.length, 2);
  assert.equal(twist.object, 'canopy');
  assert.equal(twist.arc.clockwise, false);
  assert.equal(twist.first.length, model.leaves.length);
  assert.deepEqual(split.first, ['L-LBR']);
  assert.deepEqual([gaps.first, gaps.second], [['L-A1', 'L-A2'], ['L-D3', 'L-D4']]);
  const reversed = model.actionGuide(state, { ...state.log[2].action, turns: -1 });
  assert.deepEqual(reversed.arrow, [...split.arrow].reverse(), 'the arrow turns round with the direction');
});

test('every knot is marked with the total angle of its twist', () => {
  const state = model.initialState(true);
  model.addFlip(state, 'risers', 'x', 2);
  model.addTwist(state, 'canopy', 1);
  const marks = model.evaluate(state).marks;
  assert.deepEqual(marks.map(mark => mark.label), ['720°', '180°']);
  assert.ok(marks.every(mark => mark.position.every(Number.isFinite)));
});

test('an asymmetric pass is undone only by the same pass in reverse', () => {
  const asymmetric = { entry: ['L-A1', 'L-A2'], exit: ['L-D3', 'L-D4'], t: 0.7 };
  const reverse = { entry: asymmetric.exit, exit: asymmetric.entry, t: 0.75 };

  const healed = model.initialState(true);
  model.addPass(healed, { ...asymmetric, object: 'risers' });
  model.addPass(healed, { ...reverse, object: 'canopy' });
  assert.equal(healed.ops.length, 0);

  const centre = model.initialState(true);
  model.addPass(centre, { ...asymmetric, object: 'risers' });
  model.addFlip(centre, 'canopy', 'x', 1);
  assert.equal(centre.ops.length, 2, 'a flip through the centre does not undo an asymmetric pass');
  assertOracle(centre, 'asymmetric and centre');
});

test('a flip and its undo cancel across a pass that stays inside one riser, not across a pass between rows of both blocks', () => {
  const inside = model.initialState(false);
  model.addFlip(inside, 'risers', 'x', 1);
  model.addPass(inside, { object: 'left', entry: ['L-AB1', 'L-AB2'], exit: ['L-AB4', 'L-CD4'], t: 0.25 });
  model.addFlip(inside, 'canopy', 'x', 1);
  assert.deepEqual(inside.ops.map(op => op.kind), ['pass']);

  const across = model.initialState(true);
  model.addFlip(across, 'risers', 'x', 1);
  model.addPass(across, { object: 'risers', entry: ['L-AB1', 'L-CD1'], exit: ['R-AB1', 'R-CD1'], t: 0.25 });
  model.addFlip(across, 'canopy', 'x', 1);
  assert.equal(across.ops.length, 3);
  assertOracle(across, 'across both blocks');
});

test('a riser pulled through the triangle of a cascade and the canopy is a real tangle', () => {
  const state = model.initialState(false);
  const result = model.addPass(state, { object: 'left', entry: ['L-A1', 'L-B1'], exit: ['L-A2', 'L-B2'], t: 0.7 });
  assert.ok(result.op, result.error);
  const upper = model.windings(state).upper;
  assert.ok([...upper.keys()].some(key => {
    const [a, b] = key.split('|');
    return model.strand(a).stem !== model.strand(b).stem;
  }), 'lines from different cascades wind around each other');
  assertOracle(state, 'triangle');
});

test('full turns accumulate to 720° and unwind only by turning back', () => {
  const state = model.initialState(true);
  model.addTwist(state, 'canopy', 2);
  model.addTwist(state, 'canopy', 2);
  assert.equal(state.ops.length, 1);
  assert.equal(model.windings(state).lower.get('L-AB1|R-AB1'), 2);
  assertOracle(state, '720');
  model.addTwist(state, 'canopy', -2);
  assert.equal(model.windings(state).lower.get('L-AB1|R-AB1'), 1);
  model.addTwist(state, 'canopy', -2);
  assert.equal(state.ops.length, 0);
});

test('a canopy flip twists each riser group inside itself and not around the other group', () => {
  const state = model.initialState(true);
  model.addFlip(state, 'canopy', 'x', 1);
  const lower = model.windings(state).lower;
  assert.equal(lower.get('L-AB1|L-CD4'), -lower.get('R-AB1|R-CD4'));
  assert.equal(Math.abs(lower.get('L-AB1|L-CD4')), 1);
  assert.equal(lower.get('L-AB1|R-AB1'), undefined);
  assertOracle(state, 'flip');
  model.addFlip(state, 'canopy', 'x', -1);
  assert.equal(state.ops.length, 0);
});

test('a rig twist and a rig flip stay independent of each other', () => {
  const state = model.initialState(true);
  model.addTwist(state, 'risers', 2);
  model.addFlip(state, 'risers', 'x', 1);
  model.addTwist(state, 'risers', -2);
  const lower = model.windings(state).lower;
  assert.equal(lower.get('L-AB1|R-AB1'), undefined);
  assert.equal(Math.abs(lower.get('L-AB1|L-CD4')), 1);
  assertOracle(state, 'independent');
});

test('a half twist turns the canopy around and keeps the lines apart', () => {
  const state = model.initialState(true);
  model.addTwist(state, 'canopy', 1);
  const evaluation = model.evaluate(state);
  assert.ok(Math.abs(evaluation.poses.canopy.yaw - Math.PI) < 1e-12);
  const end = evaluation.upper.get('L-A1').at(-1);
  assert.ok(end[0] > 0, 'the left A1 attachment moves to the right side');
  assertOracle(state, 'half');
});

test('a detached riser turned half way keeps its lines away from the other riser', () => {
  const state = model.initialState(false);
  model.addTwist(state, 'left', 1);
  const poses = model.evaluate(state).poses;
  assert.ok(Math.abs(Math.abs(poses.left.yaw) - Math.PI) < 1e-9);
  assert.ok(Math.abs(poses.right.yaw) < 1e-12);
  assertOracle(state, 'riser half');
});

test('pass requests that cannot describe a path are refused with a reason', () => {
  const detached = model.initialState(false);
  assert.match(model.validatePass(detached, { object: 'left', entry: ['L-AB1', 'L-AB2'], exit: ['R-AB1', 'R-AB2'], t: 0.25 }), /own lines/);
  assert.match(model.validatePass(detached, { object: 'left', entry: ['L-AB1', 'L-AB2'], exit: ['L-A3', 'L-A4'], t: 0.25 }), /four lower lines/);
  assert.match(model.validatePass(detached, { object: 'left', entry: ['L-AB1', 'L-AB2'], exit: ['L-AB3', 'L-AB4'], t: 0.25 }), /one line/);
  assert.match(model.validatePass(detached, { object: 'left', entry: ['L-AB1', 'L-AB2'], exit: ['L-AB2', 'L-AB1'], t: 0.25 }), /must differ/);
});

test('saved states are accepted only with known lines and well formed operations', () => {
  const state = model.initialState(false);
  model.addTwist(state, 'left', 1);
  model.addPass(state, { object: 'canopy', entry: ['L-A1', 'L-A2'], exit: ['L-D2', 'L-D3'], t: 0.7 });
  assert.ok(model.validState(JSON.parse(JSON.stringify(state))));
  assert.ok(!model.validState({ ...state, ops: [{ kind: 'pass', body: 'canopy', zone: 'upper', t: 0.7, turns: 1, entry: ['X', 'Y'], exit: ['L-A1', 'L-A2'] }] }));
  assert.ok(!model.validState({ version: 2 }));
  const pass = { kind: 'pass', body: 'rig', t: 0.7, zone: 'upper', turns: 1, entry: ['L-A1', 'L-A2'], exit: ['L-D1', 'L-D2'] };
  for (const op of [
    null, { ...pass, entry: undefined }, { ...pass, entry: ['L-A1', 'L-B1', 'L-C1'], exit: ['R-C1'] },
    { ...pass, via: ['L-A1', 'X'] }, { ...pass, via: 1 }, { ...pass, mode: 'split', lines: ['L-C1', 'X'] },
    { ...pass, kind: 'block', set: ['L-A1', 'L-A1'] }, { ...pass, kind: 'flip', axis: 'z', mode: 'split' },
  ]) assert.equal(model.validState({ ...state, ops: [op] }), false);
  const broken = structuredClone(state);
  broken.log[0].action = { ...pass, exit: [] };
  assert.equal(model.validState(broken), false);
  const packed = model.packHistory({ past: [{ state: broken, dirty: true }], future: [] });
  assert.deepEqual(model.unpackHistory(packed), { past: [], future: [] });
});

test('the guide untangles any tangle step by step and never adds turns', () => {
  let seed = 41;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const turns = state => state.ops.reduce((sum, op) => sum + Math.abs(op.halfTurns ?? op.turns), 0);
  for (const build of [horizon150, davinciComma110, beamer3, blackoutPlus18]) {
    const item = createModel(build());
    const oracle = oracleFor(item);
    const name = item.config.id;
    assert.equal(item.nextStep(item.initialState(true)), null, name + ': straight lines need no step');
    for (const [level, steps] of [[1, 4], [2, 5], [2, 9], [3, 5], [3, 9]]) {
      for (let run = 0; run < 4; run++) {
        const state = item.initialState(true);
        item.randomTangle(state, steps, random, level);
        while (state.ops.length) {
          const label = [name, 'level', level, 'run', run, 'left', state.ops.length].join(' ');
          const before = turns(state);
          const copy = JSON.stringify(state);
          const step = item.nextStep(state);
          assert.ok(step, label + ': a step is found');
          assert.equal(JSON.stringify(state), copy, label + ': looking for a step changes nothing');
          const whole = item[step.zone === 'lower' ? 'stems' : 'leaves'].length;
          const shown = [...step.first, ...step.second];
          assert.equal(new Set(shown).size, shown.length, label + ': a line belongs to one bundle');
          if (step.kind !== 'block') assert.equal(shown.length, whole, label + ': the bundles hold every line');
          assert.ok(step.range[0] < step.range[1]);
          const halves = state.ops.some(op => op.kind === 'twist' && op.halfTurns % 2);
          const expected = netWindings(state, item);
          const alone = item.initialState(true);
          item.applyStep(alone, step.action);
          for (const [pair, value] of netWindings(alone, item)) expected.set(pair, (expected.get(pair) ?? 0) + value);
          assert.equal(item.applyStep(state, step.action).error, undefined, label);
          if (!halves) {
            const left = netWindings(state, item);
            for (const [pair, value] of expected) assert.ok(Math.abs(value - (left.get(pair) ?? 0)) < 1e-9, label + ': ' + pair + ' winds as the move says');
            for (const pair of left.keys()) assert.ok(expected.has(pair), label + ': ' + pair);
          }
          assert.ok(turns(state) < before, label + ': fewer turns are left');
          oracle(state, label);
        }
      }
    }
  }
  const single = model.initialState(false);
  model.addTwist(single, 'left', 2);
  assert.equal(model.nextStep(single).action.body, 'left', 'a twisted riser is turned back on its own');
});

test('a pass that bends through a middle gap keeps its path in the history', () => {
  const state = model.initialState(true);
  const request = { object: 'risers', entry: ['L-CD1', 'R-CD1'], via: ['L-AB2', 'L-CD2'], exit: ['L-CD3', 'L-CD4'], t: 0.25 };
  assert.equal(model.validatePass(state, request), null);
  model.addPass(state, request);
  assert.deepEqual(state.log.at(-1).action.via, request.via);
  const original = model.actionGuide(state, state.log.at(-1).action);
  assert.equal(original.arrow.length, 5, 'the arrow bends with the path');
  const step = model.nextStep(state);
  const undo = model.actionGuide(state, step.action);
  assert.deepEqual(undo.arrow, original.arrow.toReversed());
  assert.deepEqual(undo.first, [...request.exit, ...request.via]);
  assert.deepEqual(undo.second, request.entry);
  const manual = structuredClone(state);
  model.addPass(manual, { ...request, entry: request.exit, exit: request.entry });
  model.applyStep(state, step.action);
  assert.equal(state.ops.length, 0);
  assert.deepEqual(manual.ops, state.ops);
});

test('undo and redo steps survive saving and loading', () => {
  let seed = 20261211;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const makeSteps = () => {
    const state = model.initialState();
    const past = [];
    const act = change => {
      past.push({ state: structuredClone(state), dirty: past.length > 0 });
      change();
    };
    act(() => model.randomTangle(state, 12, random, 3));
    act(() => model.addTwist(state, 'canopy', 2));
    act(() => model.addTwist(state, 'canopy', -2));
    act(() => { state.offsets.canopy = [1, 0.5, 0]; });
    act(() => { state.connected = false; });
    act(() => model.addTwist(state, 'left', 2));
    const future = [{ state: structuredClone(state), dirty: true }, { state: model.initialState(), dirty: false }];
    return { past, future };
  };
  const plain = value => JSON.parse(JSON.stringify(value));
  const reload = packed => model.unpackHistory(plain(packed));

  for (let run = 0; run < 10; run++) {
    const steps = makeSteps();
    const loaded = reload(model.packHistory(steps));
    for (const side of ['past', 'future']) {
      assert.equal(loaded[side].length, steps[side].length);
      loaded[side].forEach((step, i) => {
        assert.equal(step.dirty, steps[side][i].dirty);
        assert.deepEqual(step.state.ops, plain(steps[side][i].state.ops));
        assert.deepEqual(model.windings(step.state), model.windings(steps[side][i].state));
        assert.deepEqual(step.state.log, plain(steps[side][i].state.log ?? []));
        assert.deepEqual(step.state.offsets, steps[side][i].state.offsets);
        assert.equal(step.state.connected, steps[side][i].state.connected);
      });
    }
  }

  const steps = makeSteps();
  const packed = model.packHistory(steps);
  assert.ok(JSON.stringify(packed).length < JSON.stringify(steps).length / 2, 'shared entries are stored once');

  const loaded = reload(packed);
  const untouched = structuredClone(loaded.past[2]);
  model.addTwist(loaded.past[3].state, 'canopy', 1);
  loaded.past[3].state.log[0].active = false;
  loaded.past[3].state.ops[0].t = -1;
  assert.deepEqual(loaded.past[2], untouched, 'loaded steps do not share entries');

  const empty = { past: [], future: [] };
  assert.deepEqual(model.unpackHistory(null), empty);
  assert.deepEqual(model.unpackHistory({ ...packed, version: 2 }), empty);
  assert.deepEqual(reload({ ...packed, items: [] }), empty);
});

test('storage preserves the last good layout and reports read and write failures', () => {
  const createLayoutStorage = require('./storage.js');
  const data = new Map();
  let blocked = '';
  let message;
  const storage = createLayoutStorage(model, text => { message = text; }, () => ({
    getItem: key => data.get(key) ?? null,
    setItem(key, value) {
      if (blocked && key.endsWith(blocked)) throw new Error('Storage full');
      data.set(key, value);
    },
    removeItem: key => data.delete(key),
  }));
  const session = storage.load();
  const key = 'untangler.horizon150.v3';
  session.past.push({ state: structuredClone(session.state), dirty: false });
  model.addFlip(session.state, 'rig', 'x', 1);
  session.dirty = true;
  storage.save(session);
  assert.equal(message, '');
  assert.deepEqual(storage.load().state.ops, session.state.ops);
  const before = new Map(data);
  model.addTwist(session.state, 'rig', 2);
  blocked = '.v3';
  storage.save(session);
  assert.match(message, /Could not save/);
  assert.deepEqual(data, before);
  blocked = '.history';
  storage.save(session);
  assert.match(message, /history could not be saved/);
  assert.deepEqual(storage.load().state.ops, session.state.ops);
  assert.equal(storage.load().past.length, 0);
  data.set(key, '{');
  assert.equal(storage.load().dirty, false);
  assert.match(message, /Could not load/);
  assert.equal(data.get(key), '{');
});
