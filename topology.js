(function (global) {
  'use strict';

  const TAU = Math.PI * 2;
  const T_FORK = 0.45;
  const ZONES = { lower: [0.03, 0.42], upper: [0.5, 0.95] };
  const SLAB_WIDTH = 0.05;
  const BASE_SAMPLES = 100;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const smooth = x => x * x * (3 - 2 * x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const cross = (d, q) => d[0] * q[1] - d[1] * q[0];

  const rowPositions = [0.06, 0.33, 0.62, 0.86];
  const rowLengths = [285.6, 292.6, 310.7, 336.3];

  /** Returns a point of the schematic canopy surface in canopy coordinates. */
  function canopyPoint(u, v, skin = 0) {
    const cell = Math.abs(Math.sin((u + 1) * 3.5 * Math.PI));
    const row = v <= rowPositions[1] ? 0 : v <= rowPositions[2] ? 1 : 2;
    const blend = (v - rowPositions[row]) / (rowPositions[row + 1] - rowPositions[row]);
    const length = (rowLengths[row] + blend * (rowLengths[row + 1] - rowLengths[row])) * 0.021;
    const dx = Math.abs(4.55 * u) - 0.95;
    const dz = 1.75 - 3.5 * v - 0.16 + 0.32 * clamp((v - 0.33) / 0.29, 0, 1);
    const arch = Math.sqrt(Math.max(0.3, length * length - dx * dx - dz * dz)) - 5.83;
    const thickness = (0.28 + 0.32 * cell) * (1 - v ** 2);
    return [4.55 * u, arch + 0.21 * Math.sin(Math.PI * v) + skin * thickness, 1.75 - 3.5 * v];
  }

  /** Describes the PD Horizon 150 line set as a tree of risers, lower lines and upper lines. */
  function horizon150() {
    const groups = {
      A: { label: 'A lines', color: '--line-a' },
      B: { label: 'B lines', color: '--line-b' },
      C: { label: 'C lines', color: '--line-c' },
      D: { label: 'D lines', color: '--line-d' },
      brake: { label: 'Brake lines', color: '--line-brake' },
    };
    const riserX = 0.95;
    const linkZ = 0.16;
    const stems = [];
    const leaves = [];
    for (const side of [-1, 1]) {
      const riser = side < 0 ? 'left' : 'right';
      const prefix = side < 0 ? 'L-' : 'R-';
      for (let i = 0; i < 4; i++) {
        const x = side * riserX + side * (i - 1.5) * 0.06;
        stems.push({ id: prefix + 'AB' + (i + 1), riser, link: 'front', group: 'AB', anchor: [x, linkZ] });
        stems.push({ id: prefix + 'CD' + (i + 1), riser, link: 'rear', group: 'CD', anchor: [x, -linkZ] });
        for (const [row, label] of [...'ABCD'].entries()) {
          leaves.push({
            id: prefix + label + (i + 1), stem: prefix + (row < 2 ? 'AB' : 'CD') + (i + 1), riser,
            group: label, u: side * (2 * i + 1) / 7, v: rowPositions[row],
          });
        }
        leaves.push({ id: prefix + 'UBR' + (i + 1), stem: prefix + 'LBR', riser, group: 'brake', u: side * (7 - i) / 7, v: 1 });
      }
      stems.push({ id: prefix + 'LBR', riser, link: 'rear', group: 'brake', anchor: [side * (riserX + 0.2), -linkZ] });
    }
    return {
      id: 'horizon150', groups, stems, leaves,
      riserPose: { left: [-riserX, -2.85, 0], right: [riserX, -2.85, 0] },
      linkHeight: 0.27, canopyOrigin: [0, 3.25, 0],
    };
  }

  /** Builds the topological model and its geometry for a line set description. */
  function createModel(config) {
    const stems = config.stems.map(stem => ({ ...stem, leaves: [] }));
    const leaves = config.leaves.map(leaf => ({ ...leaf }));
    const stemIndex = new Map(stems.map((stem, i) => [stem.id, i]));
    const leafIndex = new Map(leaves.map((leaf, i) => [leaf.id, i]));
    const strands = { lower: stems, upper: leaves };
    const indexOf = { lower: stemIndex, upper: leafIndex };
    const linkY = config.riserPose.left[1] + config.linkHeight;
    const origin = config.canopyOrigin;
    for (const leaf of leaves) {
      const point = canopyPoint(leaf.u, leaf.v);
      leaf.top = [point[0] + origin[0], point[1] + origin[1], point[2] + origin[2]];
      leaf.stemIndex = stemIndex.get(leaf.stem);
      stems[leaf.stemIndex].leaves.push(leaf.id);
    }
    const yTop = Math.min(...leaves.map(leaf => leaf.top[1])) - 0.2;
    const yAt = t => lerp(linkY, yTop, t);
    const yFork = yAt(T_FORK);
    for (const stem of stems) {
      const tops = stem.leaves.map(id => leaves[leafIndex.get(id)].top);
      const mean = [0, 1, 2].map(k => tops.reduce((sum, top) => sum + top[k], 0) / tops.length);
      const k = (yFork - linkY) / (mean[1] - linkY);
      stem.fork = [lerp(stem.anchor[0], mean[0], k), lerp(stem.anchor[1], mean[2], k)];
    }

    const memberCache = new Map();
    function members(body, zone) {
      const key = body + ':' + zone;
      if (!memberCache.has(key)) {
        const list = [];
        strands[zone].forEach((strand, i) => {
          if (body === 'canopy' || body === 'rig' || strand.riser === body) list.push(i);
        });
        memberCache.set(key, list);
      }
      return memberCache.get(key);
    }
    const isWhole = body => body === 'canopy' || body === 'rig';

    function straight(zone, t) {
      if (zone === 'lower') {
        const f = t / T_FORK;
        return stems.map(stem => [lerp(stem.anchor[0], stem.fork[0], f), lerp(stem.anchor[1], stem.fork[1], f)]);
      }
      const y = yAt(t);
      return leaves.map(leaf => {
        const fork = stems[leaf.stemIndex].fork;
        const k = (y - yFork) / (leaf.top[1] - yFork);
        return [lerp(fork[0], leaf.top[0], k), lerp(fork[1], leaf.top[2], k)];
      });
    }

    function extent(cfg) {
      let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
      for (const p of cfg) {
        minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
        minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]);
      }
      return { center: [(minX + maxX) / 2, (minZ + maxZ) / 2], size: Math.hypot(maxX - minX, maxZ - minZ) };
    }

    const REF = { lower: (ZONES.lower[0] + ZONES.lower[1]) / 2, upper: (ZONES.upper[0] + ZONES.upper[1]) / 2 };
    function canonical(zone, t) {
      return straight(zone, t);
    }

    function zoneOf(id) {
      if (stemIndex.has(id)) return 'lower';
      if (leafIndex.has(id)) return 'upper';
      return null;
    }

    function strand(id) {
      const zone = zoneOf(id);
      return zone ? strands[zone][indexOf[zone].get(id)] : null;
    }

    function initialState(connected = true) {
      return { version: 3, connected, ops: [], offsets: { canopy: [0, 0, 0], rig: [0, 0, 0] } };
    }

    function motionBody(state, object) {
      if (object === 'risers') return 'rig';
      if (state.connected && (object === 'left' || object === 'right')) return 'rig';
      return object;
    }

    function persistOf(op) {
      if (op.kind !== 'twist') return null;
      return op.body === 'canopy' ? 'above' : 'below';
    }

    function opAngle(op) {
      return op.angle ?? op.halfTurns * Math.PI;
    }

    function layoutSlabs(ops) {
      for (const zone of ['lower', 'upper']) {
        const list = ops.filter(op => op.zone === zone);
        if (!list.length) continue;
        const [z0, z1] = ZONES[zone];
        const gap = Math.min(2.4 * SLAB_WIDTH, (z1 - z0) / list.length);
        const width = Math.min(SLAB_WIDTH, gap);
        const centers = list.map(op => clamp(op.t ?? (z0 + z1) / 2, z0 + gap / 2, z1 - gap / 2));
        for (let i = 1; i < centers.length; i++) centers[i] = Math.max(centers[i], centers[i - 1] + gap);
        if (centers.at(-1) > z1 - gap / 2) {
          centers[centers.length - 1] = z1 - gap / 2;
          for (let i = centers.length - 2; i >= 0; i--) centers[i] = Math.min(centers[i], centers[i + 1] - gap);
        }
        list.forEach((op, i) => {
          const half = width * 0.45 * clamp(op.grow ?? 1, 0.02, 1);
          op.center = centers[i];
          op.slab = [centers[i] - half, centers[i] + half];
        });
      }
    }

    function prepare(state, preview) {
      const ops = state.ops.map(op => ({ ...op }));
      if (preview) {
        const op = { ...preview, preview: true };
        if (preview.position === 'first') ops.unshift(op);
        else ops.push(op);
      }
      let afterUpper = false;
      for (const op of ops) {
        op.persist = persistOf(op);
        const fixed = op.kind === 'pass' || (op.kind === 'block' && !op.free) ||
          (op.kind === 'block' && !blockMembers(op.set, 'lower'));
        if (fixed) {
          if (op.kind === 'block' && !op.free) op.zone = blockMembers(op.set, 'lower') && op.zone === 'lower' ? 'lower' : 'upper';
          if (op.kind === 'block' && op.free) op.zone = 'upper';
          if (op.zone === 'upper') afterUpper = true;
          continue;
        }
        op.zone = afterUpper ? 'upper' : 'lower';
        op.t = REF[op.zone];
      }
      layoutSlabs(ops);
      ops.forEach((op, k) => {
        if (op.persist) return;
        const cfg = frameConfig(ops, k, op.zone);
        op.reference = { cfg, ...extent(cfg) };
        op.clusters = op.kind === 'block'
          ? [{ members: blockMembers(op.set, op.zone), sign: 1 }]
          : clustersFor(op, cfg);
      });
      return ops;
    }

    function blockMembers(set, zone) {
      const inside = new Set(set);
      if (zone === 'upper') return leaves.flatMap((leaf, i) => (inside.has(leaf.id) ? [i] : []));
      const list = [];
      let covered = 0;
      stems.forEach((stem, i) => {
        const count = stem.leaves.filter(id => inside.has(id)).length;
        if (count === stem.leaves.length) {
          list.push(i);
          covered += count;
        } else if (count > 0) covered = -Infinity;
      });
      return covered === set.length ? list : null;
    }

    function frameConfig(ops, k, zone) {
      const cfg = canonical(zone, REF[zone]);
      for (let i = ops.length - 1; i > k; i--) if (ops[i].persist === 'below') applyTwist(ops[i], cfg, zone, 1);
      return cfg;
    }

    function progress(op, t) {
      return clamp((t - op.slab[0]) / (op.slab[1] - op.slab[0]), 0, 1);
    }

    function bboxCenter(cfg, list) {
      let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
      for (const i of list) {
        minX = Math.min(minX, cfg[i][0]); maxX = Math.max(maxX, cfg[i][0]);
        minZ = Math.min(minZ, cfg[i][1]); maxZ = Math.max(maxZ, cfg[i][1]);
      }
      return [(minX + maxX) / 2, (minZ + maxZ) / 2];
    }

    function centroid(cfg, list) {
      const c = [0, 0];
      for (const i of list) { c[0] += cfg[i][0]; c[1] += cfg[i][1]; }
      return [c[0] / list.length, c[1] / list.length];
    }

    function nearestOutside(cfg, list, point) {
      const inside = new Set(list);
      let best = Infinity;
      cfg.forEach((p, i) => {
        if (!inside.has(i)) best = Math.min(best, Math.hypot(p[0] - point[0], p[1] - point[1]));
      });
      return best;
    }

    function radius(cfg, list, point) {
      let best = 0;
      for (const i of list) best = Math.max(best, Math.hypot(cfg[i][0] - point[0], cfg[i][1] - point[1]));
      return best;
    }

    function transform(cfg, list, center, angle, scale) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      for (const i of list) {
        const dx = cfg[i][0] - center[0];
        const dz = cfg[i][1] - center[1];
        cfg[i] = [center[0] + scale * (cos * dx - sin * dz), center[1] + scale * (sin * dx + cos * dz)];
      }
    }

    function pinchOf(p) {
      return smooth(clamp(p / 0.25, 0, 1)) - smooth(clamp((p - 0.75) / 0.25, 0, 1));
    }

    function applyTwist(op, cfg, zone, p) {
      const angle = opAngle(op) * smooth(clamp((p - 0.25) / 0.5, 0, 1));
      const pinch = pinchOf(p);
      if (Math.abs(angle) < 1e-12 && pinch < 1e-12) return;
      const list = members(op.body, zone);
      if (isWhole(op.body)) {
        transform(cfg, list, [0, 0], angle, 1 - 0.85 * pinch);
        return;
      }
      const center = bboxCenter(cfg, list);
      const safe = clamp(0.8 * nearestOutside(cfg, list, center) / Math.max(radius(cfg, list, center), 1e-9), 0.05, 1);
      const tight = Math.min(0.35, safe);
      transform(cfg, list, center, angle, (1 - (1 - tight) * pinch) * (1 - (1 - safe) * Math.sin(angle) ** 2));
    }

    function cutLine(op, cfg, zone) {
      if (op.kind === 'flip') {
        const point = bboxCenter(cfg, members(op.body, zone));
        const side = op.body === 'canopy' ? -1 : 1;
        return { point, dir: op.axis === 'x' ? [0, side] : [-side, 0] };
      }
      const index = indexOf[zone];
      const mid = pair => {
        const [a, b] = pair.map(id => cfg[index.get(id)]);
        return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      };
      const from = mid(op.entry);
      const to = mid(op.exit);
      return { point: from, dir: [to[0] - from[0], to[1] - from[1]] };
    }

    function clustersFor(op, cfg) {
      const { point, dir } = cutLine(op, cfg, op.zone);
      const plus = [];
      const minus = [];
      for (const i of members(op.body, op.zone)) {
        const side = cross(dir, [cfg[i][0] - point[0], cfg[i][1] - point[1]]);
        (side > 0 ? plus : minus).push(i);
      }
      return [{ members: plus, sign: 1 }, { members: minus, sign: -1 }];
    }

    function applyPass(op, cfg, zone, s) {
      const morph = smooth(clamp(s / 0.15, 0, 1)) - smooth(clamp((s - 0.85) / 0.15, 0, 1));
      if (morph > 0) {
        const here = extent(cfg);
        const ref = op.reference;
        const scale = here.size / ref.size;
        cfg.forEach((p, i) => {
          const target = [here.center[0] + scale * (ref.cfg[i][0] - ref.center[0]), here.center[1] + scale * (ref.cfg[i][1] - ref.center[1])];
          cfg[i] = [lerp(p[0], target[0], morph), lerp(p[1], target[1], morph)];
        });
      }
      const inner = clamp((s - 0.15) / 0.7, 0, 1);
      const shrink = pinchOf(inner);
      const turn = smooth(clamp((inner - 0.25) / 0.5, 0, 1));
      if (op.kind === 'block') {
        const list = op.clusters[0].members;
        if (list.length < 2) return;
        const center = centroid(cfg, list);
        const scale = Math.min(1, 0.4 * nearestOutside(cfg, list, center) / Math.max(radius(cfg, list, center), 1e-9));
        transform(cfg, list, center, TAU * op.turns * turn, 1 - (1 - scale) * shrink);
        return;
      }
      const { point, dir } = cutLine(op, cfg, zone);
      const length = Math.hypot(dir[0], dir[1]) || 1;
      const bodyList = members(op.body, zone);
      const normal = [-dir[1] / length, dir[0] / length];
      const moves = op.clusters.filter(cluster => cluster.members.length > 1).map(cluster => {
        const middle = centroid(cfg, cluster.members);
        const away = d => cluster.sign * cross(dir, [d[0] - point[0], d[1] - point[1]]) / length;
        const farthest = Math.max(...cluster.members.map(i => away(cfg[i])));
        const shift = Math.max(0, 0.5 * farthest - away(middle));
        const center = [middle[0] + cluster.sign * normal[0] * shift, middle[1] + cluster.sign * normal[1] * shift];
        const toLine = away(center);
        const toOutside = isWhole(op.body) ? Infinity : nearestOutside(cfg, bodyList, center);
        const scale = Math.min(1, 0.4 * Math.min(toLine, toOutside) / Math.max(radius(cfg, cluster.members, center), 1e-9));
        return { cluster, center, scale };
      });
      for (const { cluster, center, scale } of moves) {
        transform(cfg, cluster.members, center, cluster.sign * TAU * op.turns * turn, 1 - (1 - scale) * shrink);
      }
    }

    function inputConfig(ops, zone, t) {
      const cfg = canonical(zone, t);
      for (let i = ops.length - 1; i >= 0; i--) {
        const op = ops[i];
        if (op.persist === 'below' && t < op.slab[1]) applyTwist(op, cfg, zone, 1 - progress(op, t));
      }
      return cfg;
    }

    function configAt(ops, zone, t) {
      const cfg = inputConfig(ops, zone, t);
      for (const op of ops) {
        if (!op.persist && t > op.slab[0] && t < op.slab[1] && op.zone === zone) applyPass(op, cfg, zone, progress(op, t));
      }
      for (const op of ops) {
        if (op.persist === 'above' && op.slab[0] < t) applyTwist(op, cfg, zone, progress(op, t));
      }
      return cfg;
    }

    function samplesFor(op) {
      if (op.kind === 'twist') return 8 + 12 * Math.ceil(Math.abs(opAngle(op)) / Math.PI);
      return 16 + 60 * Math.abs(op.turns);
    }

    function sampleTimes(ops, zone) {
      const [start, end] = zone === 'lower' ? [0, T_FORK] : [T_FORK, 1];
      const times = [];
      const count = Math.round(BASE_SAMPLES * (end - start));
      for (let i = 0; i <= count; i++) times.push(lerp(start, end, i / count));
      for (const op of ops) {
        if (op.slab[1] < start || op.slab[0] > end) continue;
        const n = samplesFor(op);
        for (let i = 0; i <= n; i++) times.push(clamp(lerp(op.slab[0], op.slab[1], i / n), start, end));
      }
      times.sort((a, b) => a - b);
      return times.filter((t, i) => i === 0 || t - times[i - 1] > 1e-9);
    }

    function shear(state, t) {
      const rig = state.offsets?.rig ?? [0, 0, 0];
      const top = state.offsets?.canopy ?? [0, 0, 0];
      return [lerp(rig[0], top[0], t), lerp(linkY + rig[1], yTop + top[1], t), lerp(rig[2], top[2], t)];
    }

    function canopyYaw(ops) {
      return ops.filter(op => op.persist === 'above').reduce((sum, op) => sum + opAngle(op), 0);
    }

    function rotate2(point, angle) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      return [cos * point[0] - sin * point[1], sin * point[0] + cos * point[1]];
    }

    function mean(cfg, list) {
      return centroid(cfg, list);
    }

    function bodyPoses(state, ops, bottom) {
      const base = shear(state, 0);
      const poses = {};
      for (const riser of ['left', 'right']) {
        const front = stems.flatMap((stem, i) => stem.riser === riser && stem.link === 'front' ? [i] : []);
        const rear = stems.flatMap((stem, i) => stem.riser === riser && stem.link === 'rear' && stem.group !== 'brake' ? [i] : []);
        const f = mean(bottom, front);
        const r = mean(bottom, rear);
        poses[riser] = {
          position: [(f[0] + r[0]) / 2 + base[0], base[1] - config.linkHeight, (f[1] + r[1]) / 2 + base[2]],
          yaw: Math.atan2(f[1] - r[1], f[0] - r[0]) - Math.PI / 2,
        };
      }
      const l = poses.left.position;
      const r = poses.right.position;
      poses.rig = { position: [(l[0] + r[0]) / 2, l[1], (l[2] + r[2]) / 2], yaw: Math.atan2(r[2] - l[2], r[0] - l[0]) };
      const top = state.offsets?.canopy ?? [0, 0, 0];
      poses.canopy = { position: [origin[0] + top[0], origin[1] + top[1], origin[2] + top[2]], yaw: canopyYaw(ops) };
      return poses;
    }

    /** Computes line paths, body poses and the sampled cross-sections for a state. */
    function evaluate(state, options = {}) {
      const ops = prepare(state, options.preview);
      const result = { ops, lower: new Map(), upper: new Map(), raw: {}, times: {} };
      for (const zone of ['lower', 'upper']) {
        const times = sampleTimes(ops, zone);
        const configs = times.map(t => configAt(ops, zone, zone === 'upper' && t === T_FORK ? t + 1e-6 : t));
        result.times[zone] = times;
        result.raw[zone] = configs;
        strands[zone].forEach((item, i) => {
          result[zone].set(item.id, configs.map((cfg, k) => {
            const s = shear(state, times[k]);
            return [cfg[i][0] + s[0], s[1], cfg[i][1] + s[2]];
          }));
        });
      }
      const yaw = canopyYaw(ops);
      const top = state.offsets?.canopy ?? [0, 0, 0];
      for (const leaf of leaves) {
        const xz = rotate2([leaf.top[0], leaf.top[2]], yaw);
        result.upper.get(leaf.id).push([xz[0] + top[0], leaf.top[1] + top[1], xz[1] + top[2]]);
      }
      result.poses = bodyPoses(state, ops, result.raw.lower[0]);
      result.marks = [];
      let number = 0;
      for (const op of ops) {
        if (op.preview) continue;
        number++;
        const cfg = inputConfig(ops, op.zone, op.center);
        const list = op.kind === 'block' ? op.clusters[0].members : members(op.body, op.zone);
        const minX = Math.min(...list.map(i => cfg[i][0]));
        const s = shear(state, op.center);
        const count = op.kind === 'twist' ? null : Math.abs(op.turns);
        const label = op.kind === 'twist' ? number + ' · ' + Math.abs(op.halfTurns) * 180 + '°' : count > 1 ? number + ' ×' + count : String(number);
        result.marks.push({ label, position: [minX - 0.35 + s[0], s[1], bboxCenter(cfg, list)[1] + s[2]] });
      }
      return result;
    }

    /** Returns the cross-section of every line in one zone at a given height. */
    function sectionAt(state, zone, t) {
      const ops = prepare(state);
      const cfg = configAt(ops, zone, t);
      const s = shear(state, t);
      return { cfg, world: cfg.map(p => [p[0] + s[0], s[1], p[1] + s[2]]) };
    }

    function pairKey(a, b) {
      return a < b ? a + '|' + b : b + '|' + a;
    }

    /** Sums the signed full turns each pair of lines makes around each other, read from the operations. */
    function windings(state) {
      const ops = prepare(state);
      const result = { lower: new Map(), upper: new Map() };
      const add = (zone, list, amount) => {
        for (let a = 0; a < list.length; a++) {
          for (let b = a + 1; b < list.length; b++) {
            const key = pairKey(strands[zone][list[a]].id, strands[zone][list[b]].id);
            result[zone].set(key, (result[zone].get(key) ?? 0) + amount);
          }
        }
      };
      for (const op of ops) {
        if (op.kind === 'twist') add(op.zone, members(op.body, op.zone), (op.persist === 'below' ? -1 : 1) * opAngle(op) / TAU);
        else for (const cluster of op.clusters) add(op.zone, cluster.members, cluster.sign * op.turns);
      }
      for (const zone of ['lower', 'upper']) {
        for (const [key, value] of result[zone]) if (Math.abs(value) < 1e-9) result[zone].delete(key);
      }
      return result;
    }

    /** Measures pair windings and the closest approach of lines directly from sampled geometry. */
    function measure(evaluation, zone) {
      const configs = evaluation.raw[zone];
      const times = evaluation.times[zone];
      const list = strands[zone];
      const turns = new Map();
      let closest = Infinity;
      for (let a = 0; a < list.length; a++) {
        for (let b = a + 1; b < list.length; b++) {
          const sibling = zone === 'upper' && list[a].stem === list[b].stem;
          let total = 0;
          let previous = null;
          for (let k = 0; k < configs.length; k++) {
            const dx = configs[k][b][0] - configs[k][a][0];
            const dz = configs[k][b][1] - configs[k][a][1];
            const distance = Math.hypot(dx, dz);
            if (!sibling || times[k] > ZONES.upper[0]) closest = Math.min(closest, distance);
            const angle = Math.atan2(dz, dx);
            if (previous !== null) {
              let step = angle - previous;
              step -= TAU * Math.round(step / TAU);
              total += step;
            }
            previous = angle;
          }
          turns.set(pairKey(list[a].id, list[b].id), total / TAU);
        }
      }
      return { turns, closest };
    }

    function sameGap(a, b) {
      return a.length === 2 && b.length === 2 && a.every(id => b.includes(id));
    }

    const cascadeKeys = new Set(stems.map(stem => [...stem.leaves].sort().join(',')));

    function leafSet(zone, list) {
      const ids = zone === 'upper' ? list.map(i => leaves[i].id) : list.flatMap(i => stems[i].leaves);
      return ids.sort();
    }

    function riserOfSet(set) {
      const risers = new Set(set.map(id => leaves[leafIndex.get(id)].riser));
      return risers.size === 1 ? [...risers][0] : 'mixed';
    }

    /**
     * Describes what an operation does to the lines, independent of which body moved:
     * each factor is a set of upper lines and its turns in half turns. A twist of the
     * canopy and the same twist of the rig in the opposite direction get equal factors.
     */
    function signature(op) {
      const factors = op.kind === 'block'
        ? [{ set: [...op.set].sort(), value: 2 * op.turns, half: false }]
        : op.kind === 'twist'
        ? [{ set: leafSet(op.zone, members(op.body, op.zone)), value: (op.body === 'canopy' ? 1 : -1) * op.halfTurns, half: op.halfTurns % 2 !== 0 }]
        : op.clusters.map(cluster => ({ set: leafSet(op.zone, cluster.members), value: 2 * cluster.sign * op.turns, half: false }));
      return factors
        .map(factor => ({ ...factor, key: factor.set.join(',') }))
        .filter(factor => factor.set.length > 1 && !cascadeKeys.has(factor.key))
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    }

    function factorsCommute(a, b) {
      const inside = new Set(b.set);
      const shared = a.set.filter(id => inside.has(id)).length;
      if (shared === 0) {
        const ra = riserOfSet(a.set);
        const rb = riserOfSet(b.set);
        return ra !== 'mixed' && rb !== 'mixed' && ra !== rb;
      }
      const aInB = shared === a.set.length;
      const bInA = shared === b.set.length;
      if (aInB && bInA) return true;
      if (aInB) return !b.half;
      if (bInA) return !a.half;
      return false;
    }

    function signaturesCommute(a, b) {
      return a.every(x => b.every(y => factorsCommute(x, y)));
    }

    function sameKeys(a, b) {
      return a.length === b.length && a.every((factor, i) => factor.key === b[i].key);
    }

    function countKey(op) {
      return op.kind === 'twist' ? 'halfTurns' : 'turns';
    }

    function equivalentCount(sig, other, otherSig) {
      if (!sameKeys(sig, otherSig)) return null;
      const unit = otherSig.map(factor => factor.value / other[countKey(other)]);
      const count = sig[0].value / unit[0];
      if (!Number.isInteger(Math.round(count)) || Math.abs(count - Math.round(count)) > 1e-9) return null;
      return sig.every((factor, k) => Math.abs(factor.value - count * unit[k]) < 1e-9) ? Math.round(count) : null;
    }

    function blockFrom(source, factor, value) {
      return {
        kind: 'block', set: [...factor.set], turns: value / 2, free: source.kind !== 'pass' && !(source.kind === 'block' && !source.free),
        zone: source.zone, t: source.t, end: source.end, seq: source.seq,
      };
    }

    function splitInto(source, sig, changedKey, changedValue) {
      return sig.flatMap(factor => {
        const value = factor.key === changedKey ? changedValue : factor.value;
        return value === 0 ? [] : [blockFrom(source, factor, value)];
      });
    }

    /**
     * Moves one factor of the newest operation onto the most recent operation that twists
     * the same lines, when it commutes with everything in between. Operations that lose or
     * change only part of their factors are rewritten as block twists of their line groups.
     */
    function mergeFactor(state, sigs, x) {
      for (const factor of sigs[x]) {
        let best = null;
        for (const step of [-1, 1]) {
          for (let y = x + step; y >= 0 && y < sigs.length; y += step) {
            const match = sigs[y].find(other => other.key === factor.key);
            if (match && (!best || (state.ops[y].seq ?? 0) > (state.ops[best.y].seq ?? 0))) best = { y, match };
            if (!signaturesCommute([factor], sigs[y])) break;
          }
        }
        if (!best) continue;
        const target = state.ops[best.y];
        const source = state.ops[x];
        const total = best.match.value + factor.value;
        let targetOps;
        if (sigs[best.y].length === 1) {
          const key = countKey(target);
          const unit = best.match.value / target[key];
          const count = total / unit;
          if (!Number.isInteger(count)) continue;
          targetOps = count === 0 ? [] : [{ ...target, [key]: count }];
        } else {
          if (sigs[best.y].some(other => other.half) || total % 2 !== 0) continue;
          targetOps = splitInto(target, sigs[best.y], factor.key, total);
        }
        if (sigs[x].some(other => other.half)) continue;
        const sourceOps = splitInto(source, sigs[x], factor.key, 0);
        const next = [];
        state.ops.forEach((op, i) => {
          if (i === x) next.push(...sourceOps);
          else if (i === best.y) next.push(...targetOps);
          else next.push(op);
        });
        state.ops = next;
        return true;
      }
      return false;
    }

    /**
     * Cancels and merges operations that act on the same lines, moving them past
     * operations that provably commute with them. The newest operation is merged into
     * the most recent equivalent one first, so a move is undone by its opposite move.
     * Returns true if the list changed.
     */
    function simplify(state) {
      let changed = false;
      for (let guard = 0; guard < 500; guard++) {
        const ops = prepare(state);
        const sigs = ops.map(signature);
        const empty = sigs.findIndex(sig => sig.length === 0);
        if (empty >= 0) {
          state.ops.splice(empty, 1);
          changed = true;
          continue;
        }
        let acted = false;
        const newest = state.ops.map((op, i) => i).sort((a, b) => (state.ops[b].seq ?? 0) - (state.ops[a].seq ?? 0));
        for (const x of newest) {
          let best = null;
          for (const step of [-1, 1]) {
            for (let y = x + step; y >= 0 && y < sigs.length; y += step) {
              const count = equivalentCount(sigs[x], state.ops[y], sigs[y]);
              if (count !== null && (!best || (state.ops[y].seq ?? 0) > (state.ops[best.y].seq ?? 0))) best = { y, count };
              if (!signaturesCommute(sigs[x], sigs[y])) break;
            }
          }
          if (best) {
            const kept = state.ops[best.y];
            const key = countKey(kept);
            kept[key] += best.count;
            state.ops.splice(x, 1);
            if (kept[key] === 0) state.ops.splice(state.ops.indexOf(kept), 1);
            acted = true;
            break;
          }
          if (mergeFactor(state, sigs, x)) {
            acted = true;
            break;
          }
        }
        if (!acted) break;
        changed = true;
      }
      return changed;
    }

    function insertIndex(ops, op) {
      const order = op.zone === 'lower' ? 0 : 1;
      let index = 0;
      while (index < ops.length) {
        const other = ops[index];
        if (other.end === 'top') break;
        if (other.end === 'bottom') {
          index++;
          continue;
        }
        const otherOrder = other.zone === 'lower' ? 0 : 1;
        if (otherOrder > order) break;
        if (otherOrder === order) {
          const otherT = other.t ?? 0;
          if (otherT > op.t || (otherT === op.t && op.body !== 'canopy')) break;
        }
        index++;
      }
      return index;
    }

    function stamp(state, op) {
      state.seq = (state.seq ?? state.ops.reduce((max, item) => Math.max(max, item.seq ?? 0), 0)) + 1;
      op.seq = state.seq;
      return op;
    }

    function endOp(state, op) {
      stamp(state, op);
      if (op.body === 'canopy') state.ops.push(op);
      else state.ops.unshift(op);
      return settle(state, op);
    }

    function settle(state, op) {
      simplify(state);
      return state.ops.includes(op) ? { op } : { op: null, simplified: true };
    }

    function endPlacement(body) {
      return body === 'canopy'
        ? { zone: 'upper', t: ZONES.upper[0], position: 'last', end: 'top' }
        : { zone: 'lower', t: ZONES.lower[0], position: 'first', end: 'bottom' };
    }

    /** Returns the operation a twist gesture would add, with a free angle for previews. */
    function twistPreview(state, object, angle) {
      const body = motionBody(state, object);
      return { kind: 'twist', body, angle, halfTurns: 0, ...endPlacement(body) };
    }

    /** Adds a rotation of a body around the vertical axis in half turns. */
    function addTwist(state, object, halfTurns) {
      if (!halfTurns) return {};
      const body = motionBody(state, object);
      const { zone, t, end } = endPlacement(body);
      return endOp(state, { kind: 'twist', body, halfTurns, zone, t, end });
    }

    /** Adds full tumbles of a body around a horizontal axis. */
    function addFlip(state, object, axis, turns) {
      if (!turns) return {};
      const body = motionBody(state, object);
      const { zone, t, end } = endPlacement(body);
      return endOp(state, { kind: 'flip', body, axis, turns, zone, t, end });
    }

    function lineRange(zone) {
      return { min: ZONES[zone][0] + SLAB_WIDTH / 2, max: ZONES[zone][1] - SLAB_WIDTH / 2 };
    }

    /** Checks a pass request and returns an English error message or null. */
    function validatePass(state, request) {
      const body = motionBody(state, request.object);
      const ids = [...request.entry, ...request.exit];
      if (ids.some(id => !id)) return 'Choose two lines for the entry gap and two for the exit gap.';
      const zones = new Set(ids.map(zoneOf));
      if (zones.has(null)) return 'Unknown line.';
      if (zones.size > 1) return 'Use four lower lines or four upper lines.';
      if (request.entry[0] === request.entry[1] || request.exit[0] === request.exit[1]) return 'Each gap needs two different lines.';
      if (sameGap(request.entry, request.exit)) return 'Entry and exit gaps must differ.';
      if (!isWhole(body) && ids.some(id => strand(id).riser !== body)) {
        return 'A single riser can only pass between its own lines.';
      }
      const zone = [...zones][0];
      const range = lineRange(zone);
      if (!(request.t >= range.min && request.t <= range.max)) return 'Choose a height inside the line zone.';
      const op = { kind: 'pass', body, entry: request.entry, exit: request.exit, zone, t: request.t, turns: 1 };
      const cfg = canonical(zone, REF[zone]);
      const { point, dir } = cutLine(op, cfg, zone);
      const length = Math.hypot(dir[0], dir[1]);
      const index = indexOf[zone];
      const gaps = [request.entry, request.exit].map(pair => {
        const [a, b] = pair.map(id => cfg[index.get(id)]);
        return Math.hypot(a[0] - b[0], a[1] - b[1]);
      });
      const tolerance = 0.2 * Math.min(...gaps);
      if (length < tolerance) return 'The entry and exit gaps are at the same place.';
      const offLine = ids.map(id => {
        const p = cfg[index.get(id)];
        return Math.abs(cross(dir, [p[0] - point[0], p[1] - point[1]])) / length;
      });
      if (offLine.every(distance => distance < tolerance)) {
        return 'Entry and exit gaps lie on one line. Choose an exit gap on another side of the bundle.';
      }
      const trial = { ...state, ops: [...state.ops] };
      trial.ops.splice(insertIndex(trial.ops, op), 0, op);
      const evaluation = evaluate(trial);
      if (Math.min(measure(evaluation, 'lower').closest, measure(evaluation, 'upper').closest) < 1e-4) {
        return 'This pass cannot be drawn safely in the current state yet.';
      }
      return null;
    }

    /** Adds a pass of a body through an entry gap and out of an exit gap, then simplifies the list. */
    function addPass(state, request) {
      const error = validatePass(state, request);
      if (error) return { error };
      const body = motionBody(state, request.object);
      const op = {
        kind: 'pass', body, entry: [...request.entry], exit: [...request.exit],
        zone: zoneOf(request.entry[0]), t: request.t, turns: 1,
      };
      stamp(state, op);
      state.ops.splice(insertIndex(state.ops, op), 0, op);
      return settle(state, op);
    }

    /** Returns the cut through the bundle that a pass request would use, in world coordinates. */
    function passCut(state, request) {
      const zone = zoneOf(request.entry[0]);
      if (!zone || [...request.entry, ...request.exit].some(id => zoneOf(id) !== zone)) return null;
      const body = motionBody(state, request.object);
      const op = { kind: 'pass', body, entry: request.entry, exit: request.exit, zone, t: request.t, turns: 1 };
      const trial = { ...state, ops: [...state.ops] };
      trial.ops.splice(insertIndex(trial.ops, op), 0, op);
      const ops = prepare(trial);
      const placed = ops.find(item => item.kind === 'pass' && item.t === op.t && sameGap(item.entry, op.entry) && sameGap(item.exit, op.exit));
      const cfg = inputConfig(ops, zone, placed.center);
      for (const item of ops) if (item.persist === 'above' && item.slab[0] < placed.center) applyTwist(item, cfg, zone, 1);
      const { point, dir } = cutLine(op, cfg, zone);
      const s = shear(state, placed.center);
      const from = [point[0] - dir[0] * 0.35, point[1] - dir[1] * 0.35];
      const to = [point[0] + dir[0] * 1.35, point[1] + dir[1] * 1.35];
      return [from, to].map(p => [p[0] + s[0], s[1], p[1] + s[2]]);
    }

    function describe(op) {
      const names = { canopy: 'Canopy', rig: 'Rig', left: 'Left riser', right: 'Right riser' };
      const name = names[op.body] ?? op.body;
      const other = op.body === 'canopy' ? 'rig' : op.body === 'rig' ? 'canopy' : null;
      if (op.kind === 'twist') {
        const way = turn => (turn > 0 ? 'clockwise' : 'counterclockwise');
        const text = name + ' twist ' + way(op.halfTurns) + ' ' + Math.abs(op.halfTurns) * 180 + '°';
        return other ? text + ' (= ' + other + ' ' + way(-op.halfTurns) + ')' : text;
      }
      if (op.kind === 'flip') {
        const way = turn => (op.axis === 'x' ? (turn > 0 ? 'forward' : 'back') : (turn > 0 ? 'left' : 'right'));
        const text = name + ' ' + (op.axis === 'x' ? 'flip ' : 'roll ') + way(op.turns) + ' ' + Math.abs(op.turns) * 360 + '°';
        return other ? text + ' (= ' + other + ' ' + way(-op.turns) + ')' : text;
      }
      if (op.kind === 'block') {
        const set = new Set(op.set);
        const of = filter => leaves.filter(filter).map(leaf => leaf.id);
        const same = list => list.length === set.size && list.every(id => set.has(id));
        const undoer = same(of(leaf => leaf.riser === 'left')) ? ['Left block', 'left riser']
          : same(of(leaf => leaf.riser === 'right')) ? ['Right block', 'right riser']
          : same(of(() => true)) ? ['All lines', 'rig']
          : [op.set.length + ' lines (' + [...op.set].sort()[0] + '…)', null];
        const way = op.turns > 0 ? 'clockwise' : 'counterclockwise';
        const text = undoer[0] + ' twist ' + Math.abs(op.turns) * 360 + '°';
        return undoer[1] ? text + ' (undo: ' + undoer[1] + ' ' + way + ')' : text + ' ' + way;
      }
      const [from, to] = op.turns > 0 ? [op.entry, op.exit] : [op.exit, op.entry];
      return name + ' through ' + from.join('|') + ' → ' + to.join('|') + (Math.abs(op.turns) > 1 ? ' ×' + Math.abs(op.turns) : '');
    }

    /** Checks that a saved state uses only known lines and well formed operations. */
    function validState(saved) {
      if (!saved || saved.version !== 3 || typeof saved.connected !== 'boolean' || !Array.isArray(saved.ops)) return false;
      const bodies = ['canopy', 'rig', 'left', 'right'];
      const offsets = saved.offsets ?? {};
      if (!['canopy', 'rig'].every(key => Array.isArray(offsets[key]) && offsets[key].length === 3 && offsets[key].every(Number.isFinite))) return false;
      return saved.ops.every(op => (op.kind === 'block' || bodies.includes(op.body)) && ['lower', 'upper'].includes(op.zone) && Number.isFinite(op.t) && (
        (op.kind === 'twist' && Number.isInteger(op.halfTurns) && op.halfTurns !== 0) ||
        (op.kind === 'flip' && ['x', 'z'].includes(op.axis) && Number.isInteger(op.turns) && op.turns !== 0) ||
        (op.kind === 'block' && Number.isInteger(op.turns) && op.turns !== 0 && Array.isArray(op.set) && op.set.length > 1 &&
          op.set.every(id => zoneOf(id) === 'upper')) ||
        (op.kind === 'pass' && Number.isInteger(op.turns) && op.turns !== 0 && [...op.entry, ...op.exit].length === 4 &&
          [...op.entry, ...op.exit].every(id => zoneOf(id) === op.zone))));
    }

    return {
      config, stems, leaves, groups: config.groups, zones: ZONES, forkT: T_FORK,
      canopyPoint, initialState, motionBody, zoneOf, strand, lineRange, twistPreview,
      addTwist, addFlip, addPass, validatePass, passCut, evaluate, sectionAt, windings, measure, describe, validState,
      simplify,
    };
  }

  const api = { TAU, canopyPoint, horizon150, createModel };
  global.UntanglerTopology = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
