import { localError } from "../../apiErrors.js";
// Standard .splat records store XYZ, three linear scales, RGBA and WXYZ rotation.
import { Quaternion, Vector3, Euler } from "three";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";

export const maxSplats = 1_000_000;
export const maxFileBytes = 96 * 1024 * 1024;
const row = 32;
const required = {
  scales: ["scale_0", "scale_1", "scale_2"],
  rotation: ["rot_0", "rot_1", "rot_2", "rot_3"],
  dc: ["f_dc_0", "f_dc_1", "f_dc_2"],
  alpha: ["opacity"],
};
const byte = (n) => Math.max(0, Math.min(255, Math.round(n)));

export function writeRotation(bytes, offset, q) {
  for (const v of [q.w, q.x, q.y, q.z]) bytes[offset++] = byte(128 + 128 * v);
}

function convertPly(buffer) {
  const prefix = new TextDecoder().decode(buffer.slice(0, 32768));
  const header = prefix.match(/^ply\r?\n([\s\S]*?)\r?\nend_header\r?\n/);
  if (!header) throw localError("gaussian.incompletePlyHeader");
  const lines = header[1].split(/\r?\n/);
  const vertices = lines.findIndex((l) => l.startsWith("element vertex "));
  const count = Number(lines[vertices]?.split(/\s+/)[2]);
  if (!Number.isSafeInteger(count) || count < 1 || count > maxSplats)
    throw localError("gaussian.plyMustHave1To1");
  const names = new Set();
  if (lines.some((l) => /^element (?!vertex )\S+ [1-9]/.test(l.trim())))
    throw localError("gaussian.chooseA3DgsPlyContaining");
  for (const line of lines.slice(vertices + 1)) {
    if (line.startsWith("element ")) break;
    const property = /^property\s+\w+\s+(\w+)$/.exec(line.trim());
    if (line.trim().startsWith("property") && !property)
      throw localError("gaussian.gaussianPlyListPropertiesAreUnsupported");
    if (property) names.add(property[1]);
  }
  if (
    !["x", "y", "z", ...Object.values(required).flat()].every((k) =>
      names.has(k),
    )
  )
    throw localError("gaussian.chooseA3DgsPlyWith");
  if (count * names.size > buffer.byteLength)
    throw localError("gaussian.incompletePlyData");
  const parser = new PLYLoader();
  parser.setCustomPropertyNameMapping(required);
  let geometry;
  try {
    geometry = parser.parse(buffer);
  } catch {
    throw localError("gaussian.plyVertexDataIsIncompleteOr");
  }
  try {
    const { position, scales, rotation, dc, alpha } = geometry.attributes;
    if (position.count !== count)
      throw localError("gaussian.plyPointCountDiffersFromThe");
    const out = new ArrayBuffer(count * row);
    const floats = new Float32Array(out),
      bytes = new Uint8Array(out);
    const q = new Quaternion();
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 3; k++) {
        const color = dc.getComponent(i, k);
        if (!Number.isFinite(color))
          throw localError("gaussian.invalidPlyColors");
        floats[i * 8 + k] = position.getComponent(i, k);
        floats[i * 8 + 3 + k] = Math.exp(scales.getComponent(i, k));
        bytes[i * row + 24 + k] = byte(
          255 * (0.5 + 0.28209479177387814 * color),
        );
      }
      const opacity = alpha.getX(i);
      q.set(
        rotation.getY(i),
        rotation.getZ(i),
        rotation.getW(i),
        rotation.getX(i),
      );
      if (
        !Number.isFinite(opacity) ||
        !Number.isFinite(q.lengthSq()) ||
        q.lengthSq() === 0
      )
        throw localError("gaussian.invalidPlyRotationOrOpacity");
      bytes[i * row + 27] = byte(255 / (1 + Math.exp(-opacity)));
      writeRotation(bytes, i * row + 28, q.normalize());
    }
    return out;
  } finally {
    geometry.dispose();
  }
}

export function readAsset(buffer, filename) {
  if (!buffer.byteLength || buffer.byteLength > maxFileBytes)
    throw localError("gaussian.chooseANonemptyGaussianFileUp");
  if (/\.ply$/i.test(filename)) buffer = convertPly(buffer);
  else if (!/\.splat$/i.test(filename))
    throw localError("gaussian.useStandardSplatOr3Dgs");
  const count = buffer.byteLength / row;
  if (!Number.isInteger(count) || count > maxSplats)
    throw localError("gaussian.invalidSplatLengthOrMoreThan");
  const floats = new Float32Array(buffer),
    bytes = new Uint8Array(buffer);
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    const f = i * 8,
      b = i * row;
    const radius = 2 * Math.max(floats[f + 3], floats[f + 4], floats[f + 5]);
    for (let k = 0; k < 3; k++) {
      const x = floats[f + k],
        s = floats[f + 3 + k];
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(s) ||
        s < 0 ||
        Math.abs(x) > 1e10 ||
        s > 1e10
      )
        throw localError("gaussian.invalidCoordinatesOrGaussianScales");
      if (bytes[b + 27] && radius > 0) {
        min[k] = Math.min(min[k], x - radius);
        max[k] = Math.max(max[k], x + radius);
      }
    }
  }
  if (!Number.isFinite(min[0]))
    throw localError("gaussian.noVisibleSplatsInThisFile");
  return { buffer, count, min, max };
}

export function assetPose(asset, settings) {
  const rotation = new Quaternion().setFromEuler(
    new Euler(
      (settings.tilt * Math.PI) / 2,
      (settings.turn * Math.PI) / 2,
      0,
      "YXZ",
    ),
  );
  const vertical = settings.tilt % 2 === 0 ? 1 : 2;
  const scale = settings.height / (asset.max[vertical] - asset.min[vertical]);
  const offset = new Vector3(...asset.min)
    .add(new Vector3(...asset.max))
    .multiplyScalar(-0.5 * scale)
    .applyQuaternion(rotation);
  offset.y += settings.height / 2;
  return { scale, rotation, offset };
}

export function exportAsset(asset, settings) {
  const { scale, rotation, offset } = assetPose(asset, settings);
  const out = asset.buffer.slice(0),
    floats = new Float32Array(out),
    bytes = new Uint8Array(out);
  const point = new Vector3(),
    q = new Quaternion();
  for (let i = 0; i < asset.count; i++) {
    const f = i * 8,
      b = i * row + 28;
    point
      .fromArray(floats, f)
      .multiplyScalar(scale)
      .applyQuaternion(rotation)
      .add(offset)
      .toArray(floats, f);
    for (let k = 3; k < 6; k++) floats[f + k] *= scale;
    q.set(
      bytes[b + 1] - 128,
      bytes[b + 2] - 128,
      bytes[b + 3] - 128,
      bytes[b] - 128,
    )
      .normalize()
      .premultiply(rotation);
    writeRotation(bytes, b, q);
  }
  return out;
}
