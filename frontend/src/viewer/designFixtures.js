import { Box3, MeshStandardMaterial, Vector3 } from "three";
import { basin, cooktop, kitchenSink } from "../../../shared/white-model/fixtures.js";
import { furnitureShapes } from "../../../shared/white-model/shapes.js";

// 使用白模的台面开孔、灶眼和水龙头坐标。柜门按实际宽度分段，五金按米计。
export function designFixture(item) {
  const { white_template: key, width: w, depth: d, height: h } = item;
  const wall = key === "wallBasin";
  if (wall) {
    if (w < 0.32 || w > 0.9 || d < 0.26 || d > 0.6 || h < 0.18 || h > 0.4)
      return null;
  } else {
    if (!["counter", "sinkCounter", "hobCounter"].includes(key)) return null;
    const minWidth = key === "counter" ? 0.3 : 0.5;
    if (w < minWidth || w > 3 || d < 0.45 || d > 0.8 || h < 0.75 || h > 1.05)
      return null;
  }

  const parts = [];
  const box = new Box3();
  function add(shapes, name, color, roughness, metalness = 0) {
    const geometry = shapes.merge().scale(w, h, d);
    geometry.computeBoundingBox();
    box.union(geometry.boundingBox);
    const material = new MeshStandardMaterial({ color, roughness, metalness });
    parts.push({ geometry, material, name });
  }

  const surface = furnitureShapes();
  const metal = furnitureShapes();
  if (wall) {
    basin(surface, key, metal);
    add(surface, "ceramic_basin", 0xf4f5f1, 0.25);
  } else {
    const cabinet = furnitureShapes();
    let top = 1 - 0.035 / h;
    if (key === "sinkCounter") top = kitchenSink(surface, w, d, h, metal);
    else if (key === "hobCounter") {
      const hob = furnitureShapes();
      top = cooktop(surface, w, d, h, hob);
      add(hob, "burner", 0x292e31, 0.27, 0.25);
    } else surface.block(0, top, 0, 1, 1 - top, 1, 0.006);
    add(surface, "countertop", 0xe2ded4, 0.34);
    const plinth = 0.08 / h;
    cabinet.block(0, 0, -0.04, 0.95, plinth, 0.86);
    cabinet.block(0, plinth, -0.05, 0.99, top - plinth, 0.9);
    const columns = Math.ceil(w / 0.65);
    for (let i = 0; i < columns; i++) {
      const x = (i + 0.5) / columns - 0.5;
      const panel = 1 / columns - 0.005 / w;
      cabinet.block(x, plinth, 0.43, panel, top - plinth - 0.006, 0.06, 0.005);
      const handle = Math.min(0.14 / w, panel * 0.55);
      metal.block(x, top - 0.055 / h, 0.48, handle, 0.012 / h, 0.04, 0.004);
    }
    add(cabinet, "cabinet", 0xcbb497, 0.55);
  }
  add(metal, "hardware", 0x858b89, 0.29, 0.52);
  return { parts, box, size: box.getSize(new Vector3()) };
}
