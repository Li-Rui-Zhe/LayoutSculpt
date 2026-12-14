// 厨卫和家电保留开口、操作面和安装方向。可透视的淋浴屏只描出边框。
import { cupboard } from "./whiteFurnitureRooms.js";

function faucet({ bar }, top, outlet, back = -0.41) {
  bar([0, top, back], [0, outlet, back], 0.033);
  bar([0, outlet, back], [0, outlet, -0.19], 0.033);
  bar([0, outlet, -0.19], [0, outlet - (outlet - top) * 0.25, -0.19], 0.033);
}
export function basin(s, kind, height, fittings = s) {
  const { block, bowl, basinTop } = s;
  const kitchen = kind === "sinkCounter",
    wall = kind === "wallBasin";
  const top = kitchen ? 1 : 0.8,
    bottom = wall ? 0 : top - 0.25;
  if (!wall) cupboard(s, kitchen ? 2 : 1, 1, bottom + 0.008);
  const width = kitchen ? 0.63 : 0.92,
    depth = kitchen ? 0.68 : 0.84;
  bowl(0, bottom, 0, width, top - bottom, depth);
  basinTop(top - 0.008, 1, 1, width * 0.94, depth * 0.94);
  for (const x of [-0.49, 0.49]) block(x, bottom, 0, 0.02, top - bottom, 1);
  for (const z of [-0.49, 0.49]) block(0, bottom, z, 1, top - bottom, 0.02);
  // 地柜的 height 量到台面，与相邻备餐台齐平。龙头独立伸出台面。
  faucet(fittings, top, kitchen ? 1 + Math.min(0.28 / height, 0.35) : 0.98);
}
function washingUnit({ block, hoop }, bottom, height) {
  block(0, bottom, -0.04, 1, height, 0.92, 0.028);
  block(0, bottom + height * 0.83, 0.437, 0.95, height * 0.14, 0.035, 0.012);
  hoop(0, bottom + height * 0.45, 0.447, 0.68, height * 0.63, 0.087);
  block(-0.28, bottom + height * 0.875, 0.46, 0.24, height * 0.036, 0.038);
}

export function kitchenSink(s, w, d, h, fittings = s) {
  const width = Math.min(0.64, w * 0.78),
    depth = Math.min(0.43, d * 0.68);
  const corner = Math.min(0.045, width * 0.13, depth * 0.13);
  const bottom = 1 - Math.min(0.19 / h, 0.28);
  s.sinkSlab(bottom, 1, width / w, depth / d, corner / w, corner / d);
  fittings.block(0, bottom - 0.005, 0, width / w, 0.006, depth / d);
  faucet(fittings, 1, 1 + Math.min(0.28 / h, 0.35));
  return bottom;
}

export function cooktop(s, w, d, h, fittings = s) {
  const width = Math.min(0.74, w * 0.89),
    depth = Math.min(0.46, d * 0.8);
  const plate = Math.min(0.012 / h, 0.025);
  const ring = Math.min(0.014 / h, 0.035);
  const top = 1 - plate - ring;
  s.block(0, top - 0.06, 0, 1, 0.06, 1, 0.012);
  fittings.block(0, top, 0, width / w, plate, depth / d, 0.008);
  for (const side of [-1, 1]) {
    const x = (side * width * 0.245) / w;
    const diameter = Math.min(width * (side < 0 ? 0.35 : 0.29), depth * 0.7);
    fittings.oval(x, top + plate, 0, diameter / w, ring * 0.55, diameter / d);
    fittings.oval(
      x,
      top + plate + ring * 0.55,
      0,
      (diameter * 0.55) / w,
      ring * 0.45,
      (diameter * 0.55) / d,
    );
  }
  return top - 0.06;
}
function applianceDoor({ block }, microwave) {
  block(0, 0, -0.085, 1, 1, 0.83, 0.028);
  const center = microwave ? -0.1 : 0,
    width = microwave ? 0.7 : 0.87;
  block(center, 0.15, 0.37, width, 0.66, 0.1);
  for (const x of [center - width / 2, center + width / 2])
    block(x, 0.13, 0.43, 0.045, 0.7, 0.085);
  for (const y of [0.13, 0.79]) block(center, y, 0.43, width, 0.045, 0.085);
  block(center, 0.83, 0.475, width * 0.8, 0.05, 0.05, 0.012);
  if (microwave)
    for (const y of [0.36, 0.61]) block(0.39, y, 0.4, 0.09, 0.085, 0.09, 0.02);
}
function shower(s, key) {
  const { block, oval, bar } = s;
  block(0, 0, 0, 1, 0.016, 1, 0.005);
  block(0, 0.016, -0.35, 0.5, 0.003, 0.035);
  if (key !== "openShower") {
    for (const z of [-0.485, 0.485])
      block(-0.485, 0.015, z, 0.022, 0.97, 0.022);
    block(-0.485, 0.98, 0, 0.022, 0.02, 1);
    if (key === "shower") {
      for (const z of [-0.485, 0.485])
        block(0.485, 0.015, z, 0.022, 0.97, 0.022);
      for (const z of [-0.485, 0.485]) block(0, 0.98, z, 1, 0.02, 0.022);
      block(0.485, 0.98, 0, 0.022, 0.02, 1);
      block(0.06, 0.45, 0.484, 0.018, 0.12, 0.025);
    }
  }
  bar([0.12, 0.34, -0.44], [0.12, 0.99, -0.44], 0.022);
  bar([0.12, 0.99, -0.44], [0.12, 0.99, -0.15], 0.022);
  oval(0.12, 0.955, -0.15, 0.22, 0.025, 0.22);
  block(0.12, 0.45, -0.43, 0.22, 0.027, 0.065, 0.008);
}

function refrigerator({ block }, columns) {
  block(0, 0, -0.06, 1, 1, 0.88, 0.025);
  for (const [base, height] of [
    [0.025, 0.3],
    [0.34, 0.65],
  ]) {
    for (let i = 0; i < columns; i++) {
      const x = (i + 0.5) / columns - 0.5;
      block(x, base, 0.403, 0.985 / columns, height, 0.135, 0.025);
      const side = columns === 1 ? -0.35 : i === 0 ? -0.06 : 0.06;
      block(
        side,
        base + height * 0.19,
        0.478,
        0.037,
        height * 0.55,
        0.044,
        0.015,
      );
    }
  }
}

export function fixtureFurniture(
  key,
  s,
  width,
  depth,
  height,
  previousWorktops,
) {
  const { block, oval, bowl, bar } = s;
  if (!previousWorktops && key === "sinkCounter") {
    cupboard(s, 2, 1, kitchenSink(s, width, depth, height));
    return true;
  }
  if (!previousWorktops && key === "hobCounter") {
    cupboard(s, 2, 1, cooktop(s, width, depth, height));
    return true;
  }
  switch (key) {
    case "counter":
    case "island":
    case "hobCounter":
      cupboard(s, 2, 1, 0.94);
      block(0, 0.94, 0, 1, 0.06, 1, 0.012);
      if (key === "hobCounter")
        for (const x of [-0.22, 0.22]) {
          oval(x, 1, 0, 0.27, 0.023, 0.52);
          oval(x, 1.023, 0, 0.16, 0.008, 0.3);
        }
      break;
    case "basin":
    case "sinkCounter":
    case "wallBasin":
      basin(s, key, height);
      break;
    case "tub":
      bowl(0, 0, 0, 1, 1, 1, 0.73);
      break;
    case "toilet":
      oval(0, 0, 0.055, 0.62, 0.38, 0.72, 1.16);
      bowl(0, 0.27, 0.115, 1, 0.36, 0.77, 0.67);
      block(0, 0.22, -0.34, 0.84, 0.78, 0.32, 0.08);
      block(0, 0.979, -0.34, 0.9, 0.035, 0.32, 0.025);
      break;
    case "shower":
    case "walkIn":
    case "openShower":
      shower(s, key);
      break;
    case "fridge":
    case "fourDoorFridge":
      refrigerator(s, key === "fourDoorFridge" ? 2 : 1);
      break;
    case "washer":
      washingUnit(s, 0, 1);
      break;
    case "laundryTower":
      washingUnit(s, 0, 0.49);
      washingUnit(s, 0.505, 0.495);
      break;
    case "dishwasher":
      cupboard(s, 1, 1);
      block(0, 0.86, 0.45, 0.96, 0.1, 0.065, 0.012);
      block(0, 0.87, 0.49, 0.6, 0.027, 0.025);
      break;
    case "oven":
    case "microwave":
      applianceDoor(s, key === "microwave");
      break;
    case "hood":
      block(0, 0, 0, 1, 0.16, 1, 0.035);
      block(0, 0.15, -0.18, 0.39, 0.85, 0.5);
      break;
    case "wallAC":
      block(0, 0, 0, 1, 1, 0.96, 0.13);
      block(0, 0.16, 0.475, 0.88, 0.11, 0.05, 0.018);
      break;
    case "towerAC":
      oval(0, 0, 0, 1, 1, 1);
      for (let i = 0; i < 6; i++)
        block(0, 0.65 + i * 0.05, 0.46, 0.42, 0.017, 0.08);
      break;
    case "coatRack":
      oval(0, 0, 0, 0.88, 0.055, 0.88);
      oval(0, 0.04, 0, 0.105, 0.96, 0.105);
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5;
        bar(
          [0, 0.58 + i * 0.045, 0],
          [0.44 * Math.cos(a), 0.74 + i * 0.055, 0.44 * Math.sin(a)],
          0.052,
        );
      }
      break;
    case "dryingRack":
    case "singleRail":
      for (const x of [-0.45, 0.45]) {
        block(x, 0, 0, 0.09, 0.035, 1);
        if (key === "dryingRack")
          for (const sign of [-1, 1])
            bar([x, 0.025, -sign * 0.45], [x, 0.98, sign * 0.32], 0.029);
        else bar([x, 0.025, 0], [x, 0.98, 0], 0.035);
      }
      for (const z of key === "dryingRack" ? [-0.32, 0.32] : [0])
        bar([-0.5, 0.98, z], [0.5, 0.98, z], 0.04);
      break;
    case "floorMirror":
      block(0, 0.08, -0.2, 1, 0.92, 0.09, 0.035);
      block(0, 0.12, -0.15, 0.9, 0.84, 0.025);
      for (const x of [-0.39, 0.39]) {
        bar([x, 0.61, -0.22], [x, 0, 0.45], 0.043);
        bar([x, 0.18, -0.22], [x, 0, -0.41], 0.043);
      }
      break;
    case "cart":
      for (const x of [-0.42, 0.42])
        for (const z of [-0.39, 0.39]) {
          oval(x, 0, z, 0.11, 0.09, 0.11);
          block(x, 0.08, z, 0.047, 0.89, 0.047);
        }
      for (const y of [0.12, 0.89]) {
        block(0, y, 0, 1, 0.06, 1, 0.017);
        block(0, y + 0.05, -0.47, 1, 0.05, 0.035);
      }
      break;
    case "basket":
      bowl(0, 0, 0, 1, 1, 1, 0.78);
      break;
    case "bin":
      oval(0, 0, 0, 0.94, 0.91, 0.91, 1.03);
      oval(0, 0.91, 0, 1, 0.09, 1);
      block(0, 0.04, 0.43, 0.3, 0.052, 0.2);
      break;
    case "towelRail":
      for (const x of [-0.47, 0.47])
        for (const [y, z] of [
          [0.92, 0.1],
          [0.13, 0.46],
        ])
          bar([x, y, -0.48], [x, y, z], 0.05);
      bar([-0.49, 0.92, 0.1], [0.49, 0.92, 0.1], 0.075);
      bar([-0.49, 0.13, 0.46], [0.49, 0.13, 0.46], 0.075);
      break;
    case "laptop":
      block(0, 0, 0, 1, 0.07, 1, 0.02);
      block(0, 0.06, -0.46, 1, 0.94, 0.08, 0.025);
      block(0, 0.13, -0.41, 0.88, 0.78, 0.028);
      block(0, 0.07, -0.05, 0.82, 0.01, 0.42);
      break;
    case "computer":
      block(-0.14, 0.34, -0.36, 0.7, 0.66, 0.08, 0.022);
      block(-0.14, 0.02, -0.32, 0.08, 0.35, 0.1);
      block(-0.14, 0, -0.29, 0.37, 0.04, 0.28);
      block(0.36, 0, -0.2, 0.28, 0.85, 0.57, 0.022);
      block(-0.15, 0, 0.34, 0.62, 0.045, 0.31);
      oval(0.26, 0, 0.35, 0.11, 0.07, 0.21);
      break;
    default:
      return false;
  }
  return true;
}
