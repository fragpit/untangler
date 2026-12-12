function createLineBuffers(THREE) {
  const { BufferAttribute, BufferGeometry, DynamicDrawUsage, Vector3 } = THREE;
  const sides = 6;
  const circle = Array.from({ length: sides }, (_, j) => {
    const angle = j * Math.PI * 2 / sides;
    return [Math.cos(angle), Math.sin(angle)];
  });
  const tangent = new Vector3();
  const normal = new Vector3();
  const binormal = new Vector3();

  function positions(object, count, tube) {
    const width = tube ? sides : 1;
    let attribute = object.geometry.getAttribute('position');
    if (!attribute || attribute.count < width * count) {
      object.geometry.dispose();
      const geometry = new BufferGeometry();
      const capacity = 2 ** Math.ceil(Math.log2(count));
      attribute = new BufferAttribute(new Float32Array(capacity * width * 3), 3).setUsage(DynamicDrawUsage);
      geometry.setAttribute('position', attribute);
      if (tube) {
        const index = [];
        for (let i = 0; i < capacity - 1; i++) {
          for (let j = 0; j < sides; j++) {
            const a = i * sides + j;
            const b = i * sides + (j + 1) % sides;
            index.push(a, b, a + sides, b, b + sides, a + sides);
          }
        }
        geometry.setIndex(index);
      }
      object.geometry = geometry;
    }
    object.geometry.setDrawRange(0, tube ? (count - 1) * sides * 6 : count);
    object.geometry.boundingSphere = null;
    attribute.needsUpdate = true;
    return attribute;
  }

  function line(object, points, fan) {
    const attribute = positions(object, points.length + fan.length, false);
    for (let i = 0; i < points.length; i++) points[i].toArray(attribute.array, i * 3);
    for (let i = 0; i < fan.length; i++) fan[i].toArray(attribute.array, (points.length + i) * 3);
  }

  function tube(object, points, radius) {
    const attribute = positions(object, points.length, true);
    normal.set(1, 0, 0);
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const next = points[i + 1] ?? p;
      const previous = points[i - 1] ?? p;
      tangent.subVectors(next, previous);
      if (tangent.lengthSq() < 1e-18) tangent.subVectors(p, previous);
      tangent.normalize();
      if (Math.abs(normal.dot(tangent)) > 0.999) {
        if (Math.abs(tangent.x) < 0.9) normal.set(1, 0, 0);
        else normal.set(0, 1, 0);
      }
      binormal.crossVectors(tangent, normal).normalize();
      normal.crossVectors(binormal, tangent);
      for (let j = 0; j < sides; j++) {
        const [cos, sin] = circle[j];
        attribute.setXYZ(i * sides + j,
          p.x + radius * (cos * normal.x + sin * binormal.x),
          p.y + radius * (cos * normal.y + sin * binormal.y),
          p.z + radius * (cos * normal.z + sin * binormal.z));
      }
    }
  }

  return { line, tube };
}
