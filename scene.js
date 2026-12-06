function createUntanglerScene(host, model) {
  const {
    AmbientLight, BoxGeometry, BufferGeometry, CatmullRomCurve3, Color, ConeGeometry,
    DirectionalLight, DoubleSide, GridHelper, Group, HemisphereLight,
    Line, LineBasicMaterial, Mesh, MeshBasicMaterial, MeshStandardMaterial,
    OrthographicCamera, Raycaster, Scene, SphereGeometry, Spherical, TorusGeometry,
    TubeGeometry, Vector2, Vector3, WebGLRenderer,
  } = THREE;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const toVector = point => new Vector3(point[0], point[1], point[2]);

  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setClearColor(0x151c22, 0);
  renderer.domElement.setAttribute('aria-label', 'Interactive 3D model of the PD Horizon 150');
  host.prepend(renderer.domElement);

  const scene = new Scene();
  scene.add(new HemisphereLight(0xf6f7ff, 0x748391, 2.15));
  scene.add(new AmbientLight(0xffffff, 0.35));
  const sun = new DirectionalLight(0xffedda, 2.4);
  sun.position.set(-3, 8, 5);
  scene.add(sun);
  const fill = new DirectionalLight(0xb5d9ff, 0.85);
  fill.position.set(4, 1, -4);
  scene.add(fill);

  const floor = new GridHelper(44, 44, 0xffffff, 0xd3d3d3);
  floor.position.y = -6.15;
  floor.material.transparent = true;
  floor.material.opacity = 0.51;
  scene.add(floor);

  const camera = new OrthographicCamera(-7, 7, 7, -7, 0.1, 100);
  const homeTarget = new Vector3(0, 0.1, 0);
  const target = homeTarget.clone();
  const rotation = new Spherical(25, 1.00, 0.33);
  let zoom = 1;
  let framingAspect = null;
  let canopySpread = 1;
  const ray = new Raycaster();
  ray.params.Line.threshold = 0.10;
  const canopy = new Group();
  const bodyMeshes = [];
  scene.add(canopy);

  const palette = [0xd36d36, 0xf5c391, 0x348687, 0xf4efe0, 0x348687, 0xf5c391, 0xd36d36];
  for (let i = 0; i < 7; i++) {
    const left = -1 + 2 * i / 7;
    const right = left + 2 / 7;
    function surface(color, vertex) {
      const geometry = new THREE.PlaneGeometry(1, 1, 10, 8);
      const mesh = new Mesh(geometry, new MeshStandardMaterial({ color, roughness: 0.9, side: DoubleSide }));
      mesh.userData.object = 'canopy';
      const { position, uv } = geometry.attributes;
      for (let k = 0; k < position.count; k++) position.setXYZ(k, ...vertex(uv.getX(k), uv.getY(k)));
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
      canopy.add(mesh);
      bodyMeshes.push(mesh);
    }
    for (const skin of [0, 1]) surface(palette[i], (x, z) => model.canopyPoint(left + (right - left) * x, z, skin));
    for (const edge of i === 6 ? [left, right] : [left]) surface(0x496466, (skin, z) => model.canopyPoint(edge, z, skin));
    surface(0x263c40, (x, skin) => model.canopyPoint(left + (right - left) * x, 0.12, skin));
  }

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
    add(new Mesh(new BoxGeometry(0.19, 0.88, 0.072), nylon), [0, -0.19, 0]);
    for (const depth of [-0.16, 0.16]) {
      const strap = add(new Mesh(new BoxGeometry(0.18, 0.58, 0.06), nylon), [0, 0, depth / 2]);
      strap.rotation.x = Math.sign(depth) * 0.30;
      add(new Mesh(new BoxGeometry(0.25, 0.08, 0.08), metal), [0, 0.27, depth]);
    }
    add(new Mesh(new BoxGeometry(0.146, 0.20, 0.013), accent), [0, 0.12, 0.043]);
    const buckle = add(new Mesh(new TorusGeometry(0.131, 0.033, 8, 20), metal), [0, -0.69, 0]);
    buckle.scale.y = 1.28;
    const toggle = add(new Mesh(new TorusGeometry(0.1, 0.03, 8, 24), fabric), [0, 0.135, -0.205]);
    toggle.scale.y = 1.35;
    toggle.rotation.x = -0.30;
    return group;
  }

  const bodies = { canopy, left: makeRiser('left', -1), right: makeRiser('right', 1) };
  const harness = new Group();
  scene.add(harness);
  bodies.risers = harness;
  const packMaterial = new MeshStandardMaterial({ color: 0x566579, roughness: 0.92 });
  const webbing = new MeshStandardMaterial({ color: 0x384252, roughness: 0.97 });
  const harnessUp = new Vector3(0, 1, 0);
  function harnessPart(size, position, material) {
    const mesh = new Mesh(new BoxGeometry(...size), material);
    mesh.position.fromArray(position);
    mesh.userData.object = 'risers';
    harness.add(mesh);
    bodyMeshes.push(mesh);
    return mesh;
  }
  harnessPart([1.08, 1.02, 0.46], [0, -0.58, -0.16], packMaterial);
  harnessPart([1.01, 0.39, 0.08], [0, -0.33, -0.40], webbing);
  harnessPart([0.95, 0.12, 0.08], [0, -0.89, 0.08], webbing);
  const straps = [-1, 1].map(() => harnessPart([0.15, 1, 0.09], [0, 0, 0], webbing));
  const bodyMaterials = new Map(bodyMeshes.map(mesh => [
    mesh.material, { object: mesh.userData.object, color: mesh.material.color.clone() },
  ]));
  const objectTint = new Color();

  const stemBranches = new Map(model.stems.map(stem => [stem.id, stem.leaves]));
  const threads = new Map();
  function makeThread(id, colorToken) {
    const thread = new Line(new BufferGeometry(), new LineBasicMaterial({ transparent: true, opacity: 0.91 }));
    thread.userData.line = id;
    thread.userData.colorToken = colorToken;
    scene.add(thread);
    threads.set(id, thread);
  }
  for (const stem of model.stems) makeThread(stem.id, '--line-lower');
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

  const cutMaterial = new MeshBasicMaterial({ depthTest: false, transparent: true, opacity: 0.85 });
  const cut = new Group();
  cut.visible = false;
  scene.add(cut);

  const badges = ['left', 'right'].map(name => host.querySelector('[data-badge="' + name + '"]'));
  const opBadges = [];
  let marks = [];
  const clickableLines = [...threads.values()];
  const curves = new Map();
  const highlights = new Map();
  let selectionColors = [];
  let inspectColor = '#ffffff';
  let inspected = [];
  let selection = { entry: [], exit: [] };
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

  function updateHighlights() {
    const colors = new Map();
    const paint = (id, color) => {
      colors.set(id, color);
      for (const branch of stemBranches.get(id) ?? []) colors.set(branch, color);
    };
    inspected.forEach(id => paint(id, inspectColor));
    selection.entry.forEach(id => id && paint(id, selectionColors[0]));
    selection.exit.forEach(id => id && paint(id, selectionColors[1]));
    if (hovering && !colors.has(hovering)) paint(hovering, threads.get(hovering).material.color);
    for (const [id, line] of threads) line.material.opacity = colors.has(id) ? 1 : 0.91;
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
        mesh.geometry = new TubeGeometry(curve, curve.points.length, 0.023, 6, false);
        mesh.userData.curve = curve;
      } else {
        const highlight = new Mesh(new TubeGeometry(curve, curve.points.length, 0.023, 6, false), new MeshBasicMaterial({ color }));
        highlight.userData.curve = curve;
        scene.add(highlight);
        highlights.set(id, highlight);
      }
    }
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
    const span = left.distanceTo(right);
    harness.position.fromArray(poses.rig.position).add(new Vector3(0, -0.69, 0));
    harness.rotation.set(0, yawTo(poses.rig.yaw), 0);
    straps.forEach((strap, index) => {
      const side = index === 0 ? -1 : 1;
      const start = new Vector3(side * span / 2, 0, 0);
      const end = new Vector3(side * 0.41, -0.45, 0.08);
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

  function update(evaluation, isConnected) {
    connected = isConnected;
    poses = evaluation.poses;
    marks = evaluation.marks ?? [];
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
        threads.get(id).geometry.dispose();
        threads.get(id).geometry = new BufferGeometry().setFromPoints(points);
        curves.set(id, new CatmullRomCurve3(points));
        if (zone === 'upper') markers.get(id).position.copy(points.at(-1));
      }
    }
    updateHighlights();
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

  function setCut(points) {
    for (const child of [...cut.children]) {
      child.geometry.dispose();
      cut.remove(child);
    }
    cut.visible = Boolean(points);
    if (points) {
      const [from, to] = points.map(toVector);
      const direction = to.clone().sub(from);
      const headLength = Math.min(0.34, direction.length() * 0.35);
      direction.normalize();
      const base = to.clone().addScaledVector(direction, -headLength);
      const tube = new Mesh(new TubeGeometry(new CatmullRomCurve3([from, base]), 2, 0.018, 6, false), cutMaterial);
      const head = new Mesh(new ConeGeometry(0.11, headLength, 16), cutMaterial);
      head.position.copy(base).addScaledVector(direction, headLength / 2);
      head.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), direction);
      for (const mesh of [tube, head]) {
        mesh.renderOrder = 3;
        cut.add(mesh);
      }
    }
    render();
  }

  function setArc(arc) {
    for (const child of [...cut.children]) {
      child.geometry.dispose();
      cut.remove(child);
    }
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
      const headLength = 0.34;
      const base = tip.clone().addScaledVector(direction, -headLength);
      points[points.length - 1] = base;
      const tube = new Mesh(new TubeGeometry(new CatmullRomCurve3(points), 64, 0.022, 6, false), cutMaterial);
      const head = new Mesh(new ConeGeometry(0.11, headLength, 16), cutMaterial);
      head.position.copy(base).addScaledVector(direction, headLength / 2);
      head.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), direction);
      for (const mesh of [tube, head]) {
        mesh.renderOrder = 3;
        cut.add(mesh);
      }
    }
    render();
  }

  function setCanopyScale(scale) {
    canopy.scale.set(scale, 1, scale);
    canopySpread = scale;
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
    floor.material.color.set(color('--grid-line'));
    cutMaterial.color.set(color('--focus'));
    for (const thread of threads.values()) thread.material.color.set(color(thread.userData.colorToken));
    for (const [id, marker] of markers) marker.material.color.copy(threads.get(id).material.color);
    updateHighlights();
    render();
  }

  function render() {
    const { width, height } = host.getBoundingClientRect();
    if (!width || !height) return;
    const bounds = 6.2 / zoom;
    const frameHeight = framingAspect ? Math.min(height, width / framingAspect) : height;
    const frameWidth = framingAspect ? frameHeight * framingAspect : width;
    const scale = Math.max(bounds / frameHeight, bounds * 0.92 * canopySpread / frameWidth);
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
      badge.hidden = Math.abs(point.x) > 0.91 || Math.abs(point.y) > 0.87;
    }
    opBadges.forEach((badge, index) => {
      const mark = marks[index];
      if (!mark) {
        badge.hidden = true;
        return;
      }
      const point = toVector(mark.position).project(camera);
      badge.textContent = mark.label;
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

  function setView(view) {
    target.copy(homeTarget);
    zoom = 1;
    if (view === 'top') rotation.set(25, 0.015, 0);
    else if (view === 'front') rotation.set(25, Math.PI / 2, 0);
    else rotation.set(25, 1.00, 0.33);
    render();
  }

  function orbit(dx, dy) {
    rotation.theta -= dx * 0.009;
    rotation.phi = clamp(rotation.phi - dy * 0.009, 0.015, Math.PI - 0.015);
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
    target.sub(screenOffset(dx, dy));
    render();
  }

  function changeZoom(amount) {
    zoom = clamp(zoom * amount, 0.42, 4.5);
    render();
  }

  function pick(event, options) {
    const rect = host.getBoundingClientRect();
    ray.setFromCamera(new Vector2((event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2), camera);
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
    canvas: renderer.domElement, update, setSelectedObject, setSelection, setInspected, setCanopyScale, setCut, setArc, setHover, setTilt, showAttachments,
    setView, setFramingAspect, orbit, screenOffset, screenAxes, pan, changeZoom, pickBody, pickLine, updateTheme,
  };
}
