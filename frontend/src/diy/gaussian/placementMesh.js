import { localError } from "../../apiErrors.js";
// Extract a bounded, coloured surface for the GLB furniture editor.
import {
  Color,
  BufferGeometry,
  BufferAttribute,
  Mesh,
  MeshStandardMaterial,
} from "three";
import { MarchingCubes } from "three/addons/objects/MarchingCubes.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { assetPose } from "./asset.js";

export async function placementMesh(asset, settings, faces = null) {
  const material = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
  });
  const geo = new BufferGeometry();
  try {
    if (faces) {
      // The single-photo mesh already has full-resolution connectivity.
      const xyz = new Float32Array(asset.count * 3);
      const rgba = new Float32Array(asset.count * 4);
      const floats = new Float32Array(asset.buffer);
      const bytes = new Uint8Array(asset.buffer);
      const color = new Color();
      for (let i = 0; i < asset.count; i++) {
        const offset = i * 32 + 24;
        xyz[i * 3] = floats[i * 8];
        xyz[i * 3 + 1] = floats[i * 8 + 1];
        xyz[i * 3 + 2] = floats[i * 8 + 2];
        color
          .setRGB(
            bytes[offset] / 255,
            bytes[offset + 1] / 255,
            bytes[offset + 2] / 255,
          )
          .convertSRGBToLinear()
          .toArray(rgba, i * 4);
        rgba[i * 4 + 3] = 1;
      }
      geo.setAttribute("position", new BufferAttribute(xyz, 3));
      geo.setAttribute("color", new BufferAttribute(rgba, 4));
      geo.setIndex(new BufferAttribute(faces, 1));
      geo.computeVertexNormals();
    } else {
      extractSurface(asset, geo, material);
    }
    const pose = assetPose(asset, settings);
    geo.applyQuaternion(pose.rotation);
    geo.scale(pose.scale, pose.scale, pose.scale);
    geo.translate(...pose.offset.toArray());
    geo.computeBoundingBox();
    const meshHeight = geo.boundingBox.max.y - geo.boundingBox.min.y;
    if (meshHeight <= 0)
      throw localError("gaussian.cannotDetermineFurnitureHeight");
    const correction = settings.height / meshHeight;
    geo.scale(correction, correction, correction);
    return await new GLTFExporter().parseAsync(new Mesh(geo, material), {
      binary: true,
    });
  } finally {
    geo.dispose();
    material.dispose();
  }
}

function extractSurface(asset, geo, material) {
  const resolution = 48;
  const iso = new MarchingCubes(resolution, material, false, true, 90000);
  try {
    const center = asset.min.map((v, i) => (v + asset.max[i]) / 2);
    const span = Math.max(...asset.max.map((v, i) => v - asset.min[i])) * 1.12;
    const factor = resolution / span;
    const floats = new Float32Array(asset.buffer),
      bytes = new Uint8Array(asset.buffer);
    const weight = new Float32Array(resolution ** 3),
      rgb = iso.palette;
    const stride = Math.max(1, Math.ceil(asset.count / 100000));
    for (let i = 0; i < asset.count; i += stride) {
      const f = i * 8,
        b = i * 32;
      const alpha = bytes[b + 27] / 255;
      if (alpha < 0.03) continue;
      const x = (floats[f] - center[0]) * factor + resolution / 2;
      const y = (floats[f + 1] - center[1]) * factor + resolution / 2;
      const z = (floats[f + 2] - center[2]) * factor + resolution / 2;
      const radius = Math.max(
        0.95,
        Math.min(
          2.5,
          Math.max(floats[f + 3], floats[f + 4], floats[f + 5]) * factor * 1.6,
        ),
      );
      const radius2 = radius * radius;
      for (
        let k = Math.max(1, Math.floor(z - radius));
        k <= Math.min(resolution - 2, z + radius);
        k++
      )
        for (
          let j = Math.max(1, Math.floor(y - radius));
          j <= Math.min(resolution - 2, y + radius);
          j++
        )
          for (
            let h = Math.max(1, Math.floor(x - radius));
            h <= Math.min(resolution - 2, x + radius);
            h++
          ) {
            const density =
              alpha *
              (1 - ((h - x) ** 2 + (j - y) ** 2 + (k - z) ** 2) / radius2);
            if (density <= 0) continue;
            const p = (k * resolution + j) * resolution + h;
            iso.field[p] = Math.max(iso.field[p], density);
            weight[p] += density;
            for (let c = 0; c < 3; c++)
              rgb[3 * p + c] += (density * bytes[b + 24 + c]) / 255;
          }
    }
    for (let p = 0; p < weight.length; p++)
      if (weight[p]) for (let c = 0; c < 3; c++) rgb[p * 3 + c] /= weight[p];
    const color = new Color();
    for (let p = 0; p < weight.length; p++) {
      if (weight[p])
        color
          .fromArray(rgb, 3 * p)
          .convertSRGBToLinear()
          .toArray(rgb, 3 * p);
    }
    iso.isolation = 0.17;
    iso.update();
    if (!iso.count || iso.count > iso.positionArray.length / 3)
      throw localError("gaussian.cannotExtractAPlaceableSurfaceAt");
    for (const name of ["position", "normal"]) {
      const values = iso.geometry
        .getAttribute(name)
        .array.slice(0, iso.count * 3);
      geo.setAttribute(name, new BufferAttribute(values, 3));
    }
    // The library's GLB normalizer expects four components per vertex colour.
    const colors = iso.geometry.getAttribute("color");
    const rgba = new BufferAttribute(new Float32Array(iso.count * 4), 4);
    for (let i = 0; i < iso.count; i++) {
      rgba.setXYZW(i, colors.getX(i), colors.getY(i), colors.getZ(i), 1);
    }
    geo.setAttribute("color", rgba);
    geo.scale(span / 2, span / 2, span / 2);
    geo.translate(...center);
  } finally {
    iso.geometry.dispose();
  }
}
