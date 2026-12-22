// 部件在单位占地内建模，Y 参数为离地高度，+Z 面向使用者。合并后再按布局缩放。
import {
  BoxGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  LatheGeometry,
  Shape,
  Path,
  ShapeGeometry,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export function furnitureShapes() {
  const parts = [];
  function add(shape, x, y, z) {
    const geometry = shape.index ? shape.toNonIndexed() : shape;
    if (geometry !== shape) shape.dispose();
    parts.push(geometry.translate(x, y, z));
  }
  function block(x, bottom, z, width, height, depth, radius = 0) {
    const r = Math.min(radius, width * 0.45, height * 0.45, depth * 0.45);
    add(
      r
        ? new RoundedBoxGeometry(width, height, depth, 1, r)
        : new BoxGeometry(width, height, depth),
      x,
      bottom + height / 2,
      z,
    );
  }
  function oval(x, bottom, z, width, height, depth, topRatio = 1) {
    add(
      new CylinderGeometry(topRatio, 1, height, 28).scale(
        width / 2,
        1,
        depth / 2,
      ),
      x,
      bottom + height / 2,
      z,
    );
  }
  function cushion(x, y, z, width, height, depth) {
    add(
      new SphereGeometry(1, 16, 10).scale(width / 2, height / 2, depth / 2),
      x,
      y,
      z,
    );
  }
  // 旋转截面从外底向上，再折回内底。盆口留空，俯视能看到凹下去的内壁。
  function bowl(x, bottom, z, width, height, depth, foot = 0.55) {
    const contour = [
      [0.002, 0],
      [foot, 0],
      [0.93, 0.57],
      [1, 0.94],
      [0.98, 1],
      [0.86, 1],
      [0.77, 0.65],
      [0.48, 0.22],
      [0.002, 0.22],
    ];
    const profile = contour.map(([r, y]) => new Vector2(r, y));
    add(
      new LatheGeometry(profile, 32).scale(width / 2, height, depth / 2),
      x,
      bottom,
      z,
    );
  }
  function basinTop(y, width, depth, holeWidth, holeDepth, offsetZ = 0) {
    const outline = new Shape();
    outline.moveTo(-width / 2, -depth / 2);
    outline.lineTo(width / 2, -depth / 2);
    outline.lineTo(width / 2, depth / 2);
    outline.lineTo(-width / 2, depth / 2);
    outline.closePath();
    const hole = new Path();
    hole.absellipse(
      0,
      -offsetZ,
      holeWidth / 2,
      holeDepth / 2,
      0,
      Math.PI * 2,
      true,
    );
    outline.holes.push(hole);
    add(new ShapeGeometry(outline, 24).rotateX(-Math.PI / 2), 0, y, 0);
  }
  function hoop(x, y, front, width, height, depth) {
    add(
      new TorusGeometry(0.45, 0.05, 8, 32).scale(width, height, depth * 10),
      x,
      y,
      front,
    );
  }
  // 一整片台面和内壁共用同一个圆角矩形开孔，避免俯视时被实心板遮住。
  function sinkSlab(bottom, top, width, depth, rx, rz) {
    const surface = new Shape();
    surface.moveTo(-0.5, -0.5);
    surface.lineTo(0.5, -0.5);
    surface.lineTo(0.5, 0.5);
    surface.lineTo(-0.5, 0.5);
    surface.closePath();
    const x = width / 2,
      z = depth / 2;
    const hole = new Path();
    hole.moveTo(-x + rx, -z);
    hole.quadraticCurveTo(-x, -z, -x, -z + rz);
    hole.lineTo(-x, z - rz);
    hole.quadraticCurveTo(-x, z, -x + rx, z);
    hole.lineTo(x - rx, z);
    hole.quadraticCurveTo(x, z, x, z - rz);
    hole.lineTo(x, -z + rz);
    hole.quadraticCurveTo(x, -z, x - rx, -z);
    hole.closePath();
    surface.holes.push(hole);
    add(
      new ExtrudeGeometry(surface, {
        depth: top - bottom,
        bevelEnabled: false,
        curveSegments: 4,
      }).rotateX(-Math.PI / 2),
      0,
      bottom,
      0,
    );
  }
  function bar(a, b, diameter) {
    const start = new Vector3(...a),
      end = new Vector3(...b);
    const along = end.clone().sub(start);
    const shape = new CylinderGeometry(
      diameter / 2,
      diameter / 2,
      along.length(),
      8,
    );
    shape.applyQuaternion(
      new Quaternion().setFromUnitVectors(up, along.normalize()),
    );
    const mid = start.lerp(end, 0.5);
    add(shape, mid.x, mid.y, mid.z);
  }
  function legs(top, x = 0.42, z = 0.4, size = 0.058) {
    for (const dx of [-x, x])
      for (const dz of [-z, z]) block(dx, 0, dz, size, top, size);
  }
  function merge() {
    const geo = mergeGeometries(parts);
    for (const part of parts) part.dispose();
    return geo;
  }
  function finish(w, d, h, heightToWorktop) {
    const geo = merge();
    geo.computeBoundingBox();
    const box = geo.boundingBox;
    const center = box.getCenter(new Vector3()),
      size = box.getSize(new Vector3());
    return geo
      .translate(-center.x, -box.min.y, -center.z)
      .scale(w / size.x, heightToWorktop ? h : h / size.y, d / size.z);
  }
  return {
    block,
    oval,
    cushion,
    bowl,
    basinTop,
    sinkSlab,
    hoop,
    bar,
    legs,
    merge,
    finish,
  };
}

const up = new Vector3(0, 1, 0);
