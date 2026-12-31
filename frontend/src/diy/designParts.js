import * as THREE from "three";
import { designBounds } from "./design.js";
import { preparePreviewMesh } from "../viewer/previewLighting.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { materials } from "../catalog.js";
import furnitureMaterials from "../../../assets/materials/furniture.json" with { type: "json" };

const finishes = new Map(
  [...materials, ...furnitureMaterials].map((m) => [m.id, m]),
);

export function buildDesignParts(rt, design) {
  // 贴图只在本次构建的部件间共享，随整个预览组一起释放。
  const loader = new THREE.TextureLoader();
  const textures = new Map();
  const { low, high } = designBounds(design);
  for (const p of design.parts) {
    if (p.edit_hidden) continue;
    const geometry =
      p.shape === "box"
        ? new THREE.BoxGeometry(p.width, p.height, p.depth)
        : p.shape === "rounded_box"
          ? new RoundedBoxGeometry(
              p.width,
              p.height,
              p.depth,
              4,
              Math.min(p.width, p.height, p.depth) * 0.16,
            )
          : p.shape === "cone"
            ? new THREE.ConeGeometry(0.5, 1, 32)
            : p.shape === "cylinder"
              ? new THREE.CylinderGeometry(0.5, 0.5, 1, 32)
              : new THREE.SphereGeometry(0.5, 24, 16);
    if (!["box", "rounded_box"].includes(p.shape))
      geometry.scale(p.width, p.height, p.depth);
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        color: p.color,
        roughness: p.roughness,
        metalness: p.metallic,
      }),
    );
    mesh.position.set(
      p.x - (low[0] + high[0]) / 2,
      p.z + p.height / 2 - low[2],
      p.y - (low[1] + high[1]) / 2,
    );
    mesh.rotation.y = (-p.rotation * Math.PI) / 180;
    const finish = finishes.get(p.material_id);
    if (finish?.opacity < 1) {
      mesh.material.transparent = true;
      mesh.material.opacity = finish.opacity;
      mesh.material.depthWrite = false;
      mesh.material.side = THREE.DoubleSide;
    }
    const surface =
      finish?.surface ||
      { wood: "planks", stone: "stone", linen: "linen" }[finish?.texture];
    if (surface) {
      if (!textures.has(surface)) {
        const map = loader.load(`/materials/${surface}_color.png`, rt.render);
        map.colorSpace = THREE.SRGBColorSpace;
        map.wrapS = map.wrapT = THREE.RepeatWrapping;
        textures.set(surface, map);
      }
      mesh.material.map = textures.get(surface);
      const geom = mesh.geometry.index
        ? mesh.geometry.toNonIndexed()
        : mesh.geometry;
      if (geom !== mesh.geometry) {
        mesh.geometry.dispose();
        mesh.geometry = geom;
      }
      const { position, normal } = geom.attributes;
      const uv = new Float32Array(position.count * 2);
      // 沿法线主轴投影。每个顶点只写两个坐标，避免在拖动时反复创建临时数组。
      for (let i = 0; i < position.count; i++) {
        const x = Math.abs(normal.getX(i));
        const y = Math.abs(normal.getY(i));
        const z = Math.abs(normal.getZ(i));
        const projectX = x >= y && x >= z;
        const projectZ = z > x && z > y;
        uv[i * 2] = projectX ? position.getY(i) : position.getX(i);
        uv[i * 2 + 1] = projectZ ? position.getY(i) : position.getZ(i);
      }
      geom.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    }
    mesh.userData.partId = p.id;
    preparePreviewMesh(mesh, rt.renderer);
    mesh.userData.sourcePart = p;
    mesh.userData.designOffset = {
      x: (low[0] + high[0]) / 2,
      y: (low[1] + high[1]) / 2,
      z: low[2],
    };
    rt.group.add(mesh);
  }
}
