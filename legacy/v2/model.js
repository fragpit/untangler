const UntanglerModel = (() => {
  const { Euler, Vector3, Quaternion } = THREE;
  const vector = (a) => new Vector3(...a);
  const quaternion = (a) => new Quaternion(...a);
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const tau = Math.PI * 2;
  const up = new Vector3(0, 1, 0);
  const acrossRisers = new Vector3(1, 0, 0);
  const groups = {
    A: { label: 'A lines', color: '--line-a' },
    B: { label: 'B lines', color: '--line-b' },
    C: { label: 'C lines', color: '--line-c' },
    D: { label: 'D lines', color: '--line-d' },
    steering: { label: 'Steering lines', color: '--line-steering' },
  };
  const stemEnd = 0.43;
  const stemColor = '--line-lower';
  const lowerSelectionColors = ['--line-first', '--line-second'];
  const lowerPass = { start: 0, end: stemEnd, min: 0.09, max: 0.34, initial: 0.23 };
  const upperPass = { start: 0.60, end: 1, min: 0.68, max: 0.92, initial: 0.78 };
  const riserAttachment = [0, -0.69, 0];
  const harnessOffset = [0, -0.58, -0.16];

  const lines = [];
  for (const side of [-1, 1]) {
    const riser = side < 0 ? 'left' : 'right';
    const prefix = side < 0 ? 'L-' : 'R-';
    for (let i = 0; i < 4; i++) {
      for (const [row, label] of [...'ABCD'].entries()) {
        lines.push({
          id: prefix + label + (i + 1), group: label, riser,
          stem: prefix + (row < 2 ? 'AB' : 'CD') + (i + 1),
          u: side * (2 * i + 1) / 7, v: [0.06, 0.33, 0.62, 0.86][row],
          anchor: [side * (i - 1.5) * 0.06, 0.27, row < 2 ? 0.16 : -0.16],
        });
      }
      lines.push({
        id: prefix + 'UST' + (i + 1), stem: prefix + 'LST', riser, group: 'steering',
        u: side * (7 - i) / 7, v: 1, anchor: [side * 0.24, -0.15, -0.16],
      });
    }
  }
  const stems = new Map();
  for (const line of lines) {
    if (!stems.has(line.stem)) {
      const group = line.group === 'steering' ? 'steering' : line.group === 'A' ? 'AB' : 'CD';
      stems.set(line.stem, { id: line.stem, riser: line.riser, group, branches: [] });
    }
    stems.get(line.stem).branches.push(line.id);
  }
  const branchIds = new Set(lines.map(line => line.id));

  function passRange(pair) {
    if (pair.length !== 2 || pair[0] === pair[1]) return null;
    if (pair.every(id => stems.has(id))) return lowerPass;
    if (pair.every(id => branchIds.has(id))) return upperPass;
    return null;
  }

  function pathFor(paths, id) {
    return paths.get(stems.get(id)?.branches[0] ?? id);
  }

  function junctionIndex(path) {
    return Math.floor(stemEnd * (path.length - 1));
  }

  const rowPositions = [0.06, 0.33, 0.62, 0.86];
  const rowLengths = [285.6, 292.6, 310.7, 336.3];

  function canopyPoint(u, v, fold, skin = 0) {
    const cell = Math.abs(Math.sin((u + 1) * 3.5 * Math.PI));
    const row = v <= rowPositions[1] ? 0 : v <= rowPositions[2] ? 1 : 2;
    const blend = (v - rowPositions[row]) / (rowPositions[row + 1] - rowPositions[row]);
    const length = (rowLengths[row] + blend * (rowLengths[row + 1] - rowLengths[row])) * 0.021;
    const dx = Math.abs(4.55 * u) - 0.95;
    const dz = 1.75 - 3.5 * v - 0.16 + 0.32 * clamp((v - 0.33) / 0.29, 0, 1);
    const arch = Math.sqrt(Math.max(0.3, length * length - dx * dx - dz * dz)) - 5.83;
    const thickness = (0.28 + 0.32 * cell) * (1 - v ** 2);
    return new Vector3(
      4.55 * u * (1 - 0.91 * fold),
      (arch + 0.21 * Math.sin(Math.PI * v) + skin * thickness) * (1 - 0.83 * fold),
      (1.75 - 3.5 * v) * (1 - 0.82 * fold)
    );
  }

  function initialState(connected = true) {
    const pose = (x, y) => ({ position: [x, y, 0], rotation: [0, 0, 0, 1] });
    return {
      poses: { canopy: pose(0, 3.25), left: pose(-0.95, -2.85), right: pose(0.95, -2.85) },
      angles: Object.fromEntries(['canopy', 'left', 'right', 'risers'].map(key => [key, { x: 0, y: 0, z: 0 }])),
      rotationOffsets: {},
      connected, fold: 0, straighten: false, passes: [],
    };
  }

  function centerOf(state, object) {
    if (object !== 'risers') return vector(state.poses[object].position);
    return vector(state.poses.left.position).lerp(vector(state.poses.right.position), 0.5);
  }

  function motionObject(state, object) {
    return state.connected && isIndividualRiser(object) ? 'risers' : object;
  }

  function isIndividualRiser(object) {
    return object === 'left' || object === 'right';
  }

  function harnessFrame(state) {
    const left = state.poses.left;
    const right = state.poses.right;
    const rotation = quaternion(left.rotation);
    const a = vector(riserAttachment).applyQuaternion(rotation).add(vector(left.position));
    const b = vector(riserAttachment).applyQuaternion(quaternion(right.rotation)).add(vector(right.position));
    const across = b.clone().sub(a);
    const span = across.length();
    if (span > 1e-8) {
      const local = across.divideScalar(span).applyQuaternion(rotation.clone().invert());
      rotation.multiply(new Quaternion().setFromUnitVectors(acrossRisers, local));
    }
    const position = a.lerp(b, 0.5);
    const center = vector(harnessOffset).applyQuaternion(rotation).add(position);
    return { position, rotation, center, span };
  }

  function translate(state, object, offset) {
    object = motionObject(state, object);
    for (const key of object === 'risers' ? ['left', 'right'] : [object]) {
      const pose = state.poses[key];
      pose.position = vector(pose.position).add(offset).toArray();
    }
  }

  function orientation({ x, y, z }) {
    return new Quaternion().setFromEuler(new Euler(x, y, z, 'ZXY'));
  }

  function objectOrientation(state, object) {
    const rotation = orientation(state.angles[object]);
    const offset = state.rotationOffsets?.[object];
    return offset ? rotation.multiply(quaternion(offset)).normalize() : rotation;
  }

  function nearestAngle(angle, reference) {
    const unwrapped = angle + Math.round((reference - angle) / tau) * tau;
    return Math.abs(unwrapped) < 1e-12 ? 0 : unwrapped;
  }

  function anglesNear(rotation, expected) {
    const actual = new Euler().setFromQuaternion(rotation, 'ZXY');
    if (1 - Math.abs(Math.sin(actual.x)) < 1e-7) {
      return {
        x: nearestAngle(actual.x, expected.x),
        y: expected.y,
        z: nearestAngle(actual.z - Math.sign(actual.x) * expected.y, expected.z),
      };
    }
    const align = (x, y, z) => ({
      x: nearestAngle(x, expected.x), y: nearestAngle(y, expected.y), z: nearestAngle(z, expected.z),
    });
    const primary = align(actual.x, actual.y, actual.z);
    const alternate = align(Math.PI - actual.x, actual.y + Math.PI, actual.z + Math.PI);
    const distance = candidate =>
      (candidate.x - expected.x) ** 2 + (candidate.y - expected.y) ** 2 + (candidate.z - expected.z) ** 2;
    return distance(primary) <= distance(alternate) ? primary : alternate;
  }

  function rotationAngles(state, object) {
    const expected = state.angles[object];
    if (isIndividualRiser(object) && state.rotationOffsets?.[object]) {
      return anglesNear(objectOrientation(state, object), expected);
    }
    return { ...expected };
  }

  function updateOrientations(state) {
    const group = objectOrientation(state, 'risers');
    state.poses.canopy.rotation = objectOrientation(state, 'canopy').toArray();
    for (const side of ['left', 'right']) {
      state.poses[side].rotation = group.clone().multiply(objectOrientation(state, side)).toArray();
    }
  }

  function incrementAngle(angles, axis, delta) {
    const angle = angles[axis] + delta;
    angles[axis] = Math.abs(angle) < 1e-12 ? 0 : angle;
  }

  function rotateRiserPositions(state, rotation) {
    const pivot = state.connected ? harnessFrame(state).center : centerOf(state, 'risers');
    for (const side of ['left', 'right']) {
      const pose = state.poses[side];
      pose.position = vector(pose.position).sub(pivot).applyQuaternion(rotation).add(pivot).toArray();
    }
  }

  function rotate(state, object, axis, delta) {
    object = motionObject(state, object);
    const angles = state.angles[object];
    const previous = orientation(angles);
    incrementAngle(angles, axis, delta);
    if (object === 'risers') {
      rotateRiserPositions(state, orientation(angles).multiply(previous.invert()));
    }
    updateOrientations(state);
  }

  function setRotationAxis(state, object, axis, value) {
    object = motionObject(state, object);
    if (!isIndividualRiser(object)) {
      rotate(state, object, axis, value - state.angles[object][axis]);
      return;
    }
    const angles = rotationAngles(state, object);
    incrementAngle(angles, axis, value - angles[axis]);
    state.angles[object] = angles;
    if (state.rotationOffsets) delete state.rotationOffsets[object];
    updateOrientations(state);
  }

  function rotateFromView(state, object, viewRotation, delta) {
    const amount = delta.length();
    if (!amount) return;
    object = motionObject(state, object);
    const axis = delta.clone().divideScalar(amount).applyQuaternion(viewRotation);
    const worldTurn = new Quaternion().setFromAxisAngle(axis, amount);
    const next = objectOrientation(state, object);
    if (object === 'risers') rotateRiserPositions(state, worldTurn);
    let angles = rotationAngles(state, object);
    if (isIndividualRiser(object)) {
      axis.applyQuaternion(objectOrientation(state, 'risers').invert());
      const steps = Math.ceil(amount / (Math.PI / 4));
      const step = new Quaternion().setFromAxisAngle(axis, amount / steps);
      for (let i = 0; i < steps; i++) {
        next.premultiply(step).normalize();
        angles = anglesNear(next, angles);
      }
    } else {
      next.premultiply(worldTurn).normalize();
      for (const axis of ['x', 'y', 'z']) incrementAngle(angles, axis, delta[axis]);
    }
    state.angles[object] = angles;
    const offset = orientation(angles).invert().multiply(next).normalize();
    state.rotationOffsets ??= {};
    if (Math.hypot(offset.x, offset.y, offset.z) < 1e-12) delete state.rotationOffsets[object];
    else state.rotationOffsets[object] = offset.toArray();
    updateOrientations(state);
  }

  function winding(state) {
    const canopy = rotationAngles(state, 'canopy');
    const risers = rotationAngles(state, 'risers');
    const left = rotationAngles(state, 'left');
    const right = rotationAngles(state, 'right');
    const axial = ({ y, z }) => (y + z - Math.sin(z)) / tau;
    const tumble = (risers.x - canopy.x) / tau;
    return {
      lower: axial(risers),
      upper: axial(canopy),
      left: left.y / tau + tumble,
      right: right.y / tau + tumble,
      flips: { left: left.x / tau, right: right.x / tau },
      rowFlips: { left: (left.z - Math.sin(left.z)) / tau, right: (right.z - Math.sin(right.z)) / tau },
    };
  }

  function rotateStrands(strands, steps, axis, turns, start, end) {
    const first = Math.ceil(start * steps);
    const last = Math.floor(end * steps);
    const width = last - first;
    const compression = 1.8 * Math.min(1, Math.abs(turns));
    for (let i = first + 1; i < last; i++) {
      const t = (i - first) / width;
      const phase = clamp(t / 0.86, 0, 1);
      const tail = clamp((1 - t) / 0.14, 0, 1);
      const progress = tail * tail * (3 - 2 * tail);
      const angle = -tau * turns * phase * phase * (3 - 2 * phase);
      const center = new Vector3();
      const centers = strands.map(paths => {
        const point = new Vector3();
        for (const path of paths) point.add(path[i]);
        return point.divideScalar(paths.length);
      });
      for (const point of centers) center.add(point);
      center.divideScalar(centers.length);
      strands.forEach((paths, index) => {
        const radial = centers[index].sub(center);
        const offset = radial.clone().applyAxisAngle(axis, angle);
        const axial = axis.clone().multiplyScalar(offset.dot(axis));
        offset.sub(axial).multiplyScalar(1 / (1 + compression * Math.sin(Math.PI * phase) ** 2)).add(axial);
        const shift = offset.sub(radial).multiplyScalar(progress);
        for (const path of paths) path[i].add(shift);
      });
    }
  }

  function straightenSegment(points, first, last, strength = 1) {
    const start = points[first];
    const end = points[last];
    const position = new Vector3();
    for (let i = first + 1; i < last; i++) {
      position.copy(start).lerp(end, (i - first) / (last - first));
      points[i].lerp(position, strength);
    }
  }

  function closestDistanceSquared(ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared ? clamp(-(ax * dx + ay * dy) / lengthSquared, 0, 1) : 0;
    return (ax + t * dx) ** 2 + (ay + t * dy) ** 2;
  }

  function tensionSegments(paths, first, last, frame) {
    const crossX = new Vector3(1, 0, 0).applyQuaternion(frame);
    const crossZ = new Vector3(0, 0, 1).applyQuaternion(frame);
    const segments = paths.map(path => path.slice(first, last + 1).map(point => [point.dot(crossX), point.dot(crossZ)]));
    const lastSample = last - first;
    const epsilon = 1e-16;
    let strength = 1;
    for (let a = 0; a < segments.length; a++) {
      for (let b = a + 1; b < segments.length; b++) {
        const left = segments[a];
        const right = segments[b];
        const startX = left[0][0] - right[0][0];
        const startY = left[0][1] - right[0][1];
        const stepX = (left[lastSample][0] - right[lastSample][0] - startX) / lastSample;
        const stepY = (left[lastSample][1] - right[lastSample][1] - startY) / lastSample;
        let previousX = startX;
        let previousY = startY;
        let previousShift = 0;
        for (let i = 1; i <= lastSample; i++) {
          const x = left[i][0] - right[i][0];
          const y = left[i][1] - right[i][1];
          const shift = (startX + i * stepX - x) ** 2 + (startY + i * stepY - y) ** 2;
          const maxShift = Math.max(shift, previousShift);
          if (maxShift > epsilon) {
            const before = previousX ** 2 + previousY ** 2;
            const after = x ** 2 + y ** 2;
            let clearance = closestDistanceSquared(previousX, previousY, x, y);
            if (i === 1 && before < epsilon) clearance = after;
            if (i === lastSample && after < epsilon) clearance = before;
            strength = Math.min(strength, 0.9 * Math.sqrt(clearance / maxShift));
            if (!strength) return;
          }
          previousX = x;
          previousY = y;
          previousShift = shift;
        }
      }
    }
    for (const path of paths) straightenSegment(path, first, last, strength);
  }

  function routes(state) {
    const bottom = state.spine ? vector(state.spine[0]) : centerOf(state, 'risers');
    const top = state.spine ? vector(state.spine[1]) : centerOf(state, 'canopy');
    const turns = winding(state);
    const lower = turns.lower * tau;
    const upper = turns.upper * tau;
    const bundleTurns = Math.abs(turns.upper - turns.lower);
    const density = Math.max(bundleTurns, Math.abs(turns.left), Math.abs(turns.right), state.passes.length,
      2 * Math.abs(turns.flips.left), 2 * Math.abs(turns.flips.right),
      2 * Math.abs(turns.rowFlips.left), 2 * Math.abs(turns.rowFlips.right));
    const steps = Math.max(96, Math.ceil(density * 36));
    const result = new Map();
    const smooth = x => x * x * (3 - 2 * x);
    const spineAxis = top.clone().sub(bottom);
    if (spineAxis.lengthSq() < 1e-8) spineAxis.copy(up);
    const frame = new Quaternion().setFromUnitVectors(up, spineAxis.normalize());
    for (const line of lines) {
      const side = line.riser === 'left' ? -1 : 1;
      const pose = state.poses[line.riser];
      const toe = vector(line.anchor);
      const tip = canopyPoint(line.u, line.v, state.fold);
      const start = toe.clone().applyQuaternion(quaternion(pose.rotation)).add(vector(pose.position));
      const end = tip.clone().applyQuaternion(quaternion(state.poses.canopy.rotation)).add(centerOf(state, 'canopy'));
      const localTurns = turns[line.riser];
      const local = localTurns * tau;
      const lowerOffset = toe.clone().applyAxisAngle(up, local);
      lowerOffset.x += side * 0.95;
      const upperOffset = new Vector3(tip.x, 0, tip.z);
      const lowerCorrection = start.clone().sub(bottom)
        .sub(lowerOffset.applyAxisAngle(up, lower).applyQuaternion(frame));
      const upperCorrection = end.clone().sub(top)
        .sub(upperOffset.applyAxisAngle(up, upper).applyQuaternion(frame));
      upperCorrection.y -= tip.y;
      const points = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const mix = smooth(clamp((t - 0.22) / 0.56, 0, 1));
        const envelope = smooth(clamp((t - 0.04) / 0.24, 0, 1)) * smooth(clamp((0.96 - t) / 0.24, 0, 1));
        const phase = lower + mix * (upper - lower);
        const lane = new Vector3(side * (0.95 + 1.45 * t), 0, 0);
        const spread = new Vector3(tip.x - side * 2.4, 0, tip.z);
        const offset = toe.clone().lerp(spread, t);
        const localRadius = 1 / (1 + 4 * envelope * Math.abs(localTurns));
        offset.x *= localRadius;
        offset.z *= localRadius;
        offset.applyAxisAngle(up, local * (1 - mix));
        const radial = lane.add(offset);
        const radius = 1 / (1 + 4 * envelope * bundleTurns);
        radial.x *= radius;
        radial.z *= radius;
        radial.applyAxisAngle(up, phase).applyQuaternion(frame);
        const point = bottom.clone().lerp(top, t).add(radial);
        point.y += t * tip.y;
        point.addScaledVector(lowerCorrection, smooth(clamp(1 - t / 0.43, 0, 1)));
        point.addScaledVector(upperCorrection, smooth(clamp((t - 0.43) / 0.57, 0, 1)));
        points.push(point);
      }
      result.set(line.id, points);
    }
    const fork = Math.floor(stemEnd * steps);
    for (const stem of stems.values()) {
      const branches = stem.branches.map(id => result.get(id));
      for (let i = 0; i < steps * 0.60; i++) {
        const mean = new Vector3();
        for (const branch of branches) mean.add(branch[i]);
        mean.divideScalar(branches.length);
        const weight = 1 - clamp((i / steps - stemEnd) / (0.60 - stemEnd), 0, 1);
        for (const branch of branches) branch[i].lerp(mean, weight);
      }
      const twist = bundleTurns + Math.abs(turns[stem.riser]);
      const straightness = 1 - smooth(clamp(twist * 4, 0, 1));
      if (straightness > 0) {
        const junction = new Vector3();
        for (const branch of branches) junction.add(branch[steps]);
        junction.divideScalar(branches.length).lerp(branches[0][0], 1 - stemEnd);
        for (const branch of branches) {
          const original = branch[fork].clone();
          branch[fork].copy(junction);
          straightenSegment(branch, 0, fork, straightness);
          straightenSegment(branch, fork, steps, straightness);
          branch[fork].lerp(original, 1 - straightness);
        }
      }
      for (const branch of branches.slice(1)) {
        for (let i = 0; i <= fork; i++) branch[i] = branches[0][i];
      }
    }
    for (const side of ['left', 'right']) {
      if (turns.rowFlips[side]) {
        const attached = [...stems.values()].filter(stem => stem.riser === side);
        const front = attached.filter(stem => stem.group === 'AB').map(stem => pathFor(result, stem.id));
        const rear = attached.filter(stem => stem.group !== 'AB').map(stem => pathFor(result, stem.id));
        rotateStrands([front, rear], steps, spineAxis, turns.rowFlips[side], 0.07, 0.40);
      }
      if (turns.flips[side]) {
        const attached = lines.filter(line => line.riser === side).map(line => [result.get(line.id)]);
        rotateStrands(attached, steps, spineAxis, turns.flips[side], 0.60, 0.96);
      }
    }
    for (const pass of state.passes) {
      const range = passRange(pass.pair);
      if (!range) continue;
      const radius = Math.min(0.14, pass.location - range.start, range.end - pass.location);
      const bundles = [];
      if (pass.kind === 'riser-tumble') {
        const lower = range === lowerPass;
        const attached = (lower ? [...stems.values()] : lines).filter(line => line.riser === pass.object);
        const front = line => lower ? line.group === 'AB' : line.group === 'A' || line.group === 'B';
        bundles.push(attached.filter(front).map(line => pathFor(result, line.id)));
        bundles.push(attached.filter(line => !front(line)).map(line => pathFor(result, line.id)));
      } else {
        bundles.push(pass.pair.map(id => pathFor(result, id)));
      }
      for (let i = 1; i < steps; i++) {
        const p = (i / steps - pass.location + radius) / (2 * radius);
        if (p <= 0 || p >= 1) continue;
        const angle = pass.turns * tau * smooth(p);
        const compression = 2.5 * Math.sin(Math.PI * p) ** 2;
        bundles.forEach((bundle, index) => {
          const mid = new Vector3();
          for (const path of bundle) mid.add(path[i]);
          mid.divideScalar(bundle.length);
          for (const path of bundle) {
            const radial = path[i].clone().sub(mid);
            const offset = radial.clone().applyAxisAngle(spineAxis, index === 0 ? angle : -angle);
            const axial = spineAxis.clone().multiplyScalar(offset.dot(spineAxis));
            offset.sub(axial);
            offset.multiplyScalar(1 / (1 + compression * offset.length())).add(axial);
            if (pass.progress !== undefined) offset.lerp(radial, 1 - pass.progress);
            path[i].copy(mid).add(offset);
          }
        });
      }
    }
    if (state.previewGap) {
      const { pair, location, across, center, clearance, opening } = state.previewGap;
      const [a, b] = pair.map(id => pathFor(result, id));
      const direction = vector(across);
      const index = Math.round(location * steps);
      const shift = vector(center).sub(a[index].clone().lerp(b[index], 0.5));
      const range = passRange(pair);
      const start = range === lowerPass ? 0 : fork;
      const end = range === lowerPass ? fork : steps;
      const width = Math.min(steps * 0.15, index - start, end - index);
      for (let i = 1; i < steps; i++) {
        const weight = opening * smooth(clamp(1 - Math.abs(i - index) / width, 0, 1));
        if (weight === 0) continue;
        const spread = Math.max(0, clearance - b[i].clone().sub(a[i]).dot(direction)) * weight / 2;
        a[i].addScaledVector(shift, weight).addScaledVector(direction, -spread);
        b[i].addScaledVector(shift, weight).addScaledVector(direction, spread);
      }
    }
    if (state.straighten && !state.previewGap) {
      const lowerPaths = [...stems.values()].map(stem => pathFor(result, stem.id));
      tensionSegments(lowerPaths, 0, fork, frame);
      tensionSegments([...result.values()], fork, steps, frame);
    }
    return result;
  }

  function addPass(state, pass) {
    const range = passRange(pass.pair);
    if (!range || pass.location < range.min || pass.location > range.max) return;
    if (pass.kind === 'riser-tumble' && (state.connected || (pass.object !== 'left' && pass.object !== 'right'))) return;
    pass = { ...pass, object: motionObject(state, pass.object) };
    const previous = state.passes.at(-1);
    if (previous && previous.kind === pass.kind && previous.object === pass.object && previous.location === pass.location &&
        previous.pair.every(id => pass.pair.includes(id)) && previous.turns === -pass.turns) {
      state.passes.pop();
    } else state.passes.push(pass);
  }

  return {
    lines, stems, groups, stemEnd, stemColor, lowerSelectionColors, lowerPass, upperPass, passRange, pathFor, junctionIndex,
    riserAttachment, harnessOffset, vector, clamp, canopyPoint, initialState,
    centerOf, motionObject, harnessFrame, translate, rotate, rotationAngles, setRotationAxis,
    rotateFromView, updateOrientations, winding, routes, addPass,
  };
})();
