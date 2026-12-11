// 模板独立在米制局部坐标中建模，原点在占地中心的地面，+Z 为正面。
import { BoxGeometry, CylinderGeometry } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import catalog from "../../../assets/white-model/furniture.json" with { type: "json" };

import { furnitureShapes } from "./whiteFurnitureShapes.js";
import { roomFurniture } from "./whiteFurnitureRooms.js";
import { fixtureFurniture } from "./whiteFurnitureFixtures.js";

export const whiteFurnitureCatalog = catalog;
const byAsset = new Map(
  Object.entries(catalog).flatMap(([key, entry]) =>
    entry.catalog.map((id) => [id, key]),
  ),
);

// 早期九款模板的匹配范围仅用于复核已保存的全景。
const firstTemplates = new Set([
  "sofa",
  "sofa_compact",
  "sofa_modular",
  "sofa_chaise_left",
  "sofa_chaise_right",
  "bed",
  "bed_single",
  "bed_queen",
  "table",
  "table_compact",
  "table_six",
  "table_round",
  "chair",
  "bench",
  "dining_bench",
]);

const classicShapes = new Set([...firstTemplates].map((id) => byAsset.get(id)));

export function whiteFurnitureKey(item, legacy = false) {
  if (!item || item.edit_hidden || item.diy || item.size_reference) return null;
  const pinned = item.asset_id || item.source_asset_id;
  const id = pinned ? item.panorama_asset?.catalog_kind : item.kind;
  if (
    pinned &&
    (!item.asset_id || item.panorama_asset?.snapshot !== item.asset_id)
  )
    return null;
  const key = byAsset.get(id);
  if (
    !key ||
    catalog[key].kind !== item.kind ||
    (legacy && !firstTemplates.has(id))
  )
    return null;
  const name = item.name || "";
  if (!legacy && (id === "counter" || id === "kitchen_island")) {
    // “水槽旁备餐台”描述相邻位置。只有家具本身的用途决定台面构造。
    const use = name.replace(
      /(?:水槽|灶台?)(?:旁边?|侧边?|附近|左侧|右侧)/g,
      "",
    );
    if (/水槽|洗菜|洗涤/.test(use)) return "sinkCounter";
    if (/灶|烹饪/.test(use)) return "hobCounter";
  }
  if (!legacy && !pinned) {
    if (
      id === "sink" &&
      (/挂盆|壁挂.*盆/.test(name) || item.placement_surface === "wall") &&
      !/柜/.test(name)
    )
      return "wallBasin";
    if (id === "bed") {
      if (/婴儿床/.test(name)) return "crib";
      if (/上下铺|上下床|双层床/.test(name)) return "bunk";
    }
    if (id === "table" && /圆桌|圆形.*桌/.test(name)) return "roundTable";
    if (id === "coffee_table" && /圆盘|圆形|圆茶几/.test(name))
      return "roundCoffee";
    if (id === "cabinet" && /移门|推拉门/.test(name)) return "slidingCabinet";
    if (id === "cabinet" && item.height < 1.2) return "lowCabinet";
  }
  return id === "bed" && item.width < 1.35 ? "bedSingle" : key;
}

// 每件模型合并成一个网格。沙发贵妃位、床头、桌腿间空隙等由模板本身定义。
export function whiteFurnitureGeometry(key, w, d, h, previousWorktops = false) {
  if (
    !Object.hasOwn(catalog, key) ||
    ![w, d, h].every((n) => Number.isFinite(n) && n > 0)
  )
    return null;
  if (!classicShapes.has(key)) {
    const shapes = furnitureShapes();
    if (
      roomFurniture(key, shapes, w, d, h) ||
      fixtureFurniture(key, shapes, w, d, h, previousWorktops)
    )
      return shapes.finish(w, d, h, key === "sinkCounter");
    throw new Error("缺少白模几何模板：" + key);
  }
  const parts = [];
  function part(geometry, x, y, z) {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    if (flat !== geometry) geometry.dispose();
    flat.translate(x, y, z);
    parts.push(flat);
  }
  function box(x, y, z, width, height, depth, radius = 0) {
    const r = Math.min(radius, Math.min(width, height, depth) * 0.45);
    const geometry =
      r > 0
        ? new RoundedBoxGeometry(width, height, depth, 1, r)
        : new BoxGeometry(width, height, depth);
    part(geometry, x, y, z);
  }
  function legs(top, legWidth, legDepth, xInset, zInset) {
    for (const x of [-xInset, xInset])
      for (const z of [-zInset, zInset])
        box(x, top / 2, z, legWidth, top, legDepth);
  }
  if (catalog[key].kind === "sofa") {
    const chaise = key !== "sofa";
    const depth = chaise ? d * 0.57 : d;
    const z = (depth - d) / 2;
    const count = Math.max(2, Math.min(4, Math.round(w / 0.77)));
    const arm = Math.min(0.15, w * 0.075),
      back = depth * 0.2;
    const seat = (w - 2 * arm) / count;
    for (let i = 0; i < count; i++) {
      const x = -w / 2 + arm + (i + 0.5) * seat;
      const long =
        (key === "chaiseLeft" && i === 0) ||
        (key === "chaiseRight" && i === count - 1);
      const length = long ? d : depth;
      box(
        x,
        h * 0.035,
        (length - d) / 2,
        seat * 0.88,
        h * 0.07,
        length * 0.92,
        0.015,
      );
      box(x, h * 0.23, (length - d) / 2, seat, h * 0.32, length, 0.04);
      box(
        x,
        h * 0.445,
        (length - d + back) / 2,
        seat * 0.985,
        h * 0.18,
        length - back,
        0.055,
      );
    }
    box(0, h * 0.72, -d / 2 + back / 2, w - 2 * arm, h * 0.56, back, 0.06);
    for (const x of [-w / 2 + arm / 2, w / 2 - arm / 2])
      box(x, h * 0.4, z, arm, h * 0.64, depth, 0.05);
  } else if (catalog[key].kind === "bed") {
    const head = Math.min(0.13, d * 0.1);
    const mattressTop = Math.min(0.56, h * 0.54);
    box(0, h / 2, -d / 2 + head / 2, w, h, head, 0.035);
    box(0, mattressTop * 0.3, head / 2, w, mattressTop * 0.6, d - head, 0.035);
    box(
      0,
      mattressTop * 0.8,
      head / 2,
      w * 0.98,
      mattressTop * 0.4,
      d - head,
      0.055,
    );
    const count = key === "bedSingle" ? 1 : 2;
    for (let i = 0; i < count; i++)
      box(
        w * ((i + 0.5) / count - 0.5),
        mattressTop + h * 0.055,
        -d * 0.3,
        (w * 0.78) / count,
        h * 0.11,
        d * 0.18,
        0.07,
      );
  } else if (key === "roundTable") {
    function ellipse(width, height, depth, y) {
      const geo = new CylinderGeometry(1, 1, height, 40);
      geo.scale(width / 2, 1, depth / 2);
      part(geo, 0, y, 0);
    }
    ellipse(w, h * 0.08, d, h * 0.96);
    ellipse(w * 0.34, h * 0.92, d * 0.34, h * 0.46);
  } else if (key === "table") {
    const thick = Math.min(0.065, h * 0.08);
    box(0, h - thick / 2, 0, w, thick, d, 0.012);
    const leg = Math.min(0.065, w * 0.09, d * 0.09);
    legs(h - thick, leg, leg, w * 0.42, d * 0.4);
  } else if (key === "chair") {
    box(0, h * 0.53, 0, w, h * 0.09, d, 0.025);
    box(0, h * 0.8, -d * 0.43, w * 0.96, h * 0.4, d * 0.14, 0.025);
    const leg = Math.min(0.038, w * 0.09, d * 0.09);
    legs(h * 0.5, leg, leg, w * 0.39, d * 0.38);
    for (const x of [-w * 0.36, w * 0.36])
      box(x, h * 0.58, -d * 0.43, leg, h * 0.16, leg);
  } else if (key === "bench") {
    box(0, h * 0.89, 0, w, h * 0.22, d, 0.025);
    const leg = Math.min(0.055, w * 0.08, d * 0.13);
    legs(h * 0.8, leg, leg, w * 0.4, d * 0.36);
  }
  const merged = mergeGeometries(parts);
  for (const geo of parts) geo.dispose();
  return merged;
}
