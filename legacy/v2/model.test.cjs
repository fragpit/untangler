const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const context = vm.createContext({ AbortController, URL });
for (const file of ['vendor/three.min.js', 'model.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, file), 'utf8'), context);
}
const model = vm.runInContext('UntanglerModel', context);
const { Matrix4, Quaternion, Spherical, Vector3 } = vm.runInContext('THREE', context);
const tau = 2 * Math.PI;

function windingBetween(paths, a, b) {
  const first = paths.get(a);
  const second = paths.get(b);
  let angle = 0;
  let previous;
  for (let i = 0; i < first.length; i++) {
    const x = first[i].x - second[i].x;
    const z = first[i].z - second[i].z;
    if (Math.hypot(x, z) < 1e-10) continue;
    const current = Math.atan2(-z, x);
    if (previous !== undefined) {
      angle += Math.atan2(Math.sin(current - previous), Math.cos(current - previous));
    }
    previous = current;
  }
  return angle / tau;
}

function sameRoute(a, b) {
  return a.length === b.length && a.every((p, index) => p.distanceTo(b[index]) < 1e-8);
}

test('full rotations survive in the line geometry, including a second turn and reversal', () => {
  const original = model.routes(model.initialState());
  for (const [object, sign, a, b] of [
    ['canopy', 1, 'L-A2', 'R-A2'], ['risers', -1, 'L-A2', 'R-A2'],
    ['left', -1, 'L-A1', 'L-A4'], ['right', -1, 'R-A1', 'R-A4'],
  ]) {
    for (const axis of ['x', 'y', 'z']) {
      const state = model.initialState(false);
      for (let turns = 1; turns <= 2; turns++) {
        model.rotate(state, object, axis, tau);
        const routes = model.routes(state);
        const rowFlip = axis === 'z' && (object === 'left' || object === 'right');
        const other = rowFlip ? a.slice(0, 2) + 'D1' : b;
        const turnsAdded = windingBetween(routes, a, other) - windingBetween(original, a, other);
        const wholeTumble = axis === 'x' && (object === 'risers' || object === 'canopy');
        assert.ok(Math.abs(turnsAdded - (wholeTumble ? 0 : sign * turns)) < 1e-8,
          [object, axis, turns, turnsAdded].join(' '));
        if (wholeTumble) {
          for (const side of ['L-', 'R-']) {
            const pair = [side + 'A1', side + 'A4'];
            const local = windingBetween(routes, ...pair) - windingBetween(original, ...pair);
            assert.ok(Math.abs(local - sign * turns) < 1e-8, [object, side, turns, local].join(' '));
          }
        }
      }
      model.rotate(state, object, axis, -2 * tau);
      for (const [id, points] of model.routes(state)) assert.ok(sameRoute(points, original.get(id)), id);
    }
  }
});

test('opposite axial rotations cannot undo a detached riser row flip', () => {
  for (const [side, prefix] of [['left', 'L-'], ['right', 'R-']]) {
    for (const axis of ['x', 'y']) {
      const state = model.initialState(false);
      const baseline = model.routes(state);
      model.setRotationAxis(state, side, 'z', tau);
      const rowOnly = model.routes(state);
      const withinRow = [prefix + 'A1', prefix + 'A4'];
      const acrossRows = [prefix + 'A2', prefix + 'D2'];
      assert.ok(Math.abs(windingBetween(rowOnly, ...withinRow) - windingBetween(baseline, ...withinRow)) < 1e-8);
      assert.ok(Math.abs(windingBetween(rowOnly, ...acrossRows) - windingBetween(baseline, ...acrossRows) + 1) < 1e-8);
      model.setRotationAxis(state, side, axis, -tau);
      const combined = model.routes(state);
      const turns = model.winding(state);
      assert.equal(turns.rowFlips[side], 1);
      assert.equal(axis === 'x' ? turns.flips[side] : turns[side], -1);
      assert.ok(!sameRoute(combined.get(prefix + 'A2'), baseline.get(prefix + 'A2')));
      assert.ok(Math.abs(windingBetween(combined, ...withinRow) - windingBetween(baseline, ...withinRow) - 1) < 1e-8);
      for (const [id, points] of combined) {
        if (!id.startsWith(prefix)) assert.ok(sameRoute(points, baseline.get(id)), id);
      }
      model.setRotationAxis(state, side, axis, 0);
      for (const [id, points] of model.routes(state)) assert.ok(sameRoute(points, rowOnly.get(id)), id);
      model.setRotationAxis(state, side, 'z', 0);
      for (const [id, points] of model.routes(state)) assert.ok(sameRoute(points, baseline.get(id)), id);
    }
  }
});

test('whole-bundle twist and tumble survive each other’s inverse', () => {
  const rolled = model.initialState();
  model.rotate(rolled, 'risers', 'x', tau);
  const rolledPaths = model.routes(rolled);
  const combined = structuredClone(rolled);
  model.rotate(combined, 'risers', 'y', -tau);
  const axialOnly = model.initialState();
  model.rotate(axialOnly, 'risers', 'y', -tau);
  const axialPaths = model.routes(axialOnly);
  const both = model.routes(combined);
  assert.ok(!sameRoute(both.get('L-A1'), rolledPaths.get('L-A1')));
  assert.ok(!sameRoute(both.get('L-A1'), axialPaths.get('L-A1')));
  const unwindAxial = structuredClone(combined);
  model.rotate(unwindAxial, 'risers', 'y', tau);
  for (const [id, points] of model.routes(unwindAxial)) assert.ok(sameRoute(points, rolledPaths.get(id)), id);
  model.rotate(combined, 'risers', 'x', -tau);
  for (const [id, points] of model.routes(combined)) assert.ok(sameRoute(points, axialPaths.get(id)), id);
});

test('straightening shortens the rendered routes while preserving attachments and turns', () => {
  function length(routes) {
    let total = 0;
    for (const points of routes.values()) {
      for (let i = 1; i < points.length; i++) total += points[i - 1].distanceTo(points[i]);
    }
    return total;
  }

  for (const movement of ['partial', 'flip', 'flipped canopy', 'twist', 'pass', 'combined']) {
    const state = model.initialState(false);
    if (movement === 'partial') model.rotate(state, 'right', 'y', 0.6);
    if (movement === 'flip' || movement === 'combined') model.rotate(state, 'risers', 'x', tau);
    if (movement === 'flipped canopy') model.rotate(state, 'canopy', 'x', tau + 0.3);
    if (movement === 'twist' || movement === 'combined') model.rotate(state, 'risers', 'y', -tau);
    if (movement === 'pass' || movement === 'combined') {
      model.addPass(state, { object: 'right', pair: ['L-C1', 'R-D3'], location: 0.78, turns: 1 });
    }
    const current = model.routes(state);
    const taut = model.routes({ ...state, straighten: true });
    assert.ok(length(taut) < length(current) - 1e-6, movement);
    for (const [id, points] of taut) {
      const original = current.get(id);
      const fork = model.junctionIndex(points);
      assert.ok(points[0].distanceTo(original[0]) < 1e-8, id);
      assert.ok(points[fork].distanceTo(original[fork]) < 1e-8, id);
      assert.ok(points.at(-1).distanceTo(original.at(-1)) < 1e-8, id);
      const bend = (path, i) => path[i - 1].clone().add(path[i + 1]).addScaledVector(path[i], -2).length();
      for (let i = 1; i < points.length - 1; i++) {
        if (i !== fork) assert.ok(bend(points, i) <= bend(original, i) + 1e-8, movement + ' ' + id + ' ' + i);
      }
    }
    for (const [a, b] of [['L-A2', 'R-A2'], ['L-A1', 'L-A4'], ['R-A1', 'R-A4'], ['L-C1', 'R-D3']]) {
      assert.ok(Math.abs(windingBetween(taut, a, b) - windingBetween(current, a, b)) < 1e-8, movement + ' ' + a);
    }
    for (const stem of model.stems.values()) {
      const [main, ...others] = stem.branches.map(id => taut.get(id));
      for (const branch of others) {
        const end = model.junctionIndex(main) + 1;
        assert.ok(sameRoute(main.slice(0, end), branch.slice(0, end)), stem.id);
      }
    }
  }
});

test('a vertical drag flips both line groups separately from an oblique view', () => {
  const original = model.routes(model.initialState());
  for (const theta of [0.33, 0.9, 2.7]) {
    const eye = new Vector3().setFromSpherical(new Spherical(25, 1, theta));
    const view = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(eye, new Vector3(), new Vector3(0, 1, 0)));
    for (const [object, sign] of [['risers', 1], ['canopy', -1]]) {
      const state = model.initialState();
      for (let i = 1; i <= 24; i++) {
        model.rotateFromView(state, object, view, model.vector([tau / 24, 0, 0]));
        const { lower, upper, left, right } = model.winding(state);
        assert.ok(Math.abs(upper - lower) < 1e-8, [object, theta, i, upper - lower].join(' '));
        assert.ok(Math.abs(left - sign * i / 24) < 1e-8);
        assert.ok(Math.abs(right - sign * i / 24) < 1e-8);
      }
      const routes = model.routes(state);
      const between = windingBetween(routes, 'L-A2', 'R-A2') - windingBetween(original, 'L-A2', 'R-A2');
      assert.ok(Math.abs(between) < 1e-8);
      for (const side of ['L-', 'R-']) {
        const pair = [side + 'A1', side + 'A4'];
        const local = windingBetween(routes, ...pair) - windingBetween(original, ...pair);
        assert.ok(Math.abs(local + sign) < 1e-8);
      }
    }
  }
});

test('a detached riser tumbles through any selected gap and twists only its front and rear bundles', () => {
  for (const [riser, side, other] of [['left', 'L-', 'R-'], ['right', 'R-', 'L-']]) {
    for (const [boundary, location] of [[['A2', 'D2'], 0.78], [['AB2', 'CD2'], 0.23]]) {
      const state = model.initialState(false);
      const initial = model.routes(state);
      const pass = { kind: 'riser-tumble', object: riser, pair: boundary.map(id => other + id), location, turns: 1 };
      model.addPass(state, pass);
      const after = model.routes(state);
      for (const [pair, sign] of [[[side + 'A1', side + 'A4'], 1], [[side + 'D1', side + 'D4'], -1]]) {
        const added = windingBetween(after, ...pair) - windingBetween(initial, ...pair);
        assert.ok(Math.abs(added - sign) < 1e-8, [side, pair, added].join(' '));
      }
      for (const [id, points] of after) {
        if (id.startsWith(other)) assert.ok(sameRoute(points, initial.get(id)), id);
      }
      model.addPass(state, { ...pass, pair: [...pass.pair].reverse(), turns: -1 });
      assert.equal(state.passes.length, 0);
      for (const [id, points] of model.routes(state)) assert.ok(sameRoute(points, initial.get(id)), id);
      state.connected = true;
      model.addPass(state, pass);
      assert.equal(state.passes.length, 0);
    }
  }
});

test('reversing mixed-axis rotations restores the original routes', () => {
  for (const [object, withPass] of [['canopy', false], ['risers', false], ['left', false], ['risers', true]]) {
    const state = model.initialState(false);
    if (withPass) {
      model.addPass(state, { object: 'risers', pair: ['L-A1', 'L-B1'], location: 0.78, turns: 1 });
    }
    const baseline = model.routes(state);
    for (const sign of [1, -1]) {
      model.rotate(state, object, 'y', sign * 1.3);
      model.rotate(state, object, 'x', sign * 0.8);
      model.rotate(state, object, 'z', sign * 0.35);
    }
    for (const [id, points] of model.routes(state)) {
      assert.ok(sameRoute(points, baseline.get(id)), object + ' ' + id);
      if (withPass && state.passes[0].pair.includes(id)) continue;
      const junction = Math.floor(model.stemEnd * (points.length - 1));
      for (const [start, end] of [[0, junction], [junction, points.length - 1]]) {
        const segment = points[end].clone().sub(points[start]);
        for (let i = start + 1; i < end; i++) {
          const deviation = points[i].clone().sub(points[start]).cross(segment).length();
          assert.ok(deviation < 1e-8, object + ' ' + id + ' ' + i);
        }
      }
    }
  }
});

test('horizontal drags keep their screen direction through a held flip', () => {
  const view = new Quaternion().setFromAxisAngle(model.vector([0, 1, 0]), 2.2);
  const facingCamera = model.vector([0, 0, 1]).applyQuaternion(view);
  const screenRight = model.vector([1, 0, 0]).applyQuaternion(view);
  for (const object of ['canopy', 'risers', 'left', 'right']) {
    const state = model.initialState(object === 'risers');
    const key = object === 'risers' ? 'left' : object;
    const initial = model.routes(state);
    const packCenter = model.harnessFrame(state).center;
    const drag = (x, y) => model.rotateFromView(state, object, view, model.vector([x, y, 0]));
    drag(Math.PI + 0.1, 0);
    const before = new Quaternion(...state.poses[key].rotation);
    drag(0, 0.3);
    const turn = new Quaternion(...state.poses[key].rotation).multiply(before.clone().invert());
    const displacement = facingCamera.clone().applyQuaternion(turn).sub(facingCamera).dot(screenRight);
    assert.ok(displacement > 0.29, object);
    if (object === 'risers') assert.ok(model.harnessFrame(state).center.distanceTo(packCenter) < 1e-8);

    const restored = JSON.parse(JSON.stringify(state));
    model.updateOrientations(restored);
    assert.deepEqual([...restored.poses[key].rotation], [...state.poses[key].rotation]);
    drag(0, -0.3);
    drag(-Math.PI - 0.1, 0);
    for (const [id, points] of model.routes(state)) assert.ok(sameRoute(points, initial.get(id)), object + ' ' + id);
  }
});

test('the right riser pose controls the partial twist after drags from different views', () => {
  const state = model.initialState(false);
  const baseline = model.routes(state);
  const front = new Quaternion();
  const rear = new Quaternion().setFromAxisAngle(model.vector([1, 0, 0]), Math.PI);
  const yaw = model.vector([0, 0.72, 0]);
  model.rotateFromView(state, 'right', front, yaw);
  model.rotateFromView(state, 'right', rear, yaw.clone().negate());
  assert.ok(Math.abs(model.winding(state).right - 1.44 / tau) < 1e-8);
  const twisted = model.routes(state);
  assert.ok(!sameRoute(twisted.get('R-A2'), baseline.get('R-A2')));
  assert.ok(sameRoute(twisted.get('L-A2'), baseline.get('L-A2')));

  model.setRotationAxis(state, 'right', 'y', 0);
  assert.ok(Math.abs(model.winding(state).right) < 1e-8);
  for (const [id, points] of model.routes(state)) assert.ok(sameRoute(points, baseline.get(id)), id);

  model.rotateFromView(state, 'right', front, yaw);
  model.rotateFromView(state, 'right', rear, yaw);
  assert.ok(Math.abs(model.winding(state).right) < 1e-8);
  for (const [id, points] of model.routes(state)) assert.ok(sameRoute(points, baseline.get(id)), id);

  state.angles.right.y = 0.72;
  state.rotationOffsets.right = new Quaternion().setFromAxisAngle(model.vector([0, 1, 0]), -0.72).toArray();
  model.updateOrientations(state);
  for (const [id, points] of model.routes(state)) assert.ok(sameRoute(points, baseline.get(id)), id);

  model.rotate(state, 'right', 'y', tau);
  assert.ok(Math.abs(model.winding(state).right - 1) < 1e-8);
  assert.ok(!sameRoute(model.routes(state).get('R-A2'), baseline.get('R-A2')));

  const fullDrag = model.initialState(false);
  for (let i = 1; i <= 12; i++) {
    model.rotateFromView(fullDrag, 'right', rear, model.vector([0, tau / 12, 0]));
    assert.ok(Math.abs(model.winding(fullDrag).right + i / 12) < 1e-8);
  }
});

test('a pass winds the selected branches only and reverses even with the labels exchanged', () => {
  for (const pair of [['L-A1','L-B1'], ['R-UST1','R-UST4'], ['L-A1','R-D4']]) {
    for (const location of [0.68, 0.78, 0.92]) {
      const state = model.initialState();
      model.rotate(state, 'canopy', 'x', tau);
      const original = model.routes(state);
      const pass = {object: 'right', pair, location, turns: -1};
      model.addPass(state, pass);
      const crossed = model.routes(state);
      const added = windingBetween(crossed, ...pair) - windingBetween(original, ...pair);
      assert.ok(Math.abs(added + 1) < 1e-8, pair + ' ' + added);
      for (const [id, points] of crossed) {
        if (!pair.includes(id)) assert.ok(sameRoute(points, original.get(id)), id);
      }
      model.addPass(state, {...pass, pair: [...pair].reverse(), turns: 1});
      assert.equal(state.passes.length, 0);
      for (const [id, points] of model.routes(state)) assert.ok(sameRoute(points, original.get(id)), id);
    }
  }
});

test('a lower pass twists two stems before their forks and keeps every attached branch connected', () => {
  for (const pair of [['L-AB1', 'L-AB4'], ['L-AB2', 'L-CD2'], ['L-CD4', 'R-AB4']]) {
    const state = model.initialState(false);
    const original = model.routes(state);
    const pass = { object: 'left', pair, location: 0.23, turns: 1 };
    model.addPass(state, pass);
    const crossed = model.routes(state);
    const selected = pair.map(id => model.stems.get(id).branches);
    const representatives = selected.map(ids => ids[0]);
    const added = windingBetween(crossed, ...representatives) - windingBetween(original, ...representatives);
    assert.ok(Math.abs(added - 1) < 1e-8, pair.join(' '));
    for (const [id, path] of crossed) {
      const family = selected.find(ids => ids.includes(id));
      if (!family) {
        assert.ok(sameRoute(path, original.get(id)), id);
        continue;
      }
      const fork = model.junctionIndex(path);
      assert.ok(sameRoute(path.slice(fork), original.get(id).slice(fork)), id);
      assert.ok(sameRoute(path.slice(0, fork + 1), crossed.get(family[0]).slice(0, fork + 1)), id);
    }
    model.addPass(state, { ...pass, pair: [...pair].reverse(), turns: -1 });
    assert.equal(state.passes.length, 0);
    for (const [id, path] of model.routes(state)) assert.ok(sameRoute(path, original.get(id)), id);
    assert.equal(model.passRange([pair[0], representatives[0]]), null);
  }
});

test('overlapping pair operations preserve their order', () => {
  const first = {object: 'left', pair: ['L-A2', 'R-A2'], location: 0.78, turns: 1};
  const second = {...first, pair: ['R-A2', 'L-D4']};
  const makeState = (passes) => {
    const state = model.initialState();
    for (const pass of passes) model.addPass(state, pass);
    return state;
  };
  const state = makeState([first, second]);
  const paths = model.routes(state);
  const reversedOrder = model.routes(makeState([second, first]));
  assert.ok(!sameRoute(paths.get('R-A2'), reversedOrder.get('R-A2')));
  model.addPass(state, {...second, turns: -1});
  assert.ok(sameRoute(model.routes(state).get('R-A2'), model.routes(makeState([first])).get('R-A2')));
});

test('connected risers rotate around the pack and keep their relative pose through a joint move', () => {
  const state = model.initialState(false);
  model.translate(state, 'left', model.vector([-0.2, 0.3, 0.15]));
  model.rotate(state, 'right', 'y', 0.45);
  state.connected = true;
  const before = model.harnessFrame(state);
  const pivot = before.center;
  const displacement = model.vector([0.6, 0.7, -0.3]);
  const rotation = new Quaternion().setFromAxisAngle(model.vector([0, 0, 1]), 1.7);
  const transform = point => point.clone().sub(pivot).applyQuaternion(rotation).add(pivot).add(displacement);
  const attachments = ['left', 'right'].map(key => model.vector(state.poses[key].position));

  model.rotate(state, 'left', 'z', 1.7);
  assert.ok(model.harnessFrame(state).center.distanceTo(pivot) < 1e-8);
  model.translate(state, 'right', displacement);
  const after = model.harnessFrame(state);
  assert.ok(after.position.distanceTo(transform(before.position)) < 1e-8);
  assert.ok(after.center.distanceTo(transform(before.center)) < 1e-8);
  assert.ok(Math.abs(after.span - before.span) < 1e-8);
  assert.equal(state.angles.left.z, 0);
  assert.equal(state.angles.risers.z, 1.7);
  ['left', 'right'].forEach((key, i) => {
    assert.ok(model.vector(state.poses[key].position).distanceTo(transform(attachments[i])) < 1e-8);
  });

  const pass = { object: 'right', pair: ['L-A1', 'L-B1'], location: 0.78, turns: 1 };
  model.addPass(state, pass);
  assert.equal(state.passes[0].object, 'risers');
  model.addPass(state, { ...pass, object: 'risers', turns: -1 });
  assert.equal(state.passes.length, 0);

  state.connected = false;
  const detachedCenter = model.centerOf(state, 'risers');
  model.rotate(state, 'risers', 'x', 0.6);
  assert.ok(model.centerOf(state, 'risers').distanceTo(detachedCenter) < 1e-8);
  const rightPosition = [...state.poses.right.position];
  model.translate(state, 'left', displacement);
  assert.deepEqual([...state.poses.right.position], rightPosition);
});
