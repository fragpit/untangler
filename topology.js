(function (global) {
  'use strict';

  const TAU = Math.PI * 2;
  const T_FORK = 0.45;
  const ZONES = { lower: [0.03, 0.42], upper: [0.5, 0.95] };
  const SLAB_WIDTH = 0.05;
  const MAX_SLAB = 0.25;
  const BASE_SAMPLES = 100;
  const DIVISION_SAMPLES = 12;
  const ARROW_MARGIN = 4;
  const ARC_MARGIN = { whole: 1.6, riser: 0.6 };
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const smooth = x => x * x * (3 - 2 * x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const cross = (d, q) => d[0] * q[1] - d[1] * q[0];

  function seededRandom(seed) {
    let value = seed >>> 0;
    return () => {
      value = (value + 0x6d2b79f5) >>> 0;
      let mixed = Math.imul(value ^ (value >>> 15), 1 | value);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
  }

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
      brake: { label: 'Brake lines', color: '--line-brake', control: true },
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
      stems.push({ id: prefix + 'LBR', riser, link: 'rear', group: 'brake', anchor: [side * riserX, -linkZ - 0.09], forkBack: 0.5, bend: 3 });
    }
    function mirroredPairs(zone) {
      const front = zone === 'lower' ? 'AB' : 'A';
      const rear = zone === 'lower' ? 'CD' : 'D';
      const pairs = [[['L-' + front + '1', 'R-' + front + '1'], ['L-' + rear + '1', 'R-' + rear + '1']]];
      for (const side of ['L-', 'R-']) {
        for (let i = 1; i < 4; i++) {
          pairs.push([[side + front + i, side + front + (i + 1)], [side + rear + i, side + rear + (i + 1)]]);
        }
      }
      return pairs;
    }
    return {
      id: 'horizon150', groups, stems, leaves, mirroredPairs,
      lowerGroups: { AB: 'Lower A/B lines', CD: 'Lower C/D lines', brake: 'Lower brake lines' },
      meta: {
        maker: 'Performance Designs', type: '7-cell canopy', name: 'PD Horizon 150', shape: 'wing',
        chart: {
          label: 'PD line trim chart', local: 'docs/PD_Horizon_120-150_Line_Trim_Chart.pdf',
          href: 'https://www.performancedesigns.com/_files/ugd/cc1125_46d956948a8942698bde8dc2b34f066c.pdf',
        },
        note: 'Training model based on the HZ-150 line trim chart. Canopy shape and cascade junction heights are schematic.',
      },
      harness: 'skydive', riserPose: { left: [-riserX, -2.85, 0], right: [riserX, -2.85, 0] },
      linkHeight: 0.27, canopyOrigin: [0, 3.25, 0], canopyScale: 1.6, canopyChord: 1.36, rowSpacing: true,
    };
  }

  /**
   * Describes the Davinci Comma 110 round reserve: 16 skirt lines, one per gore, and a
   * centre line that pulls the apex down, all joined to a single riser. Lengths come from
   * the Comma user manual, in metres scaled by the same factor as the Horizon.
   */
  function davinciComma110() {
    const unit = 3.36;
    const count = 16;
    const lineLength = 6.10 * unit;
    const skirtRadius = 2.3 * unit;
    const skirtHeight = Math.sqrt(lineLength ** 2 - skirtRadius ** 2);
    const apexDrop = 0.6 * unit;
    const ring = 0.12;
    const groups = {
      q1: { label: 'Lines 1-4', color: '--line-a' },
      q2: { label: 'Lines 5-8', color: '--line-b' },
      q3: { label: 'Lines 9-12', color: '--line-c' },
      q4: { label: 'Lines 13-16', color: '--line-d' },
      apex: { label: 'Centre line', color: '--line-brake', centre: true },
    };
    const stems = [];
    const leaves = [];
    const around = (i, radius) => {
      const angle = (i + 0.5) * 2 * Math.PI / count;
      return [-radius * Math.sin(angle), radius * Math.cos(angle)];
    };
    for (let i = 0; i < count; i++) {
      const id = String(i + 1);
      const group = 'q' + (1 + Math.floor(i / 4));
      const [x, z] = around(i, skirtRadius);
      stems.push({ id, riser: 'single', group, anchor: around(i, ring) });
      leaves.push({ id: id + "'", stem: id, riser: 'single', group, local: [x, 0, z], gore: i });
    }
    stems.push({ id: 'C', riser: 'single', group: 'apex', anchor: [0, 0] });
    leaves.push({ id: "C'", stem: 'C', riser: 'single', group: 'apex', local: [0, apexDrop, 0] });
    function mirroredPairs() {
      const pairs = [];
      for (let i = 0; i < count / 2; i++) {
        const near = [String(i + 1), String(((i + 1) % count) + 1)];
        const far = [String(((i + count / 2) % count) + 1), String(((i + count / 2 + 1) % count) + 1)];
        pairs.push([near, far]);
      }
      return pairs;
    }
    return {
      id: 'comma110', groups, stems, leaves, mirroredPairs, singleRiser: true, cascades: false,
      meta: {
        maker: 'Davinci', type: 'Round reserve, 16 gores', name: 'Davinci Comma 110', shape: 'round',
        chart: {
          label: 'Comma manual', local: 'docs/Davinci_Comma_Rescue_Manual.pdf',
          href: 'https://flydavinci.com/site/assets/files/1398/comma_users_manual-191101-eng.pdf',
        },
        note: 'Training model based on the Comma 110 user manual: 16 gores, 6.10 m lines, a pulled down apex and a single riser. Canopy shape is schematic.',
      },
      round: { count, skirtRadius, apexDrop, unit },
      riserPose: { left: [0, -2.85, 0], right: [0, -2.85, 0] },
      linkHeight: 0.27, canopyOrigin: [0, -2.85 + 0.27 + skirtHeight, 0],
    };
  }

  /**
   * Returns a point of a schematic Rogallo half-wing in canopy coordinates: p runs from
   * the nose (0) to the trailing edge (1), q from the keel (0) to the outer edge (1).
   * The fabric between keel and edge billows upward. side is -1 for left, 1 for right.
   */
  function rogalloPoint(shape, p, q, side) {
    const keel = shape.keel.nose.map((value, k) => lerp(value, shape.keel.tail[k], p));
    const edge = shape.edge.nose.map((value, k) => lerp(value, shape.edge.tip[k], p));
    edge[0] *= side;
    const span = Math.hypot(edge[0] - keel[0], edge[2] - keel[2]);
    const point = keel.map((value, k) => lerp(value, edge[k], q));
    point[1] += shape.billow * span * Math.sin(Math.PI * q);
    return point;
  }

  /**
   * Describes the High Adventure Beamer 3 Rogallo reserve: two risers joined by a cord,
   * a bundle of lines on each. Nine middle lines run to the keel, each made of a branch
   * from either riser joined at mid height; nine wing lines per side run to the outer
   * edge, and a brake line per side to the trailing edge. Counts follow the manual and
   * maker specs (18 panels, middle lines 9x2); lengths are schematic.
   */
  function beamer3() {
    const unit = 3.36;
    const count = 9;
    const shape = {
      keel: { nose: [0, 0.1 * unit, 1.6 * unit], tail: [0, 0, -1.8 * unit] },
      edge: { nose: [0.5 * unit, -0.15 * unit, 1.4 * unit], tip: [3.0 * unit, -0.9 * unit, -1.6 * unit] },
      billow: 0.32,
    };
    const groups = {
      middle: { label: 'Middle lines', color: '--line-a' },
      wing: { label: 'Wing lines', color: '--line-c' },
      brake: { label: 'Brake lines', color: '--line-brake', control: true },
    };
    const riserX = 0.95;
    const stems = [];
    const leaves = [];
    for (let i = 0; i < count; i++) {
      const n = i + 1;
      const z = 0.12 - 0.03 * i;
      for (const side of [-1, 1]) {
        const riser = side < 0 ? 'left' : 'right';
        const prefix = side < 0 ? 'L-' : 'R-';
        stems.push({ id: prefix + 'M' + n, riser, group: 'middle', anchor: [side * (riserX - 0.05), -z] });
        stems.push({ id: prefix + 'W' + n, riser, group: 'wing', anchor: [side * (riserX + 0.05), z] });
        leaves.push({ id: (side < 0 ? 'LW' : 'RW') + n, stem: prefix + 'W' + n, riser, group: 'wing', local: rogalloPoint(shape, i / (count - 1), 1, side) });
      }
      leaves.push({ id: 'M' + n, stems: ['L-M' + n, 'R-M' + n], riser: 'both', group: 'middle', local: rogalloPoint(shape, 1 - i / (count - 1), 0, 1) });
    }
    for (const side of [-1, 1]) {
      const prefix = side < 0 ? 'L-' : 'R-';
      const riser = side < 0 ? 'left' : 'right';
      stems.push({ id: prefix + 'B', riser, group: 'brake', anchor: [side * riserX, -0.22] });
      leaves.push({ id: (side < 0 ? 'LB' : 'RB'), stem: prefix + 'B', riser, group: 'brake', local: rogalloPoint(shape, 1, 0.62, side) });
    }
    function mirroredPairs(zone) {
      const pairs = [];
      for (let n = 1; n < count; n++) {
        pairs.push(zone === 'lower'
          ? [['L-W' + n, 'L-W' + (n + 1)], ['R-W' + n, 'R-W' + (n + 1)]]
          : [['LW' + n, 'LW' + (n + 1)], ['RW' + n, 'RW' + (n + 1)]]);
      }
      return pairs;
    }
    return {
      id: 'beamer3', groups, stems, leaves, mirroredPairs, fixedRisers: true, colorLower: true,
      lowerGroups: { middle: 'Lower middle lines', wing: 'Lower wing lines', brake: 'Lower brake lines' },
      meta: {
        maker: 'High Adventure', type: 'Rogallo reserve, 18 panels', name: 'Beamer 3', shape: 'rogallo',
        chart: {
          label: 'Beamer 3 manual', local: 'docs/Beamer_3_manual_en.pdf',
          href: 'https://beamer.highadventure.ch/downloads/paragliding-reserve-parachutes/high-adventure-beamer-3-owners-manual.pdf',
        },
        note: 'Training model based on the Beamer 3 manual: two risers joined by a cord, middle lines 9x2 joining above the risers, 9 wing lines and a brake line per side. Lengths and canopy shape are schematic.',
      },
      rogallo: shape,
      riserPose: { left: [-riserX, -2.85, 0], right: [riserX, -2.85, 0] },
      linkHeight: 0.27, canopyOrigin: [0, -2.85 + 0.27 + 4.6 * unit, 0],
    };
  }

  /**
   * Returns a point of a paraglider wing in canopy coordinates. The wing is described by its
   * flat planform from the line plan: px runs from the leading edge to the trailing edge and
   * py from the centre rib towards the tip, both in plan points. The flat span is bent into
   * a circular arc; lift moves the point along the surface normal, in metres.
   */
  function wingPoint(shape, px, py, side, lift = 0) {
    const d = Math.min(py, shape.tip.y) * shape.scale;
    const angle = d / shape.radius;
    const radius = shape.radius + lift;
    return [
      side * radius * Math.sin(angle) * shape.unit,
      (radius * Math.cos(angle) - shape.radius) * shape.unit,
      (shape.chordRef - px) * shape.scale * shape.unit,
    ];
  }

  /** Returns the leading and trailing edge of a paraglider planform at a plan position. */
  function wingChord(shape, py) {
    const ribs = [...shape.ribs, shape.tip];
    const y = clamp(py, 0, shape.tip.y);
    let k = 1;
    while (k < ribs.length - 1 && ribs[k].y < y) k++;
    const f = (y - ribs[k - 1].y) / (ribs[k].y - ribs[k - 1].y);
    return { le: lerp(ribs[k - 1].le, ribs[k].le, f), te: lerp(ribs[k - 1].te, ribs[k].te, f) };
  }

  /**
   * Describes the U-Turn Blackout Plus 18 acro paraglider from the Linecode-Info plan in its
   * manual. Each riser carries three main lines per row A-D, a stabilo line and a main brake
   * line. Every A-D main line forks into two middle lines, each middle line into two top
   * lines; the brake line forks three times. Upper lines are the lines that start at the first
   * fork, and their own forks near the canopy are drawn as part of them. Attachment points
   * follow the plan; the arc, the profile and the forks are schematic. The swept tips put the
   * outer B attachments behind mid chord, so the forks are moved towards the line of their row
   * at the centre: a canopy roll then splits the front rows from the rear rows the same way at
   * any height. The stabilo is the last section past rib 25, thinning out along the arc, with
   * its lines on the edge of the flat plan.
   */
  function blackoutPlus18() {
    const unit = 3.36;
    const ribYs = [122.5, 152.4, 182.2, 211.9, 241.5, 270.8, 300.0, 328.9, 357.3, 385.4, 413.0, 440.3, 467.2,
      493.7, 519.6, 545.0, 569.8, 594.0, 617.4, 640.0, 661.6, 682.1, 701.1, 718.5, 733.6];
    const ribLe = [113.4, 113.4, 113.5, 114.3, 115.3, 116.6, 118.1, 119.9, 122.0, 124.5, 127.3, 130.4, 134.0,
      138.3, 143.4, 149.2, 155.7, 163.2, 171.3, 180.3, 190.2, 201.2, 213.5, 227.3, 242.8];
    const ribTe = [384.5, 384.5, 384.0, 383.3, 382.3, 381.3, 380.0, 378.4, 376.7, 374.8, 372.6, 370.2, 367.6,
      364.7, 361.6, 358.3, 354.7, 350.9, 346.8, 342.6, 338.2, 333.7, 329.3, 324.9, 320.9];
    const centre = ribYs[0];
    const scale = 2.232 / (ribTe[0] - ribLe[0]);
    const shape = {
      unit, scale, radius: 4.8, chordRef: 238,
      ribs: ribYs.map((y, i) => ({ y: y - centre, le: ribLe[i], te: ribTe[i] })),
      tip: { y: 746 - centre, le: 256, te: 317 },
    };
    const rib = n => ribYs[n - 1] - centre;
    const tops = {
      A: [[137.9, 2], [137.5, 3], [140.6, 6], [141.8, 7], [147.5, 10], [150.4, 11], [157.2, 14], [161.7, 15], [181.3, 18], [187.6, 19], [204.1, 21], [213.1, 22]],
      B: [[197.1, 2], [197.3, 3], [202.0, 6], [203.7, 7], [207.2, 10], [208.0, 11], [209.9, 14], [213.9, 15], [224.5, 18], [230.3, 19], [240.1, 21], [246.4, 22]],
      C: [[269.8, 2], [269.4, 3], [266.1, 6], [267.2, 7], [265.4, 10], [265.7, 11], [262.4, 14], [266.8, 15], [267.5, 18], [271.0, 19], [274.8, 21], [275.7, 22]],
      D: [[338.0, 2], [337.5, 3], [328.4, 6], [329.6, 7], [325.3, 10], [322.6, 11], [316.9, 14], [314.9, 15], [310.9, 18], [309.5, 19], [307.2, 21], [305.9, 22]],
    };
    const stabilo = [[240.1, rib(24)], [259.5, rib(24)], [281.5, rib(24)], [303.9, rib(24)], [260.1, 746 - centre], [283.1, 746 - centre], [309.8, 746 - centre]];
    const brakeTops = [[384.2, 167.3], [383.3, 211.9], [381.8, 256.2], [380.0, 300.0], [377.6, 343.1], [374.8, 385.4], [371.4, 426.7], [367.6, 467.2],
      [363.2, 506.7], [358.3, 545.0], [352.8, 581.9], [346.8, 617.4], [340.2, 651.7], [333.7, 682.1], [327.1, 709.8], [320.9, 733.6]];
    const riserX = 0.95;
    const links = { A: 0.24, B: 0.08, C: -0.08, D: -0.24 };
    const linkY = -2.85 + 0.27;
    const bridle = 6.074 * unit;
    const riserLocal = side => [side * riserX, -bridle, 0];
    const meanOf = points => [0, 1, 2].map(k => points.reduce((sum, p) => sum + p[k], 0) / points.length);
    const below = (points, side, metres) => {
      const mean = meanOf(points);
      const riser = riserLocal(side);
      const f = metres * unit / Math.hypot(...mean.map((value, k) => value - riser[k]));
      return mean.map((value, k) => lerp(value, riser[k], f));
    };
    const surface = (px, py, side) => wingPoint(shape, px, py, side);
    const rowZ = Object.fromEntries(Object.entries(tops).map(([row, list]) => [row, (shape.chordRef - (list[0][0] + list[1][0]) / 2) * scale * unit]));
    const toRow = (point, row) => [point[0], point[1], lerp(point[2], rowZ[row] * (point[1] + bridle) / bridle, 0.75)];
    const groups = {
      A: { label: 'A lines', color: '--line-a' },
      B: { label: 'B lines', color: '--line-b' },
      C: { label: 'C lines', color: '--line-c' },
      D: { label: 'D lines', color: '--line-d' },
      stabilo: { label: 'Stabilo lines', color: '--line-stabilo', control: true },
      brake: { label: 'Brake lines', color: '--line-brake', control: true },
    };
    const stems = [];
    const leaves = [];
    for (const side of [-1, 1]) {
      const riser = side < 0 ? 'left' : 'right';
      const prefix = side < 0 ? 'L-' : 'R-';
      for (const row of 'ABCD') {
        for (let i = 0; i < 3; i++) {
          stems.push({ id: prefix + row + (i + 1), riser, group: row, anchor: [side * (riserX + (i - 1) * 0.05), links[row]] });
          for (let j = 0; j < 2; j++) {
            const m = 2 * i + j + 1;
            const points = tops[row].slice(2 * m - 2, 2 * m).map(([px, n]) => surface(px, rib(n), side));
            const top = toRow(below(points, side, 0.75), row);
            leaves.push({ id: prefix + row + 'm' + m, stem: prefix + row + (i + 1), riser, group: row, local: top, fan: points.map(p => [top, p]) });
          }
        }
      }
      const stPoints = stabilo.map(([px, py]) => surface(px, py, side));
      const stTop = below(stPoints, side, 0.45);
      stems.push({ id: prefix + 'ST', riser, group: 'stabilo', anchor: [side * (riserX + 0.1), links.B] });
      leaves.push({ id: prefix + 'STt', stem: prefix + 'ST', riser, group: 'stabilo', local: stTop, fan: stPoints.map(p => [stTop, p]) });
      stems.push({ id: prefix + 'BR', riser, group: 'brake', anchor: [side * riserX, links.D - 0.09], forkBack: 0.5, bend: 3 });
      for (let l = 0; l < 4; l++) {
        const fan = [];
        const forks = [0, 1].map(k => {
          const points = brakeTops.slice(4 * l + 2 * k, 4 * l + 2 * k + 2).map(([px, py]) => surface(px, py - centre, side));
          const fork = below(points, side, 0.5);
          fan.push(...points.map(p => [fork, p]));
          return fork;
        });
        const top = below(forks, side, 0.4);
        fan.push(...forks.map(fork => [top, fork]));
        leaves.push({ id: prefix + 'BrL' + (l + 1), stem: prefix + 'BR', riser, group: 'brake', local: top, fan });
      }
    }
    function mirroredPairs(zone) {
      const [front, rear, count] = zone === 'lower' ? ['A', 'D', 3] : ['Am', 'Dm', 6];
      const pairs = [[['L-' + front + '1', 'R-' + front + '1'], ['L-' + rear + '1', 'R-' + rear + '1']]];
      for (const side of ['L-', 'R-']) {
        for (let i = 1; i < count; i++) pairs.push([[side + front + i, side + front + (i + 1)], [side + rear + i, side + rear + (i + 1)]]);
      }
      return pairs;
    }
    return {
      id: 'blackoutPlus18', groups, stems, leaves, mirroredPairs, colorLower: true,
      lowerGroups: { A: 'Lower A lines', B: 'Lower B lines', C: 'Lower C lines', D: 'Lower D lines', stabilo: 'Stabilo line', brake: 'Main brake lines' },
      meta: {
        maker: 'U-Turn', type: 'Acro paraglider, 50 cells', name: 'U-Turn Blackout Plus 18', shape: 'paraglider',
        chart: {
          label: 'Blackout Plus manual', local: 'docs/U-Turn_Blackout_Plus_manual.pdf',
          href: 'https://u-turn.de/wp-content/uploads/2025/01/U-Turn-BLACKOUT-plus-manual-rev-1.2.pdf',
        },
        note: 'Training model based on the Linecode-Info plan of the Blackout Plus manual: four risers, 12 main lines, a stabilo line and a main brake line per side. Upper lines start at the first fork; their own forks near the canopy are drawn with them. Arc, profile and fork heights are schematic.',
      },
      paraglider: shape, riserLinks: Object.values(links), harness: 'paraglider',
      riserPose: { left: [-riserX, -2.85, 0], right: [riserX, -2.85, 0] },
      linkHeight: 0.27, canopyOrigin: [0, linkY + bridle, 0],
    };
  }

  /** Lists the line sets the editor can load, the first one is the default. */
  const canopies = [
    { id: 'horizon150', label: 'PD Horizon 150', build: horizon150 },
    { id: 'comma110', label: 'Davinci Comma 110', build: davinciComma110 },
    { id: 'beamer3', label: 'Beamer 3', build: beamer3 },
    { id: 'blackoutPlus18', label: 'U-Turn Blackout Plus 18', build: blackoutPlus18 },
  ];

  /** Builds the topological model and its geometry for a line set description. */
  function createModel(config) {
    const stems = config.stems.map(stem => ({ ...stem, leaves: [] }));
    const leaves = config.leaves.map(leaf => ({ ...leaf }));
    const stemIndex = new Map(stems.map((stem, i) => [stem.id, i]));
    const leafIndex = new Map(leaves.map((leaf, i) => [leaf.id, i]));
    const strands = { lower: stems, upper: leaves };
    const indexOf = { lower: stemIndex, upper: leafIndex };
    const linkY = config.riserPose.left[1] + config.linkHeight;
    const size = config.canopyScale ?? 1;
    const base = config.canopyOrigin;
    const origin = [base[0], linkY + (base[1] - linkY) * size, base[2]];
    const spacing = config.rowSpacing ? config.chordScale ?? 1 : 1;
    const chord = size * (config.canopyChord ?? 1);
    const canopyFrame = { origin, scale: [size, size, chord * spacing] };
    for (const leaf of leaves) {
      const point = leaf.local ?? canopyPoint(leaf.u, leaf.v);
      const place = local => local.map((value, k) => value * canopyFrame.scale[k] + origin[k]);
      leaf.top = place(point);
      leaf.referenceTop = [leaf.top[0], leaf.top[1], origin[2] + point[2] * chord];
      leaf.fan = (leaf.fan ?? []).map(segment => segment.map(place));
      leaf.stemIds = leaf.stems ?? [leaf.stem];
      leaf.stem = leaf.stemIds[0];
      leaf.stemIndexes = leaf.stemIds.map(id => stemIndex.get(id));
      leaf.stemIndex = leaf.stemIndexes[0];
      for (const i of leaf.stemIndexes) stems[i].leaves.push(leaf.id);
    }
    const yTop = Math.min(...leaves.map(leaf => leaf.top[1])) - 0.2;
    const yAt = t => lerp(linkY, yTop, t);
    const yFork = yAt(T_FORK);
    for (const stem of stems) {
      const tops = stem.leaves.map(id => leaves[leafIndex.get(id)].referenceTop);
      const mean = [0, 1, 2].map(k => tops.reduce((sum, top) => sum + top[k], 0) / tops.length);
      const k = (yFork - linkY) / (mean[1] - linkY);
      stem.fork = [lerp(stem.anchor[0], mean[0], k), lerp(stem.anchor[1], mean[2], k)];
      if (stem.forkBack) stem.fork[1] = lerp(stem.fork[1], mean[2], stem.forkBack);
    }
    for (const leaf of leaves) {
      if (leaf.stemIndexes.length < 2) continue;
      const junction = [0, 1].map(k => leaf.stemIndexes.reduce((sum, i) => sum + stems[i].fork[k], 0) / leaf.stemIndexes.length);
      for (const i of leaf.stemIndexes) stems[i].fork = junction;
    }
    const merges = leaves.some(leaf => leaf.stemIndexes.length > 1);
    const paths = [];
    for (const stem of stems) stem.paths = [];
    leaves.forEach((leaf, li) => {
      leaf.paths = leaf.stemIndexes.map(si => {
        const id = leaf.stemIndexes.length > 1 ? leaf.id + '/' + stems[si].id : leaf.id;
        paths.push({ id, stem: si, leaf: li, riser: stems[si].riser });
        stems[si].paths.push(id);
        return id;
      });
    });
    const pathIndex = new Map(paths.map((path, i) => [path.id, i]));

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
    const controlGroups = new Set(Object.entries(config.groups).filter(([, group]) => group.control).map(([key]) => key));
    const loadBearing = (zone, list) => {
      const rows = list.filter(i => !controlGroups.has(strands[zone][i].group));
      return rows.length ? rows : list;
    };

    function straight(zone, t) {
      if (zone === 'lower') {
        const f = t / T_FORK;
        return stems.map(stem => {
          const g = stem.bend ? 1 - (1 - f) ** stem.bend : f;
          return [lerp(stem.anchor[0], stem.fork[0], g), lerp(stem.anchor[1], stem.fork[1], g)];
        });
      }
      const y = yAt(t);
      return leaves.map(leaf => {
        const fork = stems[leaf.stemIndex].fork;
        const top = leaf.referenceTop;
        const k = (y - yFork) / (top[1] - yFork);
        return [lerp(fork[0], top[0], k), lerp(fork[1], top[2], k)];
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
      return { version: 3, connected: config.singleRiser || config.fixedRisers ? true : connected, ops: [], offsets: { canopy: [0, 0, 0], rig: [0, 0, 0] } };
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
        const width = Math.min(MAX_SLAB, (z1 - z0) / list.length);
        const gap = width;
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
        const fits = zone => op.kind !== 'block' || blockMembers(op.set, zone) !== null;
        const fixed = op.kind === 'pass' || (op.kind === 'block' && !op.free) || !fits('lower');
        if (fixed) {
          if (op.kind === 'block' && !op.free) op.zone = fits(op.zone) ? op.zone : op.zone === 'lower' ? 'upper' : 'lower';
          if (op.kind === 'block' && op.free) op.zone = 'upper';
          if (op.zone === 'upper') afterUpper = true;
          continue;
        }
        if (merges && op.kind !== 'block') op.zone = op.body === 'canopy' ? 'upper' : 'lower';
        else op.zone = afterUpper && fits('upper') ? 'upper' : 'lower';
        if (op.zone === 'upper') afterUpper = true;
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
      const list = [];
      let covered = 0;
      strands[zone].forEach((strand, i) => {
        const count = strand.paths.filter(id => inside.has(id)).length;
        if (count === strand.paths.length) {
          list.push(i);
          covered += count;
        } else if (count > 0) covered = -Infinity;
      });
      return covered === set.length ? list : null;
    }

    function frameConfig(ops, k, zone, t = REF[zone]) {
      const cfg = canonical(zone, t);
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
      return smooth(clamp(p / 0.15, 0, 1)) - smooth(clamp((p - 0.85) / 0.15, 0, 1));
    }

    function applyTwist(op, cfg, zone, p) {
      const angle = opAngle(op) * smooth(clamp((p - 0.15) / 0.7, 0, 1));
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

    function hull(points) {
      const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      if (sorted.length < 3) return sorted;
      const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
      const half = list => {
        const out = [];
        for (const p of list) {
          while (out.length >= 2 && turn(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
          out.push(p);
        }
        out.pop();
        return out;
      };
      return [...half(sorted), ...half([...sorted].reverse())];
    }

    /** Finds a straight cut with the first group of points on its left, or null if none exists. */
    function separatingLine(cfg, plus, minus) {
      const a = plus.map(i => cfg[i]);
      const b = minus.map(i => cfg[i]);
      const normals = [];
      for (const points of [a, b]) {
        const h = hull(points);
        for (let k = 0; k < h.length; k++) {
          const p = h[k];
          const q = h[(k + 1) % h.length];
          normals.push([-(q[1] - p[1]), q[0] - p[0]]);
        }
      }
      const ca = centroid(cfg, plus);
      const cb = centroid(cfg, minus);
      normals.push([ca[0] - cb[0], ca[1] - cb[1]]);
      let best = null;
      for (const raw of normals) {
        const length = Math.hypot(raw[0], raw[1]);
        if (length < 1e-12) continue;
        for (const sign of [1, -1]) {
          const n = [sign * raw[0] / length, sign * raw[1] / length];
          const minA = Math.min(...a.map(p => p[0] * n[0] + p[1] * n[1]));
          const maxB = Math.max(...b.map(p => p[0] * n[0] + p[1] * n[1]));
          const gap = minA - maxB;
          if (!best || gap > best.gap) best = { n, gap, middle: (minA + maxB) / 2 };
        }
      }
      if (!best || best.gap <= 1e-9) return null;
      const shift = ca[0] * best.n[0] + ca[1] * best.n[1] - best.middle;
      return { point: [ca[0] - best.n[0] * shift, ca[1] - best.n[1] * shift], dir: [best.n[1], -best.n[0]] };
    }

    function splitMembers(op) {
      const index = indexOf[op.zone];
      const chosen = new Set(op.lines.map(id => index.get(id)));
      const body = members(op.body, op.zone);
      return { plus: body.filter(i => chosen.has(i)), minus: body.filter(i => !chosen.has(i)) };
    }

    function cutLine(op, cfg, zone) {
      if (op.mode === 'split') {
        const { plus, minus } = splitMembers(op);
        const line = separatingLine(cfg, plus, minus);
        if (line) return line;
        const ca = centroid(cfg, plus);
        const cb = centroid(cfg, minus);
        const point = [(ca[0] + cb[0]) / 2, (ca[1] + cb[1]) / 2];
        return { point, dir: [ca[1] - cb[1], -(ca[0] - cb[0])] };
      }
      if (op.kind === 'flip') {
        const point = bboxCenter(cfg, loadBearing(zone, members(op.body, zone)));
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

    function gapPoint(cfg, zone, pair) {
      const [a, b] = pair.map(id => cfg[indexOf[zone].get(id)]);
      return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    }

    function sideSign(dir, offset) {
      const length = Math.hypot(dir[0], dir[1]);
      const side = cross(dir, offset);
      if (Math.abs(side) > 1e-9 * Math.max(length, 1)) return Math.sign(side);
      return dir[0] < -1e-9 || (Math.abs(dir[0]) <= 1e-9 && dir[1] < 0) ? -1 : 1;
    }

    /** Returns the bend of a pass through a middle gap, or null when the path is straight. */
    function passBend(op, cfg, zone) {
      if (!op.via) return null;
      const [from, via, to] = [op.entry, op.via, op.exit].map(pair => gapPoint(cfg, zone, pair));
      const u = [via[0] - from[0], via[1] - from[1]];
      const v = [to[0] - via[0], to[1] - via[1]];
      const bend = cross(u, v);
      if (Math.abs(bend) <= 1e-6 * Math.hypot(...u) * Math.hypot(...v)) return null;
      return { from, via, to, u, v, left: bend > 0 };
    }

    function bendSide(bend, point) {
      const offset = [point[0] - bend.via[0], point[1] - bend.via[1]];
      const first = sideSign(bend.u, offset) > 0;
      const second = sideSign(bend.v, offset) > 0;
      return (bend.left ? first && second : first || second) ? 1 : -1;
    }

    function clustersFor(op, cfg) {
      if (op.mode === 'split') {
        const { plus, minus } = splitMembers(op);
        return [{ members: plus, sign: 1 }, { members: minus, sign: -1 }];
      }
      const bend = passBend(op, cfg, op.zone);
      const { point, dir } = cutLine(op, cfg, op.zone);
      const plus = [];
      const minus = [];
      for (const i of members(op.body, op.zone)) {
        const side = bend ? bendSide(bend, cfg[i]) : sideSign(dir, [cfg[i][0] - point[0], cfg[i][1] - point[1]]);
        (side > 0 ? plus : minus).push(i);
      }
      return [{ members: plus, sign: 1 }, { members: minus, sign: -1 }];
    }

    /**
     * Full turns a bundle gets, positive from x to z going up. A body that tumbles or goes
     * through a gap drags its lines behind it, so each bundle winds against its side of the cut.
     */
    function bundleTurns(op, cluster) {
      return op.kind === 'block' ? op.turns : -cluster.sign * op.turns;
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
      if (op.kind === 'block') {
        const shrink = pinchOf(inner);
        const turn = smooth(clamp((inner - 0.15) / 0.7, 0, 1));
        const list = op.clusters[0].members;
        if (list.length < 2) return;
        const center = centroid(cfg, list);
        const scale = Math.min(1, 0.4 * nearestOutside(cfg, list, center) / Math.max(radius(cfg, list, center), 1e-9));
        transform(cfg, list, center, TAU * bundleTurns(op, op.clusters[0]) * turn, 1 - (1 - scale) * shrink);
        return;
      }
      let point;
      let dir;
      let shrink = pinchOf(inner);
      let turn = smooth(clamp((inner - 0.15) / 0.7, 0, 1));
      const slide = slideOut(op, cfg, zone);
      if (slide) {
        const out = smooth(clamp(inner / 0.2, 0, 1)) - smooth(clamp((inner - 0.8) / 0.2, 0, 1));
        for (const i of slide.members) cfg[i] = [cfg[i][0] + slide.shift[0] * out, cfg[i][1] + slide.shift[1] * out];
        const core = clamp((inner - 0.2) / 0.6, 0, 1);
        shrink = pinchOf(core);
        turn = smooth(clamp((core - 0.15) / 0.7, 0, 1));
        ({ point, dir } = slide.line);
      } else ({ point, dir } = cutLine(op, cfg, zone));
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
        transform(cfg, cluster.members, center, TAU * bundleTurns(op, cluster) * turn, 1 - (1 - scale) * shrink);
      }
    }

    /**
     * Plans how the lines inside the bend of a pass slide out through its open side, so
     * that a straight line separates both sides before they turn. The inside of the bend
     * is a convex wedge; moving its lines along the wedge bisector keeps them in it.
     */
    function slideOut(op, cfg, zone) {
      if (op.kind !== 'pass') return null;
      const bend = passBend(op, cfg, zone);
      if (!bend) return null;
      const inside = op.clusters.find(cluster => cluster.sign === (bend.left ? 1 : -1));
      const outside = op.clusters.find(cluster => cluster !== inside);
      if (!inside.members.length || !outside.members.length) return null;
      const unit = d => {
        const length = Math.hypot(d[0], d[1]) || 1;
        return [d[0] / length, d[1] / length];
      };
      const a = unit([bend.from[0] - bend.via[0], bend.from[1] - bend.via[1]]);
      const b = unit([bend.to[0] - bend.via[0], bend.to[1] - bend.via[1]]);
      const w = unit([a[0] + b[0], a[1] + b[1]]);
      const along = i => cfg[i][0] * w[0] + cfg[i][1] * w[1];
      const front = Math.max(...outside.members.map(along));
      const margin = 0.12 * extent(cfg).size;
      const distance = Math.max(0, front + margin - Math.min(...inside.members.map(along)));
      const cut = front + margin / 2;
      return {
        members: inside.members,
        shift: [w[0] * distance, w[1] * distance],
        line: { point: [w[0] * cut, w[1] * cut], dir: [inside.sign * w[1], -inside.sign * w[0]] },
      };
    }

    function inputConfig(ops, zone, t) {
      const cfg = canonical(zone, t);
      for (let i = ops.length - 1; i >= 0; i--) {
        const op = ops[i];
        if (op.persist === 'below' && t < op.slab[1]) applyTwist(op, cfg, zone, 1 - progress(op, t));
      }
      return cfg;
    }

    function displaySection(cfg, t) {
      if (spacing === 1) return cfg;
      const scale = lerp(1, spacing, Math.min(t / T_FORK, 1));
      return cfg.map(([x, z]) => [x, z * scale]);
    }

    function configAt(ops, zone, t) {
      const cfg = inputConfig(ops, zone, t);
      for (const op of ops) {
        if (!op.persist && t > op.slab[0] && t < op.slab[1] && op.zone === zone) applyPass(op, cfg, zone, progress(op, t));
      }
      for (const op of ops) {
        if (op.persist === 'above' && op.slab[0] < t) applyTwist(op, cfg, zone, progress(op, t));
      }
      return displaySection(cfg, t);
    }

    function samplesFor(op) {
      if (op.kind === 'twist') return 16 + 24 * Math.ceil(Math.abs(opAngle(op)) / Math.PI);
      return 24 + 96 * Math.abs(op.turns);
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
      const top = state.offsets?.canopy ?? [0, 0, 0];
      poses.canopy = { position: [origin[0] + top[0], origin[1] + top[1], origin[2] + top[2]], yaw: canopyYaw(ops) };
      if (config.singleRiser) {
        const ring = stems.flatMap((stem, i) => (stem.anchor[0] || stem.anchor[1] ? [i] : []));
        const center = mean(bottom, ring);
        const first = ring[0];
        const yaw = Math.atan2(bottom[first][1] - center[1], bottom[first][0] - center[0]) - Math.atan2(stems[first].anchor[1], stems[first].anchor[0]);
        const pose = { position: [center[0] + base[0], base[1] - config.linkHeight, center[1] + base[2]], yaw };
        poses.rig = pose;
        poses.left = pose;
        poses.right = pose;
        return poses;
      }
      for (const riser of ['left', 'right']) {
        const own = stems.flatMap((stem, i) => (stem.riser === riser && !controlGroups.has(stem.group) ? [i] : []));
        const front = own.filter(i => stems[i].anchor[1] > 0);
        const rear = own.filter(i => stems[i].anchor[1] < 0);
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
      const onCanopy = point => {
        const xz = rotate2([point[0], point[2]], yaw);
        return [xz[0] + top[0], point[1] + top[1], xz[1] + top[2]];
      };
      result.fans = new Map();
      for (const leaf of leaves) {
        result.upper.get(leaf.id).push(onCanopy(leaf.top));
        if (leaf.fan.length) result.fans.set(leaf.id, leaf.fan.map(segment => segment.map(onCanopy)));
      }
      result.poses = bodyPoses(state, ops, result.raw.lower[0]);
      result.marks = [];
      for (const op of ops) {
        if (op.preview) continue;
        const cfg = displaySection(inputConfig(ops, op.zone, op.center), op.center);
        const list = op.kind === 'block' ? op.clusters[0].members : members(op.body, op.zone);
        const minX = Math.min(...list.map(i => cfg[i][0]));
        const s = shear(state, op.center);
        const degrees = op.kind === 'twist' ? Math.abs(op.halfTurns) * 180 : Math.abs(op.turns) * 360;
        const label = degrees + '°';
        result.marks.push({
          label, position: [minX - 0.35 + s[0], s[1], bboxCenter(cfg, list)[1] + s[2]],
          range: op.slab.map(t => shear(state, t)[1]),
        });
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
        else for (const cluster of op.clusters) add(op.zone, cluster.members, bundleTurns(op, cluster));
      }
      for (const zone of ['lower', 'upper']) {
        for (const [key, value] of result[zone]) if (Math.abs(value) < 1e-9) result[zone].delete(key);
      }
      return result;
    }

    const siblings = Object.fromEntries(['lower', 'upper'].map(zone => {
      const list = strands[zone];
      return [zone, list.map(a => list.map(b => zone === 'upper'
        ? a.stemIndexes.some(i => b.stemIndexes.includes(i))
        : a.leaves.some(id => b.leaves.includes(id))))];
    }));

    /** Measures pair windings and the closest approach of lines directly from sampled geometry. */
    function measure(evaluation, zone) {
      const configs = evaluation.raw[zone];
      const times = evaluation.times[zone];
      const list = strands[zone];
      const turns = new Map();
      let closest = Infinity;
      for (let a = 0; a < list.length; a++) {
        for (let b = a + 1; b < list.length; b++) {
          const sibling = siblings[zone][a][b];
          let total = 0;
          let previous = null;
          for (let k = 0; k < configs.length; k++) {
            const dx = configs[k][b][0] - configs[k][a][0];
            const dz = configs[k][b][1] - configs[k][a][1];
            const distance = Math.hypot(dx, dz);
            if (!sibling || (zone === 'upper' ? times[k] > ZONES.upper[0] : times[k] < ZONES.lower[1])) closest = Math.min(closest, distance);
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

    const cascadeKeys = new Set([...stems, ...leaves].filter(strand => strand.paths.length > 1).map(strand => [...strand.paths].sort().join(',')));

    function leafSet(zone, list) {
      return list.flatMap(i => strands[zone][i].paths).sort();
    }

    function riserOfSet(set) {
      const risers = new Set(set.map(id => paths[pathIndex.get(id)].riser));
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
        ? [{ set: leafSet(op.zone, members(op.body, op.zone)), value: (op.body === 'canopy' ? 1 : -1) * op.halfTurns, half: op.halfTurns % 2 !== 0, turn: true }]
        : op.clusters.map(cluster => ({ set: leafSet(op.zone, cluster.members), value: 2 * bundleTurns(op, cluster), half: false }));
      return factors
        .map(factor => ({ ...factor, key: factor.set.join(',') }))
        .filter(factor => factor.set.length > 1 && !cascadeKeys.has(factor.key))
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
        .map((factor, i) => ({ ...factor, sources: op.sources?.[i] ?? [op.seq] }));
    }

    function factorsCommute(a, b) {
      const inside = new Set(b.set);
      const shared = a.set.filter(id => inside.has(id)).length;
      if (shared === 0) {
        const ra = riserOfSet(a.set);
        const rb = riserOfSet(b.set);
        return ra !== 'mixed' && rb !== 'mixed' && ra !== rb;
      }
      return shared === a.set.length || shared === b.set.length;
    }

    function encloses(outer, inner) {
      const inside = new Set(outer.set);
      return outer.set.length > inner.set.length && inner.set.every(id => inside.has(id));
    }

    function canPass(moving, obstacle) {
      if (obstacle.turn && encloses(obstacle, moving)) return false;
      return factorsCommute(moving, obstacle);
    }

    function signaturesCommute(moving, obstacle) {
      return moving.every(x => obstacle.every(y => canPass(x, y)));
    }

    function sameFactors(a, b, scale = 1) {
      return sameKeys(a, b) && a.every((factor, i) => factor.value === scale * b[i].value);
    }

    function keepTurns(state, before) {
      const sigs = prepare(state).map(signature);
      state.ops = state.ops.flatMap((op, i) => {
        const sig = before.get(op);
        if (!sig || op.kind === 'twist' || op.kind === 'block' || sameFactors(sig, sigs[i])) return [op];
        if (!sameFactors(sig, sigs[i], -1)) return splitInto(op, sig);
        op.turns = -op.turns;
        return [op];
      });
    }

    function sameKeys(a, b) {
      return a.length === b.length && a.every((factor, i) => factor.key === b[i].key);
    }

    function mergeContributions(state, a, b) {
      const { key } = a;
      const entries = new Map((state.log ?? []).map(entry => [entry.n, entry]));
      const contributors = factor => factor.sources.map(n => entries.get(n)).filter(entry => entry?.remaining?.[key]);
      const first = contributors(a);
      const second = contributors(b);
      while (first.length && second.length) {
        const x = first.at(-1);
        const y = second.at(-1);
        const left = x.remaining[key];
        const right = y.remaining[key];
        if (Math.sign(left) === Math.sign(right)) break;
        const amount = Math.min(Math.abs(left), Math.abs(right));
        x.remaining[key] -= Math.sign(left) * amount;
        y.remaining[key] -= Math.sign(right) * amount;
        if (!x.remaining[key]) first.pop();
        if (!y.remaining[key]) second.pop();
        const earlier = x.n < y.n ? x : y;
        if (Object.values(earlier.remaining).every(value => !value)) earlier.active = false;
      }
      return [...first, ...second].map(entry => entry.n).sort((x, y) => x - y);
    }

    function renumber(state, from, to) {
      if (from === undefined || from === to) return;
      for (const op of state.ops) if (op.seq === from) op.seq = to;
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
        zone: source.zone, t: source.t, end: source.end, seq: source.seq, sources: [factor.sources],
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
        if (sigs[x].some(other => other.half)) continue;
        let targetOps;
        if (sigs[best.y].length === 1) {
          const key = countKey(target);
          const unit = best.match.value / target[key];
          const count = total / unit;
          if (!Number.isInteger(count)) continue;
          const sources = mergeContributions(state, factor, best.match);
          targetOps = count === 0 ? [] : [{ ...target, [key]: count, seq: source.seq, sources: [sources] }];
        } else {
          if (sigs[best.y].some(other => other.half) || total % 2 !== 0) continue;
          best.match.sources = mergeContributions(state, factor, best.match);
          targetOps = splitInto(target, sigs[best.y], factor.key, total).map(op => ({ ...op, seq: source.seq }));
        }
        const sourceOps = splitInto(source, sigs[x], factor.key, 0);
        const next = [];
        state.ops.forEach((op, i) => {
          if (i === x) next.push(...sourceOps);
          else if (i === best.y) next.push(...targetOps);
          else next.push(op);
        });
        state.ops = next;
        renumber(state, target.seq, source.seq);
        return true;
      }
      return false;
    }

    /**
     * Cancels and merges operations that act on the same lines, moving them past
     * operations that provably commute with them. The newest operation is merged into
     * the most recent equivalent one first, so a move is undone by its opposite move.
     * Removing a half turn turns the layout below it around, so the other operations are
     * then rewritten to keep winding the same lines the same way.
     * Returns true if the list changed.
     */
    function simplify(state) {
      let changed = false;
      for (let guard = 0; guard < 500; guard++) {
        const ops = prepare(state);
        const sigs = ops.map(signature);
        const before = new Map(state.ops.map((op, i) => [op, sigs[i]]));
        const empty = sigs.findIndex(sig => sig.length === 0);
        if (empty >= 0) {
          state.ops.splice(empty, 1);
          keepTurns(state, before);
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
            kept.sources = sigs[best.y].map((factor, i) => mergeContributions(state, factor, sigs[x][i]));
            kept[key] += best.count;
            before.set(kept, sigs[best.y].map((factor, i) => ({ ...factor, sources: kept.sources[i], value: factor.value + sigs[x][i].value })));
            renumber(state, kept.seq, state.ops[x].seq);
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
        keepTurns(state, before);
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

    function nextSeq(state) {
      const used = [...state.ops, ...(state.log ?? [])].reduce((max, item) => Math.max(max, item.seq ?? item.n ?? 0), 0);
      state.seq = Math.max(state.seq ?? 0, used) + 1;
      return state.seq;
    }

    const actionKeys = ['kind', 'body', 'halfTurns', 'axis', 'turns', 'entry', 'exit', 'via', 'mode', 'lines', 'zone', 't', 'end'];

    function stamp(state, op) {
      delete op.sources;
      op.seq = nextSeq(state);
      state.log ??= [];
      const action = Object.fromEntries(actionKeys.filter(key => op[key] !== undefined).map(key => [key, structuredClone(op[key])]));
      state.log.push({ n: op.seq, text: describe(op), active: true, action });
      return op;
    }

    /** Follows a ray from a point until it is well clear of every line in the cross-section. */
    function rayOutside(cfg, point, dir) {
      const length = Math.hypot(dir[0], dir[1]) || 1;
      const unit = [dir[0] / length, dir[1] / length];
      const reach = ARROW_MARGIN + Math.max(0, ...cfg.map(p => (p[0] - point[0]) * unit[0] + (p[1] - point[1]) * unit[1]));
      return [point[0] + unit[0] * reach, point[1] + unit[1] * reach];
    }

    function arrowAcross(cfg, point, dir, reverse) {
      const ends = [rayOutside(cfg, point, [-dir[0], -dir[1]]), rayOutside(cfg, point, dir)];
      return reverse ? ends.reverse() : ends;
    }

    function bendArrow(bend, cfg) {
      const start = rayOutside(cfg, bend.from, [-bend.u[0], -bend.u[1]]);
      return [start, bend.from, bend.via, bend.to, rayOutside(cfg, bend.to, bend.v)];
    }

    /**
     * Draws a pass through two gaps at the height of the given cross-section. The straight
     * path between the gaps is used while it leaves the same lines on each side as the pass
     * itself, otherwise the arrow follows a cut that does.
     */
    function gapArrow(op, cfg, zone) {
      const from = gapPoint(cfg, zone, op.entry);
      const to = gapPoint(cfg, zone, op.exit);
      const dir = [to[0] - from[0], to[1] - from[1]];
      const [plus, minus] = [1, -1].map(sign => op.clusters.find(cluster => cluster.sign === sign).members);
      const onSide = sign => i => sideSign(dir, [cfg[i][0] - from[0], cfg[i][1] - from[1]]) === sign;
      if (!plus.every(onSide(1)) || !minus.every(onSide(-1))) {
        const line = plus.length && minus.length ? separatingLine(cfg, plus, minus) : null;
        if (line) return arrowAcross(cfg, line.point, line.dir, op.turns < 0);
      }
      return arrowAcross(cfg, from, dir, op.turns < 0);
    }

    /**
     * Describes how to show one action in the current scene: the body, the lines on each side
     * or in each gap, and an arrow or a turning arc for its direction. For a pass, sides holds
     * the two bundles the body goes between, the smaller one first.
     */
    function actionGuide(state, action) {
      const op = structuredClone(action);
      const probe = { ...op, probe: true };
      const trial = { ...state, ops: [...state.ops] };
      if (op.kind === 'pass') trial.ops.splice(insertIndex(trial.ops, op), 0, probe);
      else if (op.body === 'canopy') trial.ops.push(probe);
      else trial.ops.unshift(probe);
      const ops = prepare(trial);
      const placed = ops.find(item => item.probe);
      const zone = placed.zone;
      const current = prepare(state);
      const clear = sampleTimes(current, zone).filter(t =>
        t >= ZONES[zone][0] && t <= ZONES[zone][1] &&
        !current.some(item => t > item.slab[0] && t < item.slab[1]));
      clear.sort((a, b) => Math.abs(a - placed.center) - Math.abs(b - placed.center));
      const height = clear.find(t => {
        if (op.kind === 'twist') return true;
        const section = configAt(current, zone, t);
        const [plus, minus] = placed.clusters.map(cluster => cluster.members);
        if (op.via) {
          const bend = passBend(placed, section, zone);
          return bend && placed.clusters.every(c => c.members.every(i => bendSide(bend, section[i]) === c.sign));
        }
        return !plus.length || !minus.length || separatingLine(section, plus, minus);
      }) ?? clear[0] ?? placed.center;
      const cfg = configAt(current, zone, height);
      const s = shear(state, height);
      const world = p => [p[0] + s[0], s[1], p[1] + s[2]];
      const ids = list => list.map(i => strands[zone][i].id);
      const bodyList = members(op.body, zone);
      const guide = { object: op.body, first: [], second: [], arrow: null, arc: null };
      if (op.kind === 'twist') {
        const center = bboxCenter(cfg, bodyList);
        guide.first = ids(bodyList);
        guide.arc = { center: world(center), radius: radius(cfg, bodyList, center) + (isWhole(op.body) ? ARC_MARGIN.whole : ARC_MARGIN.riser), clockwise: op.halfTurns > 0 };
        return guide;
      }
      if (op.kind === 'pass') guide.sides = placed.clusters.map(cluster => ids(cluster.members)).sort((a, b) => a.length - b.length);
      if (op.kind === 'flip' || !op.entry) {
        const { point, dir } = cutLine(placed, cfg, zone);
        guide.first = op.kind === 'flip' ? ids(placed.clusters[0].members) : [...op.lines];
        if (op.kind === 'flip') guide.second = ids(placed.clusters[1].members);
        guide.arrow = arrowAcross(cfg, point, dir, op.turns < 0).map(world);
      } else if (passBend(placed, cfg, zone)) {
        const [from, to] = op.turns < 0 ? [op.exit, op.entry] : [op.entry, op.exit];
        guide.first = [...from, ...op.via];
        guide.second = [...to];
        guide.arrow = bendArrow(passBend(placed, cfg, zone), cfg).map(world);
        if (op.turns < 0) guide.arrow.reverse();
      } else {
        guide.first = [...(op.turns < 0 ? op.exit : op.entry)];
        guide.second = [...(op.turns < 0 ? op.entry : op.exit)];
        guide.arrow = gapArrow(placed, cfg, zone).map(world);
      }
      return guide;
    }

    /**
     * Makes sure every operation in the journal has an entry in the action history.
     * Entries keep the text of the action as it was made.
     */
    function syncLog(state) {
      state.log ??= [];
      for (const op of state.ops) if (!op.seq) op.seq = nextSeq(state);
      const known = new Set(state.log.map(entry => entry.n));
      for (const op of state.ops) {
        if (known.has(op.seq)) continue;
        state.log.push({ n: op.seq, text: describe(op), active: true });
        known.add(op.seq);
      }
      for (const entry of state.log) entry.active ??= true;
      state.log.sort((a, b) => a.n - b.n);
    }

    /** Simplifies the journal and updates the action history. */
    function tidy(state) {
      const changed = simplify(state);
      syncLog(state);
      return changed;
    }

    function endOp(state, op) {
      stamp(state, op);
      if (op.body === 'canopy') state.ops.push(op);
      else state.ops.unshift(op);
      return settle(state, op);
    }

    function factorTotals(state) {
      const ops = prepare(state);
      const totals = new Map();
      ops.forEach(item => {
        for (const factor of signature(item)) totals.set(factor.key, (totals.get(factor.key) ?? 0) + factor.value);
      });
      return totals;
    }

    function settle(state, op) {
      state.historyVersion = 2;
      const placed = prepare(state)[state.ops.indexOf(op)];
      state.log.at(-1).remaining = Object.fromEntries(signature(placed).map(factor => [factor.key, factor.value]));
      tidy(state);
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

    function projectedGaps(left, right) {
      const pairs = [];
      let start = Infinity;
      let end = -Infinity;
      for (const a of left) {
        for (const b of right) {
          const depth = lerp(a.depth, b.depth, a.side / (a.side - b.side));
          start = Math.min(start, depth);
          end = Math.max(end, depth);
          pairs.push({ a, b, depth });
        }
      }
      const distance = (p, depth) => p.side ** 2 + (p.depth - depth) ** 2;
      const cost = (pair, depth) => distance(pair.a, depth) + distance(pair.b, depth);
      const nearest = (depth, list) => list.reduce((best, pair) =>
        cost(pair, depth) < cost(best, depth) ? pair : best);
      let first = nearest(start, pairs);
      let last = nearest(end, pairs);
      if (first === last) {
        const shared = first;
        let penalty = Infinity;
        for (const pair of pairs) {
          if (pair.depth === shared.depth) continue;
          const earlier = pair.depth < shared.depth;
          const depth = earlier ? start : end;
          const extra = cost(pair, depth) - cost(shared, depth);
          if (extra >= penalty) continue;
          penalty = extra;
          first = earlier ? pair : shared;
          last = earlier ? shared : pair;
        }
      }
      if (first.depth > last.depth) [first, last] = [last, first];
      return { entry: [first.a.id, first.b.id], exit: [last.a.id, last.b.id] };
    }

    /** Finds the two gaps and the line division for a rig pass away from the viewer. */
    function rigPassAt(state, origin, direction) {
      const [dx, dy, dz] = direction;
      const horizontal = Math.hypot(dx, dz);
      if (!state.connected || horizontal < 0.35) return null;
      const dir = [dx / horizontal, dz / horizontal];
      const projected = ([x, y, z]) => y - (x * dir[0] + z * dir[1]) * dy / horizontal;
      const bottom = projected(shear(state, 0));
      const span = projected(shear(state, 1)) - bottom;
      if (Math.abs(span) < 1e-6) return null;
      const target = (projected(origin) - bottom) / span;
      if (target < ZONES.lower[0] || target > ZONES.upper[1]) return null;
      const zone = target < T_FORK ? 'lower' : 'upper';
      const continuous = zone === 'upper' && config.cascades === false;
      const ops = prepare(state);
      const { min, max } = lineRange(zone);
      const candidates = [clamp(target, min, max), ...ops.flatMap(op => op.slab)];
      const clear = candidates.filter(t => t >= min && t <= max &&
        !ops.some(op => t > op.slab[0] && t < op.slab[1]));
      if (!clear.length) return null;
      const t = clear.sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0];
      const [x, y, z] = shear(state, t);
      const offset = cross(dir, [origin[0] - x, origin[2] - z]);
      const cfg = configAt(ops, zone, t);
      const points = cfg.map((point, i) => {
        const line = strands[zone][i];
        return {
          id: continuous ? line.stem : line.id,
          side: cross(dir, point) - offset,
          depth: dir[0] * point[0] + dir[1] * point[1],
        };
      });
      const left = points.filter(p => p.side < 0);
      const right = points.filter(p => p.side > 0);
      if (!left.length || !right.length || points.some(p => Math.abs(p.side) < 1e-6)) return null;

      const { entry, exit } = projectedGaps(left, right);
      const request = {
        object: 'risers', mode: 'split', t: continuous ? lineRange('lower').max : t,
        lines: right.map(p => p.id), entry, exit,
      };
      if (validatePass(state, request)) return null;
      const arrow = arrowAcross(cfg, [-offset * dir[1], offset * dir[0]], dir, false)
        .map(([px, pz]) => [px + x, y, pz + z]);
      return { request, arrow };
    }

    function passOp(state, request) {
      const body = motionBody(state, request.object);
      if (request.mode === 'split') {
        const op = { kind: 'pass', mode: 'split', body, lines: [...request.lines], zone: zoneOf(request.lines[0]), t: request.t, turns: request.reverse ? -1 : 1 };
        if (request.entry && request.exit) {
          op.entry = [...request.entry];
          op.exit = [...request.exit];
        }
        return op;
      }
      const zone = zoneOf(request.entry[0]);
      const via = request.via?.every(Boolean) ? [...request.via] : null;
      const shared = request.entry.filter(id => request.exit.includes(id));
      if (!via && shared.length === 1) {
        const cfg = canonical(zone, REF[zone]);
        const from = gapPoint(cfg, zone, request.entry);
        const to = gapPoint(cfg, zone, request.exit);
        const line = cfg[indexOf[zone].get(shared[0])];
        const side = sideSign([to[0] - from[0], to[1] - from[1]], [line[0] - from[0], line[1] - from[1]]);
        return { kind: 'pass', mode: 'split', body, lines: shared, zone, t: request.t, turns: side };
      }
      const op = { kind: 'pass', body, entry: [...request.entry], exit: [...request.exit], zone, t: request.t, turns: 1 };
      if (via) op.via = via;
      return op;
    }

    /**
     * Lists the other ways a straight path through the same gaps can divide the lines. The
     * rows are curved and spread with height, so lines away from the gaps may be on either side.
     */
    function otherDivisions(state, op) {
      const trial = { ...state, ops: [...state.ops] };
      const k = insertIndex(trial.ops, op);
      trial.ops.splice(k, 0, op);
      const ops = prepare(trial);
      const key = list => list.join(',');
      const [chosen] = ops[k].clusters;
      const index = indexOf[op.zone];
      const gapLines = [...op.entry, ...op.exit].map(id => index.get(id));
      const reference = frameConfig(ops, k, op.zone);
      const seen = new Set([key(chosen.members)]);
      const found = [];
      const [low, high] = ZONES[op.zone];
      for (let i = 0; i <= DIVISION_SAMPLES; i++) {
        const [plus, minus] = clustersFor(op, frameConfig(ops, k, op.zone, lerp(low, high, i / DIVISION_SAMPLES))).map(cluster => cluster.members);
        if (seen.has(key(plus))) continue;
        seen.add(key(plus));
        if (!plus.length || !minus.length || !gapLines.every(line => plus.includes(line) === chosen.members.includes(line))) continue;
        if (!separatingLine(reference, plus, minus)) continue;
        found.push({ ...op, mode: 'split', lines: plus.map(line => strands[op.zone][line].id) });
      }
      return found;
    }

    function turnsAfter(state, op) {
      const trial = { ...state, log: [], ops: structuredClone(state.ops) };
      const added = { ...structuredClone(op), seq: nextSeq({ ...state }) };
      trial.ops.splice(insertIndex(trial.ops, added), 0, added);
      simplify(trial);
      return turnsLeft(trial);
    }

    /**
     * Turns a pass request into an operation. When the gaps leave the side of some lines open,
     * the division that undoes turns already there wins, then the one whose reverse would, so
     * both directions through the same gaps act on the same knot.
     */
    function resolvePass(state, request) {
      const op = passOp(state, request);
      if (request.literal || op.mode === 'split' || op.via || !state.ops.length) return op;
      const others = otherDivisions(state, op);
      if (!others.length) return op;
      for (const sign of [1, -1]) {
        let best = null;
        let least = turnsLeft(state);
        for (const candidate of [op, ...others]) {
          const turns = turnsAfter(state, { ...candidate, turns: sign * candidate.turns });
          if (turns < least) {
            best = candidate;
            least = turns;
          }
        }
        if (best) return best;
      }
      return op;
    }

    function drawable(state, op) {
      const trial = { ...state, ops: [...state.ops] };
      trial.ops.splice(insertIndex(trial.ops, op), 0, op);
      const ops = prepare(trial);
      for (const zone of ['lower', 'upper']) {
        for (const t of sampleTimes(ops, zone)) {
          const cfg = configAt(ops, zone, zone === 'upper' && t === T_FORK ? t + 1e-6 : t);
          const atFork = zone === 'upper' ? t <= ZONES.upper[0] : t >= ZONES.lower[1];
          for (let a = 0; a < cfg.length; a++) {
            for (let b = a + 1; b < cfg.length; b++) {
              const dx = cfg[b][0] - cfg[a][0];
              if (Math.abs(dx) >= 1e-4 || (atFork && siblings[zone][a][b])) continue;
              if (!(Math.hypot(dx, cfg[b][1] - cfg[a][1]) >= 1e-4)) return false;
            }
          }
        }
      }
      return true;
    }

    function validateSplit(state, request) {
      const body = motionBody(state, request.object);
      const ids = request.lines ?? [];
      if (!ids.length) return 'Choose the lines that stay on one side.';
      const zones = new Set(ids.map(zoneOf));
      if (zones.has(null)) return 'Unknown line.';
      if (zones.size > 1) return 'Use only lower lines or only upper lines.';
      if (!isWhole(body) && ids.some(id => strand(id).riser !== body)) return 'A single riser can only pass between its own lines.';
      const zone = [...zones][0];
      const range = lineRange(zone);
      if (!(request.t >= range.min && request.t <= range.max)) return 'Choose a height inside the line zone.';
      const op = passOp(state, request);
      if (op.entry && !validOperation(op)) return 'Choose two different gaps in the same line zone.';
      const { plus, minus } = splitMembers(op);
      if (!minus.length) return 'Leave at least one line on the other side.';
      if (!separatingLine(canonical(zone, REF[zone]), plus, minus)) {
        return 'These lines cannot be split from the rest by one straight pass yet. Choose lines at the edge of the bundle.';
      }
      return null;
    }

    function checkRequest(state, request) {
      if (request.mode === 'split') return validateSplit(state, request);
      const body = motionBody(state, request.object);
      const via = request.via?.some(Boolean) ? request.via : null;
      const ids = [...request.entry, ...request.exit, ...(via ?? [])];
      if (ids.some(id => !id)) return via ? 'Choose two lines for each gap: entry, middle and exit.' : 'Choose two lines for the entry gap and two for the exit gap.';
      const zones = new Set(ids.map(zoneOf));
      if (zones.has(null)) return 'Unknown line.';
      if (zones.size > 1) return via ? 'Use only lower lines or only upper lines.' : 'Use four lower lines or four upper lines.';
      if ([request.entry, request.exit, ...(via ? [via] : [])].some(pair => pair[0] === pair[1])) return 'Each gap needs two different lines.';
      if (!via && sameGap(request.entry, request.exit)) return 'Entry and exit gaps must differ.';
      if (via && !isWhole(body)) return 'A path through a middle gap needs the canopy or the rig.';
      if (!isWhole(body) && ids.some(id => strand(id).riser !== body)) {
        return 'A single riser can only pass between its own lines.';
      }
      const zone = [...zones][0];
      const range = lineRange(zone);
      if (!(request.t >= range.min && request.t <= range.max)) return 'Choose a height inside the line zone.';
      const op = passOp(state, request);
      if (op.mode === 'split') return validateSplit(state, { object: request.object, mode: 'split', lines: op.lines, reverse: op.turns < 0, t: request.t });
      const cfg = canonical(zone, REF[zone]);
      if (via) {
        if (sameGap(request.entry, via) || sameGap(request.exit, via)) return 'The middle gap must differ from the entry and exit gaps.';
        const { plus, minus } = clustersFor(op, cfg).reduce((sides, cluster) => {
          sides[cluster.sign > 0 ? 'plus' : 'minus'] = cluster.members;
          return sides;
        }, {});
        if (!plus.length || !minus.length) return 'This path leaves every line on one side. Choose gaps that the body really goes around.';
        if (!passBend(op, cfg, zone)) return 'The three gaps lie on one line. Use only an entry and an exit gap for a straight pass.';
        return null;
      }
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
      return null;
    }

    let lastPass;
    function checkedPass(state, request) {
      const key = JSON.stringify([state.connected, state.ops, request]);
      if (lastPass?.key === key) return lastPass;
      let error = checkRequest(state, request);
      const op = error ? null : resolvePass(state, request);
      if (op && !drawable(state, op)) error = 'This pass cannot be drawn safely in the current state yet.';
      lastPass = { key, op, error };
      return lastPass;
    }

    /** Checks a pass request and returns an English error message or null. */
    function validatePass(state, request) {
      return checkedPass(state, request).error;
    }

    /** Adds a pass of a body through an entry gap and out of an exit gap, then simplifies the list. */
    function addPass(state, request) {
      const checked = checkedPass(state, request);
      if (checked.error) return { error: checked.error };
      const op = structuredClone(checked.op);
      stamp(state, op);
      state.ops.splice(insertIndex(state.ops, op), 0, op);
      return settle(state, op);
    }

    /** Shows what a valid pass request would do, in the form actionGuide returns. */
    function passPreview(state, request) {
      const checked = checkedPass(state, request);
      return checked.error ? null : actionGuide(state, checked.op);
    }

    function describe(op) {
      const names = { canopy: 'Canopy', rig: 'Rig', left: 'Left riser', right: 'Right riser' };
      const name = names[op.body] ?? op.body;
      const other = merges && op.kind === 'flip' ? null : op.body === 'canopy' ? 'rig' : op.body === 'rig' ? 'canopy' : null;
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
        const of = filter => paths.filter(filter).map(path => path.id);
        const same = list => list.length === set.size && list.every(id => set.has(id));
        const undoer = same(of(path => path.riser === 'left')) ? ['Left block', 'left riser']
          : same(of(path => path.riser === 'right')) ? ['Right block', 'right riser']
          : same(of(() => true)) ? ['All lines', 'rig']
          : [op.set.length + ' lines (' + [...op.set].sort()[0] + '…)', null];
        const way = op.turns > 0 ? 'clockwise' : 'counterclockwise';
        const text = undoer[0] + ' twist ' + Math.abs(op.turns) * 360 + '°';
        return undoer[1] ? text + ' (undo: ' + undoer[1] + ' ' + way + ')' : text + ' ' + way;
      }
      if (op.mode === 'split' && !op.entry) {
        return name + ' between ' + op.lines.join(', ') + ' and the rest' + (op.turns < 0 ? ' (reverse)' : '') +
          (Math.abs(op.turns) > 1 ? ' ×' + Math.abs(op.turns) : '');
      }
      const [from, to] = op.turns > 0 ? [op.entry, op.exit] : [op.exit, op.entry];
      const middle = op.via ? ' → ' + op.via.join('|') : '';
      return name + ' through ' + from.join('|') + middle + ' → ' + to.join('|') + (Math.abs(op.turns) > 1 ? ' ×' + Math.abs(op.turns) : '');
    }

    const LEVELS = {
      1: 'AFF',
      2: 'Living Legend (200 jumps)',
      3: 'Nightmare',
    };

    const lineZones = config.cascades === false ? ['lower'] : ['lower', 'upper'];

    function randomRequest(state, random, level = 3) {
      const pick = list => list[Math.floor(random() * list.length)];
      if (level < 3) {
        const object = pick(['canopy', 'risers']);
        if (level === 2 && random() < 0.5) {
          const zone = pick(lineZones);
          const [front, rear] = pick(config.mirroredPairs(zone));
          const range = lineRange(zone);
          const t = range.min + random() * (range.max - range.min);
          const [entry, exit] = random() < 0.5 ? [front, rear] : [rear, front];
          return { kind: 'pass', request: { object, entry, exit, t } };
        }
        if (random() < 0.5) return { kind: 'twist', object, halfTurns: pick([-2, 2]) };
        return { kind: 'flip', object, axis: 'x', turns: pick([-1, 1]) };
      }
      const object = pick(state.connected ? ['canopy', 'risers'] : ['canopy', 'risers', 'left', 'right']);
      const kind = random();
      if (kind < 0.25) return { kind: 'twist', object, halfTurns: pick([-2, -1, 1, 2]) };
      if (kind < 0.5) return { kind: 'flip', object, axis: pick(['x', 'z']), turns: pick([-1, 1]) };
      const zone = pick(lineZones);
      const body = motionBody(state, object);
      const pool = strands[zone].filter(line => isWhole(body) || line.riser === body).map(line => line.id);
      const range = lineRange(zone);
      const t = range.min + random() * (range.max - range.min);
      if (random() < 0.5) {
        const lines = [...new Set(Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(pool)))];
        return { kind: 'pass', request: { object, mode: 'split', lines, reverse: random() < 0.5, t } };
      }
      return { kind: 'pass', request: { object, entry: [pick(pool), pick(pool)], exit: [pick(pool), pick(pool)], t } };
    }

    /**
     * Replaces the journal with a random tangle of the given number of valid moves for a
     * difficulty level (1 AFF, 2 Living Legend, 3 Nightmare). A move that would undo turns
     * instead of adding them is drawn again. The moves stay in the history as one group.
     */
    function complexity(state) {
      let total = 0;
      for (const value of factorTotals(state).values()) total += Math.abs(value);
      return total;
    }

    function randomTangle(state, steps, random = Math.random, level = 3) {
      state.ops = [];
      state.log = [];
      state.seq = 0;
      let made = 0;
      for (let attempt = 0; made < steps && attempt < steps * 60; attempt++) {
        const move = randomRequest(state, random, level);
        if (move.kind === 'pass' && validatePass(state, { ...move.request, literal: true })) continue;
        const before = structuredClone({ ops: state.ops, log: state.log, seq: state.seq });
        const tangled = complexity(state);
        if (move.kind === 'twist') addTwist(state, move.object, move.halfTurns);
        else if (move.kind === 'flip') addFlip(state, move.object, move.axis, move.turns);
        else addPass(state, { ...move.request, literal: true });
        if (complexity(state) > tangled && state.log.every(entry => entry.active)) {
          made++;
          continue;
        }
        Object.assign(state, before);
      }
      state.randomLevel = level;
      for (const entry of state.log) entry.group = 'random';
      return made;
    }

    function turnsLeft(state) {
      return state.ops.reduce((sum, op) => sum + Math.abs(op[countKey(op)]), 0);
    }

    function undoActions(op, placed) {
      const ownRiser = isWhole(op.body ?? 'rig') ? null : op.body;
      const bodies = ownRiser ? [ownRiser] : ['rig', 'canopy'];
      const both = make => bodies.flatMap(body => [-1, 1].map(sign => make(body, sign)));
      if (op.kind === 'twist') {
        return both((body, sign) => ({ kind: 'twist', body, halfTurns: sign * op.halfTurns, ...endPlacement(body) }));
      }
      if (op.kind === 'flip') {
        return both((body, sign) => ({ kind: 'flip', body, axis: op.axis, turns: sign * op.turns, ...endPlacement(body) }));
      }
      if (op.kind === 'pass') {
        const { seq, sources, ...rest } = structuredClone(op);
        return both((body, sign) => ({ ...rest, body, turns: sign * op.turns }));
      }
      const inside = new Set(placed.clusters[0].members);
      const others = strands[placed.zone].map((strand, i) => i).filter(i => !inside.has(i));
      const actions = [];
      const riser = config.singleRiser || config.fixedRisers ? null : ['left', 'right'].find(side => {
        const own = paths.filter(path => path.riser === side).map(path => path.id);
        return own.length === op.set.length && own.every(id => op.set.includes(id));
      });
      if (others.length) {
        const lines = (others.length < inside.size ? others : [...inside]).map(i => strands[placed.zone][i].id);
        actions.push(...both((body, sign) => ({ kind: 'pass', mode: 'split', body, lines, zone: placed.zone, t: op.t, turns: sign * op.turns })));
      } else actions.push(...both((body, sign) => ({ kind: 'twist', body, halfTurns: 2 * sign * op.turns, ...endPlacement(body) })));
      if (riser) actions.push(...[-1, 1].map(sign => ({ kind: 'twist', body: riser, halfTurns: 2 * sign * op.turns, ...endPlacement(riser) })));
      return actions;
    }

    /** Makes a move returned by nextStep, then simplifies the list like any other move. */
    function applyStep(state, action) {
      const op = structuredClone(action);
      if (op.kind !== 'pass') return endOp(state, op);
      if (!drawable(state, op)) return { error: 'This pass cannot be drawn safely in the current state yet.' };
      stamp(state, op);
      state.ops.splice(insertIndex(state.ops, op), 0, op);
      return settle(state, op);
    }

    /**
     * Finds the next move that untangles the lines: the knot nearest to the rig that one move
     * can remove. Every step leaves fewer turns than before, so following the steps always ends.
     * Returns the knot's place and its two bundles with the move, or null when there is none.
     */
    function nextStep(state) {
      const ops = prepare(state);
      const before = turnsLeft(state);
      for (const [index, op] of state.ops.entries()) {
        const placed = ops[index];
        let action = null;
        let least = before;
        for (const candidate of undoActions(op, placed)) {
          const trial = structuredClone(state);
          if (applyStep(trial, candidate).error || turnsLeft(trial) >= least) continue;
          action = candidate;
          least = turnsLeft(trial);
          if (op.kind !== 'block') break;
        }
        if (!action) continue;
        const ids = list => list.map(i => strands[placed.zone][i].id);
        const bundles = op.kind === 'twist' ? [members(op.body, placed.zone)] : placed.clusters.map(cluster => cluster.members);
        if (op.kind === 'block' && action.kind === 'pass') {
          bundles.push(members('rig', placed.zone).filter(i => !bundles[0].includes(i)));
        }
        const [first, second = []] = bundles.map(ids);
        const swap = op.kind === 'pass' && second.length < first.length;
        return {
          index, kind: op.kind, axis: op.axis, zone: placed.zone, action,
          turns: op.kind === 'twist' ? Math.abs(op.halfTurns) / 2 : Math.abs(op.turns),
          first: swap ? second : first, second: swap ? first : second,
          range: placed.slab.map(t => shear(state, t)[1]),
        };
      }
      return null;
    }

    function validOperation(op, history = false) {
      if (!op || !['lower', 'upper'].includes(op.zone) || !Number.isFinite(op.t) || op.t < 0 || op.t > 1) return false;
      if (op.seq !== undefined && !Number.isSafeInteger(op.seq)) return false;
      if (op.angle !== undefined || op.probe !== undefined || op.preview !== undefined) return false;
      if (op.sources !== undefined && (!Array.isArray(op.sources) ||
          !op.sources.every(ids => Array.isArray(ids) && ids.every(Number.isSafeInteger)))) return false;
      if (op.grow !== undefined && !Number.isFinite(op.grow)) return false;
      const count = op[countKey(op)];
      if (!Number.isSafeInteger(count) || !count) return false;
      if (op.kind === 'block') {
        return !history && Array.isArray(op.set) && op.set.length > 1 &&
          new Set(op.set).size === op.set.length && op.set.every(id => pathIndex.has(id)) &&
          (blockMembers(op.set, 'lower') !== null || blockMembers(op.set, 'upper') !== null);
      }
      if (!['canopy', 'rig', 'left', 'right'].includes(op.body)) return false;
      if ((config.singleRiser || config.fixedRisers) && !isWhole(op.body)) return false;
      if (op.kind !== 'pass') {
        if (op.via !== undefined || op.mode !== undefined) return false;
        return op.kind === 'twist' || (op.kind === 'flip' && ['x', 'z'].includes(op.axis));
      }
      const known = id => zoneOf(id) === op.zone && (isWhole(op.body) || strand(id).riser === op.body);
      const gap = pair => Array.isArray(pair) && pair.length === 2 && pair[0] !== pair[1] && pair.every(known);
      if (op.mode === 'split') {
        if (!Array.isArray(op.lines) || !op.lines.length || !op.lines.every(known) ||
            new Set(op.lines).size !== op.lines.length || !splitMembers(op).minus.length || op.via !== undefined) return false;
        if (op.entry === undefined && op.exit === undefined) return true;
      } else if (op.mode !== undefined) return false;
      return gap(op.entry) && gap(op.exit) && !sameGap(op.entry, op.exit) &&
        (op.via === undefined || (isWhole(op.body) && gap(op.via) && !sameGap(op.entry, op.via) && !sameGap(op.via, op.exit)));
    }

    /** Checks the saved journal, its replayable actions and body positions. */
    function validState(saved) {
      if (!saved || saved.version !== 3 || typeof saved.connected !== 'boolean' || !Array.isArray(saved.ops)) return false;
      if ((config.singleRiser || config.fixedRisers) && !saved.connected) return false;
      if (saved.seq !== undefined && !Number.isSafeInteger(saved.seq)) return false;
      if (saved.log !== undefined && !(Array.isArray(saved.log) && saved.log.every(entry =>
        entry && Number.isSafeInteger(entry.n) && typeof entry.text === 'string' && typeof entry.active === 'boolean' &&
        (entry.action === undefined || validOperation(entry.action, true)) &&
        (entry.remaining === undefined || (entry.remaining && typeof entry.remaining === 'object' &&
          !Array.isArray(entry.remaining) && Object.values(entry.remaining).every(Number.isSafeInteger)))))) return false;
      const offsets = saved.offsets ?? {};
      return ['canopy', 'rig'].every(key => Array.isArray(offsets[key]) && offsets[key].length === 3 && offsets[key].every(Number.isFinite)) &&
        saved.ops.every(op => validOperation(op));
    }

    /**
     * Packs the undo and redo steps for saving. Neighbouring steps share most of their journal
     * and history entries, so every distinct entry is stored once and steps refer to it.
     */
    function packHistory({ past, future }) {
      const items = [];
      const known = new Map();
      const refer = item => {
        const key = JSON.stringify(item);
        if (!known.has(key)) known.set(key, items.push(item) - 1);
        return known.get(key);
      };
      const pack = step => ({ dirty: step.dirty, state: { ...step.state, ops: step.state.ops.map(refer), log: (step.state.log ?? []).map(refer) } });
      return { version: 1, past: past.map(pack), future: future.map(pack), items };
    }

    function restore(state) {
      for (const op of state.ops) delete op.grow;
      tidy(state);
      if (state.historyVersion === 2 || !state.log.length || !state.log.every(entry => entry.action)) return;
      const replay = initialState(state.connected);
      for (const entry of state.log) {
        const op = structuredClone(entry.action);
        replay.seq = entry.n - 1;
        if (op.kind === 'pass') {
          stamp(replay, op);
          replay.ops.splice(insertIndex(replay.ops, op), 0, op);
          settle(replay, op);
        } else endOp(replay, op);
      }
      const factors = prepare(replay).map(signature);
      if (state.ops.length !== replay.ops.length ||
          !prepare(state).every((op, i) => sameFactors(signature(op), factors[i]))) return;
      state.ops.forEach((op, i) => {
        if (replay.ops[i].sources) op.sources = replay.ops[i].sources;
      });
      state.log.forEach((entry, i) => {
        entry.active = replay.log[i].active;
        entry.remaining = replay.log[i].remaining;
      });
      state.historyVersion = 2;
    }

    /** Restores the steps saved by packHistory, or returns empty lists when any of them is damaged. */
    function unpackHistory(saved) {
      try {
        if (saved.version !== 1) throw new Error('Unknown history version');
        const unpack = step => {
          const take = index => structuredClone(saved.items[index]);
          const state = { ...structuredClone(step.state), ops: step.state.ops.map(take), log: step.state.log.map(take) };
          if (typeof step.dirty !== 'boolean' || !validState(state)) throw new Error('Damaged history step');
          restore(state);
          return { state, dirty: step.dirty };
        };
        return { past: saved.past.map(unpack), future: saved.future.map(unpack) };
      } catch {
        return { past: [], future: [] };
      }
    }

    return {
      config, canopyFrame, lineZones, stems, leaves, paths, groups: config.groups, zones: ZONES, forkT: T_FORK, rogalloPoint, wingPoint, wingChord,
      canopyPoint, initialState, motionBody, zoneOf, strand, lineRange, rigPassAt, twistPreview,
      addTwist, addFlip, addPass, validatePass, passPreview, evaluate, sectionAt, windings, measure, describe, validState,
      packHistory, unpackHistory, restore,
      simplify, tidy, randomTangle, nextStep, applyStep, actionGuide, levels: LEVELS,
    };
  }

  const api = { TAU, seededRandom, canopyPoint, rogalloPoint, wingPoint, wingChord, horizon150, davinciComma110, beamer3, blackoutPlus18, canopies, createModel };
  global.UntanglerTopology = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
