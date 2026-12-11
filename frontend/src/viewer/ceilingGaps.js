import * as THREE from "three";
import clip from "polygon-clipping";

// 按世界坐标提取顶面，保留 GLB 里的凹边和孔洞。
export function topTriangles(mesh, top) {
  const { attributes, index } = mesh.geometry;
  const points = Array.from({ length: attributes.position.count }, (_, i) =>
    new THREE.Vector3()
      .fromBufferAttribute(attributes.position, i)
      .applyMatrix4(mesh.matrixWorld),
  );
  const triangles = [];
  for (let i = 0; i < (index?.count ?? points.length); i += 3) {
    const face = [0, 1, 2].map(
      (k) => points[index ? index.getX(i + k) : i + k],
    );
    if (face.every((p) => Math.abs(p.y - top) < 0.0001)) {
      triangles.push(
        face.map((p) => [Number(p.x.toFixed(5)), Number(p.z.toFixed(5))]),
      );
    }
  }
  return triangles;
}

function polygonArea(polygons) {
  return polygons.reduce(
    (area, polygon) =>
      area +
      polygon.reduce((total, ring, i) => {
        const signed = ring
          .slice(1)
          .reduce((a, [x, y], j) => a + ring[j][0] * y - x * ring[j][1], 0);
        return total + ((i ? -1 : 1) * Math.abs(signed)) / 2;
      }, 0),
    0,
  );
}

// 仅补同高墙顶闭合、且由多个室内房间共同占据的空间。单个房间
// 的井洞、开放外廊、显式顶面及未识别的大块空间留给原模型。
export function ceilingGapTriangles(wallFaces, floors) {
  if (!wallFaces.length || floors.length < 2) return [];
  const walls = floorFootprint(wallFaces);
  const vertices = [];
  for (const polygon of walls) {
    for (const ring of polygon.slice(1)) {
      const enclosure = [ring];
      const occupants = floors.filter(
        (f) => polygonArea(clip.intersection(f.shape, enclosure)) > 0.02,
      );
      if (occupants.length < 2 || occupants.some((f) => !f.indoor)) continue;
      const covered = clip.union(...occupants.map((f) => f.shape));
      if (
        polygonArea(clip.intersection(covered, enclosure)) <
        polygonArea([enclosure]) * 0.8
      )
        continue;
      // 地面内环（如楼梯井）和独立柱、墙岛都不能被当作拼接缝。
      const solids = occupants.flatMap((f) => f.shape.map((p) => [p[0]]));
      const gaps = clip.difference(enclosure, walls, ...solids);
      for (const gap of gaps) {
        const rings = gap.map((r) =>
          r.slice(0, -1).map(([x, z]) => new THREE.Vector2(x, z)),
        );
        const points = rings.flat();
        const faces = THREE.ShapeUtils.triangulateShape(
          rings[0],
          rings.slice(1),
        );
        for (const indices of faces)
          vertices.push(indices.map((i) => points[i].toArray()));
      }
    }
  }
  return vertices;
}

export function floorFootprint(faces) {
  let shapes = faces.map((face) => [face]);
  while (shapes.length > 128) {
    const chunks = [];
    for (let offset = 0; offset < shapes.length; offset += 128)
      chunks.push(clip.union(...shapes.slice(offset, offset + 128)));
    shapes = chunks;
  }
  return shapes.length ? clip.union(...shapes) : [];
}
