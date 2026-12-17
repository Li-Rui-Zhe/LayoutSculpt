import * as THREE from "three";
import {
  topTriangles,
  ceilingGapTriangles,
  floorFootprint,
} from "./ceilingGaps.js";

// 鸟瞰模型通常没有顶面。漫游时按真实地面三角形补齐室内遮挡，
// 保留凹轮廓与孔洞；不写入原模型，不改变灯光与导航。
const outdoor =
  /阳台|露台|庭院|天井|花园|室外|balcony|terrace|courtyard|patio|garden|deck|atrium/i;

export class TourCeiling {
  constructor(scene, model) {
    this.root = new THREE.Group();
    this.root.name = "漫游室内顶面（仅展示）";
    this.material = new THREE.MeshStandardMaterial({
      color: "#eeede7",
      roughness: 1,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    model.updateMatrixWorld(true);
    const floors = [],
      walls = [],
      networks = [],
      footprints = [],
      existing = new Set();
    model.traverse((o) => {
      if (!o.isMesh || !o.geometry?.attributes.position) return;
      const d = o.userData;
      if (d.structure_kind === "ceiling") existing.add(d.room_id);
      if (d.structure_kind === "room") floors.push(o);
      // 窗帘等挂墙装饰也记录 wall_id，挂点高度不能参与推算层高。
      if (
        (d.wall_id || d.architecture_network) &&
        !d.decoration_kind &&
        !d.presentation_layer_id &&
        !d.opening_kind &&
        d.furniture_index == null &&
        !d.fixture_id &&
        !d.asset_id
      ) {
        const box = new THREE.Box3().setFromObject(o);
        walls.push(box);
        if (d.architecture_network && !d.cutaway_only && !d.boundary_glass)
          networks.push({ mesh: o, box });
      }
    });
    for (const floor of floors) {
      const d = floor.userData;
      const indoor =
        !existing.has(d.room_id) &&
        d.outdoor !== true &&
        !outdoor.test(
          [d.room_id, d.room_name, d.room_type, floor.name].join(" "),
        );
      const box = new THREE.Box3().setFromObject(floor);
      // 只采用有实际墙高依据的房间；矮栏杆不作为室内顶面高度。
      const heights = walls
        .filter(
          (w) =>
            w.max.y - box.max.y >= 1.95 &&
            w.max.y - box.max.y <= 6 &&
            w.min.y <= box.max.y + 0.3 &&
            w.max.x >= box.min.x - 0.3 &&
            w.min.x <= box.max.x + 0.3 &&
            w.max.z >= box.min.z - 0.3 &&
            w.min.z <= box.max.z + 0.3,
        )
        .map((w) => w.max.y)
        .sort((a, b) => a - b);
      const height = heights[Math.floor(heights.length / 2)];
      const faces = topTriangles(floor, box.max.y);
      if (!faces.length) continue;
      if (networks.length) footprints.push({ height, indoor, faces });
      if (indoor && height != null) this.addFaces(faces, height, d);
    }
    if (networks.length && footprints.length > 1) {
      try {
        this.fillGaps(networks, footprints);
      } catch (error) {
        // 旧模型可能含退化或自交网格。逐房间顶面已就绪，仍可进入漫游。
        console.warn("无法拼合局部顶面", error);
      }
    }
    scene.add(this.root);
  }

  fillGaps(networks, footprints) {
    const shapes = footprints.map((f) => ({
      ...f,
      shape: floorFootprint(f.faces),
    }));
    const levels = new Map();
    for (const network of networks) {
      const mm = Math.round(network.box.max.y * 1000);
      if (!levels.has(mm)) levels.set(mm, []);
      levels.get(mm).push(network);
    }
    for (const [mm, group] of levels) {
      const height = mm / 1000;
      const faces = group.flatMap(({ mesh, box }) =>
        topTriangles(mesh, box.max.y),
      );
      const floorsAtHeight = shapes.map((f) => ({
        ...f,
        indoor: f.indoor && Math.abs(f.height - height) < 0.001,
      }));
      const gaps = ceilingGapTriangles(faces, floorsAtHeight);
      if (gaps.length)
        this.addFaces(gaps, height, { room_name: "开放空间接缝" });
    }
  }
  addFaces(faces, height, { room_name, room_id }) {
    const vertices = [];
    for (const [a, b, c] of faces) {
      const cross =
        (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      for (const [x, z] of cross < 0 ? [c, b, a] : [a, b, c])
        vertices.push(x, height - 0.005, z);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(vertices, 3),
    );
    geometry.computeVertexNormals();
    const ceiling = new THREE.Mesh(geometry, this.material);
    ceiling.name = `漫游顶面_${room_name || room_id}`;
    ceiling.userData = { presentationOnly: true, room_id };
    this.root.add(ceiling);
  }
  dispose() {
    for (const o of this.root.children) o.geometry.dispose();
    this.material.dispose();
    this.root.removeFromParent();
  }
}
