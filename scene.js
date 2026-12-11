function createUntanglerScene(host, model) {
  const {
    AmbientLight, BoxGeometry, BufferGeometry, CatmullRomCurve3, Color, ConeGeometry, CustomBlending,
    DirectionalLight, DoubleSide, GreaterDepth, Group, HemisphereLight,
    Line, LineBasicMaterial, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial,
    OrthographicCamera, Quaternion, Raycaster, Scene, SphereGeometry, Spherical, TorusGeometry,
    TubeGeometry, Vector2, Vector3, WebGLRenderer,
  } = THREE;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const toVector = point => new Vector3(point[0], point[1], point[2]);

  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setClearColor(0x151c22, 0);
  renderer.domElement.setAttribute('aria-label', 'Interactive 3D model of the ' + model.config.meta.name);
  host.prepend(renderer.domElement);

  const scene = new Scene();
  scene.add(new HemisphereLight(0xf6f7ff, 0x748391, 1.45));
  scene.add(new AmbientLight(0xffffff, 0.35));
  const sun = new DirectionalLight(0xffedda, 2.9);
  sun.position.set(-7, 7, 4);
  scene.add(sun);
  const fill = new DirectionalLight(0xb5d9ff, 0.85);
  fill.position.set(4, 1, -4);
  scene.add(fill);


  const camera = new OrthographicCamera(-7, 7, 7, -7, 0.1, 100);
  const homePoses = model.evaluate(model.initialState(true)).poses;
  const centerShift = new Vector3(0, -0.1, 0);
  const midpoint = list => toVector(list.canopy.position).add(toVector(list.rig.position)).multiplyScalar(0.5).add(centerShift);
  const homeTarget = midpoint(homePoses);
  const target = homeTarget.clone();
  const homeSpan = toVector(homePoses.canopy.position).distanceTo(toVector(homePoses.rig.position));
  const frameSize = homeSpan * 1.016;
  const lookMatrix = new Matrix4();
  let framed = false;
  const homeRotation = new Spherical(25, 1.6, 0.9);
  const rotation = homeRotation.clone();
  const zoomRange = { min: 0.42, max: 4.5 };
  let zoom = 1;
  let focus = null;
  let orbitPivot = null;
  let framingAspect = null;
  const ray = new Raycaster();
  ray.params.Line.threshold = 0.10;
  const canopy = new Group();
  const bodyMeshes = [];
  canopy.scale.fromArray(model.canopyFrame.scale);
  scene.add(canopy);

  function fabricMesh(rows, columns, vertex, color) {
    const positions = [];
    const colors = [];
    const index = [];
    rows.forEach((a, i) => columns.forEach((b, j) => {
      positions.push(...vertex(a, b));
      const tone = color(a, b);
      colors.push(tone.r, tone.g, tone.b);
      if (i && j) {
        const k = i * columns.length + j;
        index.push(k - columns.length - 1, k - 1, k - columns.length, k - columns.length, k - 1, k);
      }
    }));
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    const mesh = new Mesh(geometry, new MeshStandardMaterial({ vertexColors: true, roughness: 0.68, side: DoubleSide }));
    mesh.userData.object = 'canopy';
    canopy.add(mesh);
    bodyMeshes.push(mesh);
  }

  function buildWing() {
    const fabric = {
      white: new Color(0xe4e9ef), blue: new Color(0x1d5fd6), sky: new Color(0x9cc6f2),
      rib: new Color(0xd5dbe4), inside: new Color(0x223047), stabilizer: new Color(0x1b2129),
    };
    const ribs = 14;
    const noseBand = 0.16;
    const centerCell = 1 / 7;
    const corner = { chord: 0.03, height: 0.14 };
    const bulge = { up: 0.2, forward: 0.12 };
    const bay = u => Math.sqrt(Math.abs(Math.sin(Math.PI * (u + 1) * ribs / 2)));
    const thickness = (u, v) => 1.05 * (1 - 0.3 * u * u) * Math.max(0, 1 - v) ** 1.3 * (0.9 + 1.3 * v);
    const frontHeight = u => thickness(u, corner.chord);
    const wallTop = u => frontHeight(u) - corner.height;
    const inletTop = u => 0.55 * frontHeight(u);
    function upperHeight(u, v) {
      if (v >= corner.chord) return thickness(u, v);
      const angle = Math.acos(1 - v / corner.chord);
      return wallTop(u) + corner.height * Math.sin(angle);
    }
    function upperPoint(u, sample) {
      let v = sample.v ?? 0;
      let h;
      let up = 1;
      let forward = 0;
      let swell = 1;
      if (sample.wall !== undefined) {
        h = inletTop(u) + (wallTop(u) - inletTop(u)) * sample.wall;
        up = 0;
        forward = 1;
      } else if (sample.angle !== undefined) {
        v = corner.chord * (1 - Math.cos(sample.angle));
        h = wallTop(u) + corner.height * Math.sin(sample.angle);
        up = Math.sin(sample.angle);
        forward = Math.cos(sample.angle);
      } else {
        h = thickness(u, v);
        swell = h / frontHeight(u);
      }
      const point = model.canopyPoint(u, v, 0);
      point[1] += h + up * bulge.up * swell * bay(u);
      point[2] += forward * bulge.forward * swell * bay(u);
      return point;
    }
    function bottomPoint(u, v) {
      const point = model.canopyPoint(u, v, 0);
      point[1] -= 0.04 * (thickness(u, v) / frontHeight(u)) * bay(u);
      return point;
    }
    function ribPoint(u, v, side) {
      const point = model.canopyPoint(u, v, 0);
      point[1] += upperHeight(u, v) * side;
      return point;
    }
    const spanSteps = Array.from({ length: ribs * 6 + 1 }, (_, i) => -1 + 2 * i / (ribs * 6));
    const chordSteps = (from, to, count) => Array.from({ length: count + 1 }, (_, i) => from + (to - from) * (1 - Math.cos(Math.PI * i / count)) / 2);
    const upperPath = [
      ...[0, 0.25, 0.5, 0.75, 1].map(wall => ({ wall })),
      ...Array.from({ length: 8 }, (_, i) => ({ angle: (i + 1) / 8 * Math.PI / 2 })),
      ...chordSteps(corner.chord, noseBand, 6).slice(1).map(v => ({ v })),
      ...chordSteps(noseBand, 1, 26).slice(1).map(v => ({ v })),
    ];

    const inCenter = u => Math.abs(u) < centerCell - 1e-6;
    fabricMesh(spanSteps, upperPath, upperPoint,
      (u, sample) => (sample.v === undefined || sample.v < noseBand || inCenter(u) ? fabric.blue : fabric.white));
    fabricMesh(spanSteps, chordSteps(0, 1, 32), bottomPoint,
      (u, v) => (inCenter(u) ? fabric.blue : fabric.white.clone().lerp(fabric.sky, Math.max(0, 1 - v / 0.35))));
    const ribChord = [...chordSteps(0, corner.chord, 6), ...chordSteps(corner.chord, 1, 24).slice(1)];
    const span = [0, 1];
    for (let k = 0; k <= ribs; k++) {
      const u = -1 + 2 * k / ribs;
      const tip = k === 0 || k === ribs;
      fabricMesh(ribChord, span, (v, side) => ribPoint(u, v, side), () => (tip ? fabric.white : fabric.rib));
    }
    fabricMesh(spanSteps, span, (u, side) => ribPoint(u, 0.025, side), () => fabric.inside);
    for (const side of [-1, 1]) {
      fabricMesh(chordSteps(0.3, 0.8, 12), span, (v, drop) => {
        const point = model.canopyPoint(side, v, 0);
        point[1] -= drop * 0.26 * Math.sin(Math.PI * (v - 0.3) / 0.5);
        return point;
      }, () => fabric.stabilizer);
    }
  }

  function buildRound() {
    const { count, skirtRadius, apexDrop, unit } = model.config.round;
    const white = new Color(0xe9ecf1);
    const seam = new Color(0xc9d0da);
    const band = new Color(0x2a6fd8);
    const profile = s => {
      const p = [[skirtRadius, 0], [skirtRadius * 1.07, 1.0 * unit], [skirtRadius * 0.7, 2.0 * unit], [0, apexDrop]];
      const k = 1 - s;
      const mix = i => k ** 3 * p[0][i] + 3 * k * k * s * p[1][i] + 3 * k * s * s * p[2][i] + s ** 3 * p[3][i];
      return [mix(0), mix(1)];
    };
    const angleOf = g => (g + 0.5) * 2 * Math.PI / count;
    const across = Array.from({ length: 9 }, (_, i) => i / 8);
    const along = Array.from({ length: 29 }, (_, i) => i / 28);
    for (let gore = 0; gore < count; gore++) {
      fabricMesh(across, along, (w, s) => {
        const angle = angleOf(gore) + w * 2 * Math.PI / count;
        const [radius, height] = profile(s);
        const swell = 1 + 0.045 * Math.sin(Math.PI * w) * Math.sin(Math.PI * Math.min(1, s * 1.4));
        return [-radius * swell * Math.sin(angle), height + 0.12 * unit * Math.sin(Math.PI * w) * s * (1 - s), radius * swell * Math.cos(angle)];
      }, (w, s) => (s < 0.07 ? band : w < 0.06 || w > 0.94 ? seam : white));
    }
  }

  function buildRogallo() {
    const shape = model.config.rogallo;
    const red = new Color(0xd42a2f);
    const white = new Color(0xf1f2f5);
    const panels = 9;
    const along = Array.from({ length: 25 }, (_, i) => i / 24);
    const across = Array.from({ length: panels * 4 + 1 }, (_, i) => i / (panels * 4));
    for (const side of [-1, 1]) {
      fabricMesh(along, across, (p, q) => model.rogalloPoint(shape, p, q, side),
        (p, q) => (Math.min(panels - 1, Math.floor(q * panels)) % 2 === 0 ? red : white));
    }
  }

  function buildParaglider() {
    const shape = model.config.paraglider;
    const paint = {
      top: new Color(0x1b1e23), bottom: new Color(0xefece3), inside: new Color(0x0f1114), cyan: new Color(0x2fe3ef),
      seam: new Color(0x2a6f7a),
      bands: [0x1f6573, 0x27cf35, 0xf1e42a, 0xf08a1f, 0xe3271f, 0x8d2129, 0x6e1a20].map(hex => new Color(hex)),
    };
    const ribs = shape.ribs.map(rib => rib.y);
    const tipY = shape.tip.y;
    const edges = [...ribs, tipY];
    const cellOf = y => {
      let k = 0;
      while (k < edges.length - 2 && edges[k + 1] < y) k++;
      return k + (y - edges[k]) / (edges[k + 1] - edges[k]);
    };
    const across = [];
    for (let k = edges.length - 1; k > 0; k--) for (let i = 6; i > 0; i--) across.push(-(edges[k - 1] + (edges[k] - edges[k - 1]) * i / 6));
    across.push(0);
    for (let k = 1; k < edges.length; k++) for (let i = 1; i <= 6; i++) across.push(edges[k - 1] + (edges[k] - edges[k - 1]) * i / 6);
    const spaced = (from, to, count) => Array.from({ length: count + 1 }, (_, i) => from + (to - from) * (1 - Math.cos(Math.PI * i / count)) / 2);
    const profile = v => Math.max(0, 10 * (0.2969 * Math.sqrt(v) - 0.126 * v - 0.3516 * v * v + 0.2843 * v ** 3 - 0.1015 * v ** 4) / 1.0016);
    const chordAt = y => {
      const { le, te } = model.wingChord(shape, Math.abs(y));
      return { le, te, metres: (te - le) * shape.scale };
    };
    const cellBulge = y => Math.sin(Math.PI * (cellOf(Math.abs(y)) % 1));
    const side = y => (y < 0 ? -1 : 1);
    const at = (y, v, lift) => {
      const { le, te } = chordAt(y);
      return model.wingPoint(shape, le + v * (te - le), Math.abs(y), side(y), lift);
    };
    const thickness = (y, v) => {
      const { metres } = chordAt(y);
      const taper = (1 - 0.35 * (Math.abs(y) / tipY) ** 2) * Math.sqrt(clamp((tipY - Math.abs(y)) / (tipY - ribs.at(-1)), 0, 1));
      return metres * taper * (0.15 * profile(v) + 0.028 * cellBulge(y) * (0.35 + 0.65 * profile(v)));
    };
    const band = (y, v) => {
      const position = cellOf(Math.abs(y)) - 5.2 + 1.8 * v;
      if (position < 0) return null;
      const index = Math.floor(position / 2.7);
      if (index >= paint.bands.length || position - 2.7 * index > 1.7) return null;
      return paint.bands[index];
    };
    const topColor = (y, v) => {
      const cell = cellOf(Math.abs(y));
      const tint = band(y, v);
      if (tint) return tint;
      if (cell < 5 && v > 0.1 && v < 0.16 && cell % 1 > 0.25 && cell % 1 < 0.8) return paint.cyan;
      if (cell > 21 && v > 0.32 && v < 0.37) return paint.cyan;
      return paint.top;
    };
    const bottomColor = (y, v) => {
      const cell = cellOf(Math.abs(y));
      if (v < 0.14) return band(y, 0) ?? paint.top;
      if (cell > 9 && v < 0.19) return paint.seam;
      return paint.bottom;
    };
    const intake = 0.035;
    fabricMesh(across, spaced(0, 1, 40), (y, v) => at(y, v, thickness(y, v)), topColor);
    fabricMesh(across, spaced(intake, 1, 30), (y, v) => {
      const { metres } = chordAt(y);
      return at(y, v, -0.012 * metres * cellBulge(y) * Math.sin(Math.PI * v));
    }, bottomColor);
    fabricMesh(across, [0, 1], (y, h) => at(y, 0.12, h * thickness(y, 0.12)), () => paint.inside);
  }

  if (model.config.round) buildRound();
  else if (model.config.rogallo) buildRogallo();
  else if (model.config.paraglider) buildParaglider();
  else buildWing();

  function makeRiser(key, side) {
    const group = new Group();
    scene.add(group);
    const nylon = new MeshStandardMaterial({ color: 0x293140, roughness: 0.97 });
    const metal = new MeshStandardMaterial({ color: 0x97a8bc, metalness: 0.6, roughness: 0.32 });
    const fabric = new MeshStandardMaterial({ color: 0xea4b3d, roughness: 0.83 });
    const accent = new MeshBasicMaterial({ color: side < 0 ? '#ffc078' : '#6eddd6' });
    function add(mesh, position) {
      mesh.position.set(...position);
      mesh.userData.object = key;
      group.add(mesh);
      bodyMeshes.push(mesh);
      return mesh;
    }
    const links = model.config.riserLinks ?? [0.16, -0.16];
    const strapDepth = links.length > 2 ? 0.035 : 0.06;
    add(new Mesh(new BoxGeometry(0.19, 0.88, 0.072), nylon), [0, -0.19, 0]);
    for (const depth of links) {
      const strap = add(new Mesh(new BoxGeometry(0.18, 0.58, strapDepth), nylon), [0, 0, depth / 2]);
      strap.rotation.x = 0.30 * depth / 0.16;
      add(new Mesh(new BoxGeometry(0.25, 0.08, 0.08), metal), [0, 0.27, depth]);
    }
    add(new Mesh(new BoxGeometry(0.146, 0.20, 0.013), accent), [0, 0.12, 0.043]);
    const buckle = add(new Mesh(new TorusGeometry(0.131, 0.033, 8, 20), metal), [0, -0.69, 0]);
    buckle.scale.y = 1.28;
    const toggle = add(new Mesh(new TorusGeometry(0.1, 0.03, 8, 24), fabric), [0, 0.135, Math.min(...links) - 0.045]);
    toggle.scale.y = 1.35;
    toggle.rotation.x = -0.30;
    return group;
  }

  function makeSingleRiser(key) {
    const group = new Group();
    scene.add(group);
    const nylon = new MeshStandardMaterial({ color: 0x293140, roughness: 0.97 });
    const metal = new MeshStandardMaterial({ color: 0x97a8bc, metalness: 0.6, roughness: 0.32 });
    for (const [mesh, position] of [
      [new Mesh(new BoxGeometry(0.16, 0.72, 0.06), nylon), [0, -0.1, 0]],
      [new Mesh(new TorusGeometry(0.085, 0.024, 8, 20), metal), [0, 0.27, 0]],
    ]) {
      mesh.position.set(...position);
      mesh.userData.object = key;
      group.add(mesh);
      bodyMeshes.push(mesh);
    }
    return group;
  }

  const single = Boolean(model.config.singleRiser);
  const bodies = single
    ? { canopy, left: makeSingleRiser('left'), right: new Group() }
    : { canopy, left: makeRiser('left', -1), right: makeRiser('right', 1) };
  const harness = new Group();
  scene.add(harness);
  bodies.risers = harness;
  const harnessUp = new Vector3(0, 1, 0);
  const fabricOf = (color, roughness = 0.9) => new MeshStandardMaterial({ color, roughness });
  const steel = new MeshStandardMaterial({ color: 0xb8c2cc, metalness: 0.75, roughness: 0.3 });
  function harnessMesh(geometry, position, material, rotation = [0, 0, 0], scale = [1, 1, 1]) {
    const mesh = new Mesh(geometry, material);
    mesh.position.fromArray(position);
    mesh.rotation.set(...rotation);
    mesh.scale.fromArray(scale);
    mesh.userData.object = 'risers';
    harness.add(mesh);
    bodyMeshes.push(mesh);
    return mesh;
  }
  function harnessPart(size, position, material) {
    return harnessMesh(new BoxGeometry(...size), position, material);
  }
  function roundedBlock(width, height, depth, radius) {
    const shape = new THREE.Shape();
    const [w, h] = [width / 2 - radius, height / 2 - radius];
    shape.moveTo(-w, -h - radius);
    shape.lineTo(w, -h - radius);
    shape.quadraticCurveTo(w + radius, -h - radius, w + radius, -h);
    shape.lineTo(w + radius, h);
    shape.quadraticCurveTo(w + radius, h + radius, w, h + radius);
    shape.lineTo(-w, h + radius);
    shape.quadraticCurveTo(-w - radius, h + radius, -w - radius, h);
    shape.lineTo(-w - radius, -h);
    shape.quadraticCurveTo(-w - radius, -h - radius, -w, -h - radius);
    const bevel = Math.min(radius, depth / 3);
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: depth - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 4, curveSegments: 8 });
    geometry.center();
    geometry.computeVertexNormals();
    return geometry;
  }
  function strapBetween(from, to, material, width = 0.13, thickness = 0.05) {
    const start = new Vector3(...from);
    const end = new Vector3(...to);
    const mesh = harnessMesh(new BoxGeometry(width, 1, thickness), start.clone().lerp(end, 0.5).toArray(), material);
    mesh.scale.y = start.distanceTo(end);
    mesh.quaternion.setFromUnitVectors(harnessUp, end.clone().sub(start).normalize());
    return mesh;
  }

  function buildSkydiveRig() {
    const black = fabricOf(0x1b1e23);
    const accent = fabricOf(0x2456c9, 0.8);
    const binding = fabricOf(0x8a929c);
    const strap = fabricOf(0x24282f, 0.97);
    const pad = fabricOf(0x30353d);
    harnessMesh(roundedBlock(1.36, 1.62, 0.42, 0.2), [0, -0.66, -0.5], black);
    harnessMesh(roundedBlock(1.24, 0.5, 0.08, 0.14), [0, -0.16, -0.73], accent);
    harnessMesh(roundedBlock(1.24, 0.06, 0.09, 0.03), [0, -0.44, -0.74], binding);
    harnessMesh(roundedBlock(1.18, 0.9, 0.06, 0.16), [0, -0.94, -0.72], black);
    for (const side of [-1, 1]) harnessMesh(roundedBlock(0.1, 1.5, 0.36, 0.05), [side * 0.66, -0.66, -0.5], accent);
    harnessMesh(roundedBlock(0.5, 0.26, 0.06, 0.08), [0, -1.32, -0.74], strap);
    harnessMesh(new THREE.CylinderGeometry(0.035, 0.035, 0.22, 10), [0.2, -1.38, -0.78], fabricOf(0x3b4048), [0, 0, Math.PI / 2]);
    harnessMesh(new SphereGeometry(0.07, 14, 10), [0.34, -1.38, -0.78], fabricOf(0xd8dde3, 0.5));
    harnessMesh(roundedBlock(0.24, 0.08, 0.05, 0.02), [0, 0.1, -0.74], fabricOf(0xd1252b, 0.7));
    harnessMesh(roundedBlock(1.1, 1.3, 0.08, 0.18), [0, -0.62, -0.27], pad);
    for (const side of [-1, 1]) {
      strapBetween([side * 0.95, 0.02, 0], [side * 0.6, 0.18, -0.3], strap);
      strapBetween([side * 0.62, -1.36, 0.06], [side * 0.62, -1.3, -0.3], strap);
      harnessMesh(new TorusGeometry(0.075, 0.022, 8, 18), [side * 0.62, -1.36, 0.06], steel, [0, Math.PI / 2, 0]);
    }
    strapBetween([-0.84, -0.48, 0.04], [0.84, -0.48, 0.04], strap, 0.1, 0.04);
    harnessMesh(new BoxGeometry(0.16, 0.12, 0.05), [0, -0.48, 0.07], steel);
    harnessMesh(roundedBlock(0.16, 0.26, 0.09, 0.07), [0.86, -0.72, 0.1], fabricOf(0xd1252b, 0.7));
    harnessMesh(new TorusGeometry(0.08, 0.02, 8, 18), [-0.86, -0.72, 0.1], steel);
    return { strapEnd: side => new Vector3(side * 0.62, -1.36, 0.06) };
  }

  function buildAcroHarness() {
    const petrol = fabricOf(0x1d5963, 0.85);
    const dark = fabricOf(0x161a1f);
    const mesh = fabricOf(0xb6bcc3, 0.95);
    const strap = fabricOf(0xa9b0b8, 0.9);
    const lime = fabricOf(0x9be22d, 0.6);
    const white = fabricOf(0xf2f4f6, 0.6);
    const profile = new THREE.Shape();
    profile.moveTo(-0.5, 1.08);
    profile.quadraticCurveTo(-0.64, 0.4, -0.66, -0.4);
    profile.quadraticCurveTo(-0.66, -1.02, -0.1, -1.02);
    profile.lineTo(0.42, -0.96);
    profile.quadraticCurveTo(0.66, -0.92, 0.64, -0.62);
    profile.lineTo(0.6, -0.5);
    profile.lineTo(-0.22, -0.46);
    profile.quadraticCurveTo(-0.34, -0.44, -0.34, -0.3);
    profile.lineTo(-0.3, 1.04);
    profile.quadraticCurveTo(-0.4, 1.14, -0.5, 1.08);
    const shell = new THREE.ExtrudeGeometry(profile, { depth: 1.56, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 4, curveSegments: 10 });
    shell.rotateY(-Math.PI / 2);
    shell.translate(0.78, 0, 0);
    shell.computeVertexNormals();
    harnessMesh(shell, [0, 0, 0], petrol);
    harnessMesh(new BoxGeometry(1.36, 1.4, 0.04), [0, 0.32, -0.24], mesh);
    harnessMesh(new BoxGeometry(1.36, 0.04, 0.78), [0, -0.4, 0.17], mesh);
    harnessMesh(new SphereGeometry(1, 28, 18), [0, 0.28, -0.62], petrol, [0, 0, 0], [0.6, 0.72, 0.22]);
    harnessMesh(new TorusGeometry(1, 0.035, 8, 48), [0, 0.28, -0.7], white, [0, 0, 0], [0.5, 0.62, 1]);
    harnessMesh(roundedBlock(1.3, 0.3, 0.3, 0.12), [0, -0.92, -0.22], dark);
    for (const side of [-1, 1]) {
      harnessMesh(roundedBlock(0.62, 0.66, 0.06, 0.1), [side * 0.86, -0.16, 0.02], dark, [0, Math.PI / 2, 0]);
      strapBetween([side * 0.4, 1.06, -0.32], [side * 0.48, 0.34, 0.02], strap);
      strapBetween([side * 0.48, 0.34, 0.02], [side * 0.86, 0.02, 0.02], strap);
      harnessMesh(new TorusGeometry(0.1, 0.022, 8, 20), [side * 0.92, -0.5, 0.3], lime, [0, Math.PI / 2, 0]);
    }
    strapBetween([-0.5, 0.36, 0.04], [0.5, 0.36, 0.04], strap, 0.09, 0.04);
    harnessMesh(new BoxGeometry(0.14, 0.11, 0.05), [0, 0.36, 0.07], steel);
    return { strapEnd: side => new Vector3(side * 0.86, -0.05, 0.02) };
  }

  function buildSchematicPack() {
    const packMaterial = fabricOf(0x566579, 0.92);
    const webbing = fabricOf(0x384252, 0.97);
    harnessPart([1.08, 1.02, 0.46], [0, -0.58, -0.16], packMaterial);
    harnessPart([1.01, 0.39, 0.08], [0, -0.33, -0.40], webbing);
    harnessPart([0.95, 0.12, 0.08], [0, -0.89, 0.08], webbing);
    return { strapEnd: side => new Vector3(side * 0.41, -0.45, 0.08), material: webbing };
  }

  const rigBuilders = { skydive: buildSkydiveRig, paraglider: buildAcroHarness };
  const rig = (rigBuilders[model.config.harness] ?? buildSchematicPack)();
  const straps = [-1, 1].map(() => harnessPart([0.15, 1, 0.09], [0, 0, 0], rig.material ?? fabricOf(0x24282f, 0.97)));
  const crossbrace = new Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1, 8), new MeshStandardMaterial({ color: 0x1d232b, roughness: 0.9 }));
  crossbrace.userData.object = 'risers';
  crossbrace.visible = Boolean(model.config.fixedRisers);
  scene.add(crossbrace);
  if (crossbrace.visible) bodyMeshes.push(crossbrace);
  const bodyMaterials = new Map(bodyMeshes.map(mesh => [
    mesh.material, { object: mesh.userData.object, color: mesh.material.color.clone() },
  ]));
  const objectTint = new Color();

  const stemBranches = new Map(model.stems.map(stem => [stem.id, stem.leaves]));
  const soleStem = new Map(model.leaves
    .filter(leaf => leaf.stemIds.length === 1 && stemBranches.get(leaf.stem).length === 1)
    .map(leaf => [leaf.id, leaf.stem]));
  const wholeLine = id => [id, ...(stemBranches.get(id) ?? []), ...(soleStem.has(id) ? [soleStem.get(id)] : [])];
  const fanPaths = new Map();
  const threads = new Map();
  function makeThread(id, colorToken) {
    const thread = new Line(new BufferGeometry(), new LineBasicMaterial({ transparent: true, opacity: 0.91 }));
    thread.userData.line = id;
    thread.userData.colorToken = colorToken;
    scene.add(thread);
    threads.set(id, thread);
  }
  for (const stem of model.stems) makeThread(stem.id, model.config.colorLower || model.config.cascades === false ? model.groups[stem.group].color : '--line-lower');
  for (const leaf of model.leaves) makeThread(leaf.id, model.groups[leaf.group].color);

  const attachments = new Group();
  attachments.visible = false;
  scene.add(attachments);
  const markerGeometry = new SphereGeometry(1, 10, 8);
  const markers = new Map();
  for (const leaf of model.leaves) {
    const marker = new Mesh(markerGeometry, new MeshBasicMaterial({ depthTest: false, depthWrite: false, transparent: true }));
    marker.renderOrder = 1;
    attachments.add(marker);
    markers.set(leaf.id, marker);
  }

  const drawOrder = { hiddenArrow: 1, arrow: 2, lines: 3 };
  const cutMaterial = new MeshBasicMaterial();
  const hiddenCutMaterial = new MeshBasicMaterial({ blending: CustomBlending, opacity: 0.35, depthFunc: GreaterDepth, depthWrite: false });
  const arrowSize = { line: 0.024, radius: 0.1, length: 0.38 };
  const cut = new Group();
  cut.visible = false;
  scene.add(cut);

  const badges = ['left', 'right'].map(name => host.querySelector('[data-badge="' + name + '"]'));
  const opBadges = [];
  let marks = [];
  const clickableLines = [...threads.values()];
  const curves = new Map();
  const highlights = new Map();
  let knot = null;
  let glide = null;
  let ownAngle = null;
  const knotGroup = new Group();
  scene.add(knotGroup);
  let selectionColors = [];
  let inspectColor = '#ffffff';
  let inspected = [];
  let selection = { entry: [], exit: [] };
  let faded = new Set();
  let hovering = null;
  let selectedObject = 'canopy';
  let connected = true;
  let tilt = null;
  let poses = null;

  function objectIsSelected(object) {
    return object === selectedObject || (selectedObject === 'risers' && object !== 'canopy');
  }

  function updateObjectHighlight() {
    for (const [material, { object, color }] of bodyMaterials) {
      material.color.copy(color);
      if (objectIsSelected(object)) material.color.lerp(objectTint, object === 'canopy' ? 0.075 : 0.16);
    }
    for (const badge of badges) badge.classList.toggle('is-selected', objectIsSelected(badge.dataset.badge));
  }

  function setSelectedObject(object) {
    if (selectedObject === object) return;
    selectedObject = object;
    updateObjectHighlight();
    render();
  }

  function mergeGeometries(list) {
    const merged = new BufferGeometry();
    const index = [];
    let offset = 0;
    for (const name of ['position', 'normal', 'uv']) {
      const arrays = list.map(geometry => geometry.getAttribute(name).array);
      const data = new Float32Array(arrays.reduce((sum, array) => sum + array.length, 0));
      let at = 0;
      for (const array of arrays) {
        data.set(array, at);
        at += array.length;
      }
      merged.setAttribute(name, new THREE.Float32BufferAttribute(data, list[0].getAttribute(name).itemSize));
    }
    for (const geometry of list) {
      for (const i of geometry.index.array) index.push(i + offset);
      offset += geometry.getAttribute('position').count;
      geometry.dispose();
    }
    merged.setIndex(index);
    return merged;
  }

  function highlightGeometry(id, curve) {
    const parts = [new TubeGeometry(curve, curve.points.length, 0.023, 6, false)];
    const fan = fanPaths.get(id);
    if (fan) {
      const path = new THREE.CurvePath();
      for (let i = 1; i < fan.length; i++) path.add(new THREE.LineCurve3(fan[i - 1], fan[i]));
      parts.push(new TubeGeometry(path, 4 * (fan.length - 1), 0.023, 6, false));
    }
    return parts.length > 1 ? mergeGeometries(parts) : parts[0];
  }

  function updateHighlights() {
    const colors = new Map();
    const paint = (id, color) => {
      for (const part of wholeLine(id)) colors.set(part, color);
    };
    inspected.forEach(id => paint(id, inspectColor));
    selection.entry.forEach(id => id && paint(id, selectionColors[0]));
    selection.exit.forEach(id => id && paint(id, selectionColors[1]));
    if (hovering && !colors.has(hovering)) paint(hovering, threads.get(hovering).material.color);
    for (const [id, line] of threads) line.material.opacity = colors.has(id) ? 1 : knot || faded.has(id) ? 0.2 : 0.91;
    for (const [id, mesh] of highlights) {
      if (colors.has(id)) continue;
      scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
      highlights.delete(id);
    }
    for (const [id, color] of colors) {
      const curve = curves.get(id);
      if (!curve) continue;
      const mesh = highlights.get(id);
      if (mesh) {
        mesh.material.color.set(color);
        if (mesh.userData.curve === curve) continue;
        mesh.geometry.dispose();
        mesh.geometry = highlightGeometry(id, curve);
        mesh.userData.curve = curve;
      } else {
        const highlight = new Mesh(highlightGeometry(id, curve), new MeshBasicMaterial({ color }));
        highlight.userData.curve = curve;
        highlight.renderOrder = drawOrder.lines;
        scene.add(highlight);
        highlights.set(id, highlight);
      }
    }
  }

  function drawKnot() {
    for (const mesh of [...knotGroup.children]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
      knotGroup.remove(mesh);
    }
    if (!knot) return;
    const [low, high] = marks[knot.index]?.range ?? knot.range;
    const margin = (high - low) * 0.3;
    for (const [index, ids] of [knot.first, knot.second].entries()) {
      for (const id of ids) {
        const points = (curves.get(id)?.points ?? []).filter(point => point.y >= low - margin && point.y <= high + margin);
        if (points.length < 2) continue;
        const curve = new CatmullRomCurve3(points);
        const tube = new Mesh(new TubeGeometry(curve, points.length * 2, 0.026, 6, false), new MeshBasicMaterial({ color: selectionColors[index] }));
        tube.renderOrder = drawOrder.lines;
        knotGroup.add(tube);
      }
    }
  }

  function setKnot(next) {
    if (!knot && !next) return;
    if (!knot) ownAngle = { theta: rotation.theta, phi: rotation.phi };
    knot = next;
    drawKnot();
    updateHighlights();
    glideToKnot();
    render();
  }

  function placeBodies() {
    const yawTo = angle => -angle;
    canopy.position.fromArray(poses.canopy.position);
    canopy.rotation.set(0, yawTo(poses.canopy.yaw), 0);
    for (const key of ['left', 'right']) {
      bodies[key].position.fromArray(poses[key].position);
      bodies[key].rotation.set(0, yawTo(poses[key].yaw), 0);
    }
    harness.visible = connected;
    const left = toVector(poses.left.position);
    const right = toVector(poses.right.position);
    if (crossbrace.visible) {
      const lift = new Vector3(0, model.config.linkHeight, 0);
      const from = left.clone().add(lift);
      const to = right.clone().add(lift);
      crossbrace.position.copy(from).lerp(to, 0.5);
      crossbrace.scale.y = from.distanceTo(to);
      crossbrace.quaternion.setFromUnitVectors(harnessUp, to.clone().sub(from).normalize());
    }
    const span = left.distanceTo(right);
    harness.position.fromArray(poses.rig.position).add(new Vector3(0, -0.69, 0));
    harness.rotation.set(0, yawTo(poses.rig.yaw), 0);
    straps.forEach((strap, index) => {
      const side = index === 0 ? -1 : 1;
      const start = new Vector3(side * span / 2, 0, 0);
      const end = rig.strapEnd(side);
      const direction = end.clone().sub(start);
      strap.position.copy(start).lerp(end, 0.5);
      strap.scale.y = direction.length();
      strap.quaternion.setFromUnitVectors(harnessUp, direction.normalize());
    });
    if (tilt) {
      for (const key of tilt.objects) {
        const body = bodies[key];
        if (key === 'canopy') body.rotateOnWorldAxis(tilt.axis, tilt.angle);
        else {
          const pivot = harness.visible && key !== 'canopy' ? harness.position.clone() : body.position.clone();
          body.position.sub(pivot).applyAxisAngle(tilt.axis, tilt.angle).add(pivot);
          body.rotateOnWorldAxis(tilt.axis, tilt.angle);
        }
      }
    }
  }

  function fanWalk(node, segments) {
    const walk = [];
    for (const [from, to] of segments) {
      if (from.distanceTo(node) > 1e-6) continue;
      walk.push(to, ...fanWalk(to, segments), node);
    }
    return walk;
  }

  function update(evaluation, isConnected) {
    connected = isConnected;
    poses = evaluation.poses;
    orbitPivot = null;
    if (focus) focus.settled = false;
    marks = evaluation.marks ?? [];
    if (!framed) {
      frameSystem();
      framed = true;
    }
    while (opBadges.length < marks.length) {
      const badge = document.createElement('span');
      badge.className = 'op-badge';
      badge.setAttribute('aria-hidden', 'true');
      host.append(badge);
      opBadges.push(badge);
    }
    placeBodies();
    for (const zone of ['lower', 'upper']) {
      for (const [id, path] of evaluation[zone]) {
        const points = path.map(toVector);
        const fan = fanWalk(points.at(-1), (evaluation.fans?.get(id) ?? []).map(segment => segment.map(toVector)));
        if (fan.length) fanPaths.set(id, [points.at(-1), ...fan]);
        threads.get(id).geometry.dispose();
        threads.get(id).geometry = new BufferGeometry().setFromPoints([...points, ...fan]);
        curves.set(id, new CatmullRomCurve3(points));
        if (zone === 'upper') markers.get(id).position.copy(points.at(-1));
      }
    }
    updateHighlights();
    drawKnot();
    render();
  }

  function setTilt(next) {
    tilt = next;
    if (poses) placeBodies();
    render();
  }

  function setSelection(next) {
    selection = { entry: [...next.entry], exit: [...next.exit] };
    updateHighlights();
    render();
  }

  function setFaded(ids) {
    if (!ids.length && !faded.size) return;
    faded = new Set(ids.flatMap(wholeLine));
    updateHighlights();
    render();
  }

  function clearArrow() {
    for (const child of [...cut.children]) {
      child.geometry.dispose();
      cut.remove(child);
    }
  }

  function addArrow(line, base, direction, headLength) {
    const cone = new ConeGeometry(arrowSize.radius, headLength, 16);
    cone.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction));
    cone.translate(...base.clone().addScaledVector(direction, headLength / 2).toArray());
    for (const geometry of [line, cone]) {
      for (const [material, order] of [[hiddenCutMaterial, drawOrder.hiddenArrow], [cutMaterial, drawOrder.arrow]]) {
        const mesh = new Mesh(geometry, material);
        mesh.renderOrder = order;
        cut.add(mesh);
      }
    }
  }

  function setCut(points) {
    clearArrow();
    cut.visible = Boolean(points);
    if (points) {
      const path = points.map(toVector);
      const to = path.at(-1);
      const direction = to.clone().sub(path.at(-2));
      const headLength = Math.min(arrowSize.length, direction.length() * 0.35);
      direction.normalize();
      const base = to.clone().addScaledVector(direction, -headLength);
      const curve = new CatmullRomCurve3([...path.slice(0, -1), base], false, 'catmullrom', 0.1);
      addArrow(new TubeGeometry(curve, 12 * path.length, arrowSize.line, 8, false), base, direction, headLength);
    }
    render();
  }

  function setArc(arc) {
    clearArrow();
    cut.visible = Boolean(arc);
    if (arc) {
      const center = toVector(arc.center);
      const sweep = (arc.clockwise ? 1 : -1) * Math.PI * 1.6;
      const start = -Math.PI / 2 - sweep / 2;
      const points = [];
      for (let i = 0; i <= 48; i++) {
        const angle = start + sweep * i / 48;
        points.push(new Vector3(center.x + arc.radius * Math.cos(angle), center.y, center.z + arc.radius * Math.sin(angle)));
      }
      const tip = points.at(-1);
      const direction = tip.clone().sub(points.at(-3)).normalize();
      const headLength = arrowSize.length;
      const base = tip.clone().addScaledVector(direction, -headLength);
      points[points.length - 1] = base;
      addArrow(new TubeGeometry(new CatmullRomCurve3(points), 64, arrowSize.line, 8, false), base, direction, headLength);
    }
    render();
  }

  function setCanopyScale(scale) {
    canopy.scale.fromArray(scale);
    render();
  }

  function setInspected(ids) {
    inspected = [...ids];
    updateHighlights();
    render();
  }

  function setHover(id) {
    if (id === hovering) return;
    hovering = id;
    updateHighlights();
    render();
  }

  function showAttachments(visible) {
    attachments.visible = visible;
    render();
  }

  function updateTheme() {
    const style = getComputedStyle(host);
    const color = token => style.getPropertyValue(token).trim();
    selectionColors = ['--line-first', '--line-second'].map(color);
    inspectColor = color('--line-inspect');
    objectTint.set(color('--focus'));
    updateObjectHighlight();
    for (const material of [cutMaterial, hiddenCutMaterial]) material.color.set(color('--arrow'));
    for (const thread of threads.values()) thread.material.color.set(color(thread.userData.colorToken));
    for (const [id, marker] of markers) marker.material.color.copy(threads.get(id).material.color);
    updateHighlights();
    drawKnot();
    render();
  }

  function render() {
    const { width, height } = host.getBoundingClientRect();
    if (!width || !height) return;
    const bounds = frameSize / zoom;
    const frameHeight = framingAspect ? Math.min(height, width / framingAspect) : height;
    const frameWidth = framingAspect ? frameHeight * framingAspect : width;
    const scale = Math.max(bounds / frameHeight, bounds * 0.92 / frameWidth);
    camera.left = -width * scale;
    camera.right = -camera.left;
    camera.top = height * scale;
    camera.bottom = -camera.top;
    camera.position.setFromSpherical(rotation).add(target);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    if (attachments.visible) {
      const chosen = new Set([...selection.entry, ...selection.exit]);
      for (const [id, marker] of markers) {
        const active = chosen.has(id) || id === hovering;
        marker.scale.setScalar(scale * (active ? 11 : 7));
        marker.renderOrder = active ? 2 : 1;
      }
    }
    renderer.render(scene, camera);
    for (const [index, badge] of badges.entries()) {
      const key = index === 0 ? 'left' : 'right';
      const point = new Vector3(index === 0 ? -0.4 : 0.4, -0.51, 0.07)
        .applyQuaternion(bodies[key].quaternion).add(bodies[key].position).project(camera);
      badge.style.left = ((point.x + 1) * width / 2) + 'px';
      badge.style.top = ((1 - point.y) * height / 2) + 'px';
      badge.hidden = single || Math.abs(point.x) > 0.91 || Math.abs(point.y) > 0.87;
    }
    opBadges.forEach((badge, index) => {
      const mark = marks[index];
      if (!mark) {
        badge.hidden = true;
        return;
      }
      const point = toVector(mark.position).project(camera);
      badge.textContent = mark.label;
      badge.classList.toggle('is-next', knot?.index === index);
      badge.classList.toggle('is-faded', Boolean(knot) && knot.index !== index);
      badge.style.left = ((point.x + 1) * width / 2) + 'px';
      badge.style.top = ((1 - point.y) * height / 2) + 'px';
      badge.hidden = Math.abs(point.x) > 0.95 || Math.abs(point.y) > 0.95;
    });
  }

  new ResizeObserver(() => {
    renderer.setSize(host.clientWidth, host.clientHeight, false);
    render();
  }).observe(host);

  function setFramingAspect(aspect) {
    framingAspect = aspect;
    render();
  }

  function systemCenter() {
    return poses ? midpoint(poses) : homeTarget.clone();
  }

  function systemSpan() {
    return poses ? toVector(poses.canopy.position).distanceTo(toVector(poses.rig.position)) : homeSpan;
  }

  function sightLine() {
    return new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  }

  function systemInView() {
    const aside = systemCenter().sub(target).projectOnPlane(sightLine()).length();
    return aside + systemSpan() / 2 < 0.9 * frameSize / zoom;
  }

  function viewedPoint() {
    const sight = sightLine();
    const depthOf = point => point.clone().sub(target).dot(sight);
    const atDepth = depth => target.clone().addScaledVector(sight, depth);
    const [hit] = pickAt(new Vector2(), bodyMeshes);
    if (hit) {
      const object = hit.object.userData.object;
      if (object === 'canopy') return atDepth(depthOf(hit.point));
      return atDepth(depthOf((connected ? harness : bodies[object]).position));
    }
    const bounds = frameSize / zoom;
    const parts = connected ? [harness] : [bodies.left, bodies.right];
    const seen = [...parts.map(part => part.position), ...[...curves.values()].flatMap(curve => curve.points)]
      .map(point => {
        const depth = depthOf(point);
        return { depth, aside: Math.sqrt(Math.max(point.distanceToSquared(target) - depth * depth, 0)) };
      });
    const nearest = seen.reduce((least, { aside }) => Math.min(least, aside), Infinity);
    if (nearest > bounds * 0.5) return null;
    const around = seen.filter(({ aside }) => aside <= Math.max(nearest, bounds * 0.25));
    return atDepth(around.reduce((sum, { depth }) => sum + depth, 0) / around.length);
  }

  function settleFocus() {
    if (focus.settled) return true;
    const point = viewedPoint();
    if (!point) return false;
    target.copy(point);
    focus.point.copy(point);
    focus.settled = true;
    return true;
  }

  function pickPivot() {
    if (focus && !systemInView()) {
      const viewed = zoom < focus.zoom ? viewedPoint() : settleFocus() && target.clone();
      if (viewed) return viewed;
    }
    if (focus && zoom >= focus.zoom) focus.settled = false;
    return systemCenter();
  }

  function frameSystem() {
    focus = null;
    orbitPivot = null;
    target.copy(systemCenter());
    zoom = clamp(homeSpan / systemSpan(), zoomRange.min, 1);
  }

  function stopGlide() {
    cancelAnimationFrame(glide);
    glide = null;
  }

  function sideTheta(arrow) {
    const heading = Math.atan2(arrow.at(-1)[0] - arrow[0][0], arrow.at(-1)[2] - arrow[0][2]);
    const offset = rotation.theta - heading;
    const nearest = offset - Math.PI * Math.round(offset / Math.PI);
    const least = Math.PI * 0.28;
    return Math.abs(nearest) >= least ? rotation.theta : rotation.theta - nearest + (nearest < 0 ? -least : least);
  }

  function glideToKnot() {
    stopGlide();
    const from = { target: target.clone(), zoom, theta: rotation.theta, phi: rotation.phi };
    frameSystem();
    const to = { target: target.clone(), zoom, theta: rotation.theta, phi: rotation.phi };
    if (knot) {
      const bottom = poses.rig.position[1] - 1.4;
      const top = knot.range[1] + 0.5;
      to.target.y = (bottom + top) / 2;
      to.zoom = clamp(homeSpan / (top - bottom), to.zoom, 2.1);
      to.phi = Math.min(rotation.phi, Math.PI * 0.44);
      if (knot.arrow) to.theta = sideTheta(knot.arrow);
      focus = { point: to.target.clone(), zoom: to.zoom, settled: true };
    } else if (ownAngle) Object.assign(to, ownAngle);
    const length = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 600;
    const start = performance.now();
    const step = now => {
      const t = length ? clamp((now - start) / length, 0, 1) : 1;
      const eased = t * t * (3 - 2 * t);
      target.lerpVectors(from.target, to.target, eased);
      zoom = from.zoom + (to.zoom - from.zoom) * eased;
      rotation.theta = from.theta + (to.theta - from.theta) * eased;
      rotation.phi = from.phi + (to.phi - from.phi) * eased;
      render();
      glide = t < 1 ? requestAnimationFrame(step) : null;
    };
    step(start);
  }

  function orientation(spherical) {
    const eye = new Vector3().setFromSpherical(spherical);
    return new Quaternion().setFromRotationMatrix(lookMatrix.lookAt(eye, new Vector3(), camera.up));
  }

  function setView(view) {
    stopGlide();
    ownAngle = null;
    frameSystem();
    if (view === 'top') rotation.set(25, 0.015, 0);
    else if (view === 'front') rotation.set(25, Math.PI / 2, 0);
    else rotation.copy(homeRotation);
    render();
  }

  function orbit(dx, dy) {
    stopGlide();
    ownAngle = null;
    orbitPivot ??= pickPivot();
    const before = orientation(rotation).invert();
    rotation.theta -= dx * 0.009;
    rotation.phi = clamp(rotation.phi - dy * 0.009, 0.015, Math.PI - 0.015);
    target.sub(orbitPivot).applyQuaternion(before).applyQuaternion(orientation(rotation)).add(orbitPivot);
    if (focus && zoom >= focus.zoom) focus.point.copy(target);
    render();
  }

  function screenOffset(dx, dy, depth = false) {
    const ratioX = (camera.right - camera.left) / Math.max(host.clientWidth, 1);
    const ratioY = (camera.top - camera.bottom) / Math.max(host.clientHeight, 1);
    return new Vector3(dx * ratioX, depth ? 0 : -dy * ratioY, depth ? dy * ratioY : 0).applyQuaternion(camera.quaternion);
  }

  function screenAxes() {
    const right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const toward = new Vector3(0, 0, 1).applyQuaternion(camera.quaternion);
    return { right, toward };
  }

  function pan(dx, dy) {
    stopGlide();
    target.sub(screenOffset(dx, dy));
    focus = { point: target.clone(), zoom, settled: false };
    orbitPivot = null;
    render();
  }

  function changeZoom(amount) {
    stopGlide();
    const before = zoom;
    zoom = clamp(zoom * amount, zoomRange.min, zoomRange.max);
    orbitPivot = null;
    const progress = limit => clamp(Math.log(zoom / before) / Math.log(limit / before), 0, 1);
    if (zoom < before) {
      if (focus && before >= focus.zoom) settleFocus();
      target.lerp(systemCenter(), progress(zoomRange.min));
    } else if (focus) {
      if (before < focus.zoom) target.lerp(focus.point, progress(focus.zoom));
      if (zoom >= focus.zoom) {
        focus.point.copy(target);
        focus.zoom = zoom;
      }
    }
    render();
  }

  function pick(event, options) {
    const rect = host.getBoundingClientRect();
    return pickAt(new Vector2((event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2), options);
  }

  function pickAt(point, options) {
    ray.setFromCamera(point, camera);
    return ray.intersectObjects(options.filter(object => object.visible && object.parent.visible), false);
  }

  function pickLine(event) {
    if (attachments.visible) {
      const bounds = host.getBoundingClientRect();
      const point = new Vector3();
      let nearest = null;
      let distance = 7 ** 2;
      for (const [id, marker] of markers) {
        point.copy(marker.position).project(camera);
        if (Math.abs(point.z) > 1) continue;
        const dx = bounds.left + (point.x + 1) * bounds.width / 2 - event.clientX;
        const dy = bounds.top + (1 - point.y) * bounds.height / 2 - event.clientY;
        const offset = dx * dx + dy * dy;
        if (offset > distance) continue;
        nearest = id;
        distance = offset;
      }
      if (nearest) return nearest;
    }
    const hits = pick(event, [...bodyMeshes, ...clickableLines]);
    let best = null;
    let distance = Infinity;
    for (const hit of hits) {
      const id = hit.object.userData.line;
      if (!id) break;
      const fromPointer = ray.ray.distanceSqToPoint(hit.point);
      if (fromPointer >= distance) continue;
      best = id;
      distance = fromPointer;
    }
    return best;
  }

  function pickBody(event) {
    const index = badges.findIndex(badge => {
      if (badge.hidden) return false;
      const bounds = badge.getBoundingClientRect();
      return event.clientX >= bounds.left && event.clientX <= bounds.right &&
        event.clientY >= bounds.top && event.clientY <= bounds.bottom;
    });
    if (index !== -1) return badges[index].dataset.badge;
    return pick(event, bodyMeshes)[0]?.object.userData.object || null;
  }

  updateTheme();
  return {
    canvas: renderer.domElement, update, setSelectedObject, setSelection, setFaded, setInspected, setCanopyScale, setCut, setArc, setKnot, setHover, setTilt, showAttachments,
    setView, setFramingAspect, orbit, screenOffset, screenAxes, pan, changeZoom, pickBody, pickLine, updateTheme,
  };
}
