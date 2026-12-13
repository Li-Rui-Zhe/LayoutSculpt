// 卧室、客餐厅、书房和收纳。用开口、承托和朝向区分用途。
function shelves({ block }, columns, rows) {
  block(0, 0, -0.475, 1, 1, 0.05);
  for (const x of [-0.48, 0.48]) block(x, 0, 0, 0.04, 1, 1);
  for (let i = 0; i <= rows; i++) block(0, (0.96 * i) / rows, 0, 1, 0.04, 1);
  for (let i = 1; i < columns; i++)
    block(i / columns - 0.5, 0, 0, 0.035, 1, 0.96);
}

export function cupboard({ block }, columns, rows, top = 1, bottom = 0) {
  block(0, bottom, -0.05, 1, top - bottom, 0.9);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < columns; c++) {
      const x = (c + 0.5) / columns - 0.5,
        step = (top - bottom) / rows;
      const base = bottom + r * step;
      block(x, base + 0.009, 0.425, 0.98 / columns, step - 0.018, 0.05);
      block(x, base + step * 0.76, 0.47, 0.26 / columns, 0.018, 0.06, 0.006);
    }
}
function roundTable({ oval }, x = 0, z = 0, width = 1, depth = 1, top = 1) {
  oval(x, top * 0.91, z, width, top * 0.09, depth);
  oval(x, top * 0.06, z, width * 0.21, top * 0.85, depth * 0.21);
  oval(x, 0, z, width * 0.59, top * 0.06, depth * 0.59);
}
function bedFrame({ block }, level) {
  block(0, level, 0, 0.97, 0.09, 0.98, 0.035);
  block(0, level + 0.09, -0.31, 0.7, 0.055, 0.2, 0.025);
}
function screen({ block }, x, base, z, width, height, depth) {
  block(x, base, z, width, height, depth, 0.02);
  block(
    x,
    base + height * 0.055,
    z + depth * 0.5,
    width * 0.94,
    height * 0.89,
    depth * 0.13,
  );
}
export function roomFurniture(key, s, w, d, h) {
  const { block, oval, cushion, legs, bar } = s;
  switch (key) {
    case "ovalTable":
      oval(0, 0.94, 0, 1, 0.06, 1);
      for (const x of [-0.24, 0.24]) {
        oval(x, 0, 0, 0.26, 0.04, 0.52);
        oval(x, 0.04, 0, 0.19, 0.9, 0.38);
      }
      break;
    case "openRack":
      for (const x of [-0.475, 0.475])
        for (const z of [-0.46, 0.46]) block(x, 0, z, 0.05, 1, 0.08);
      for (let row = 0; row < 5; row++)
        block(0, 0.045 + row * 0.23, 0, 0.94, 0.025, 0.98);
      break;
    case "daybed":
      legs(0.26);
      block(0, 0.23, 0, 1, 0.19, 1, 0.035);
      block(0, 0.42, 0.04, 0.96, 0.19, 0.92, 0.07);
      block(0, 0.4, -0.43, 1, 0.6, 0.14, 0.055);
      break;
    case "armchair":
      legs(0.32, 0.36, 0.36, 0.075);
      block(0, 0.27, 0, 0.94, 0.26, 0.96, 0.07);
      block(0, 0.5, -0.4, 0.96, 0.5, 0.2, 0.07);
      block(0, 0.48, 0.05, 0.79, 0.14, 0.84, 0.06);
      for (const x of [-0.455, 0.455]) block(x, 0.38, 0, 0.09, 0.32, 1, 0.035);
      break;
    case "stool":
      legs(0.75, 0.36, 0.36, 0.07);
      oval(0, 0.72, 0, 1, 0.11, 1);
      block(0, 0.78, -0.4, 0.78, 0.22, 0.13, 0.035);
      for (const x of [-0.36, 0.36]) block(x, 0.29, 0, 0.05, 0.035, 0.72);
      block(0, 0.29, 0.36, 0.72, 0.035, 0.05);
      break;
    case "officeChair":
      for (let i = 0; i < 5; i++) {
        const a = (i * 2 * Math.PI) / 5,
          x = 0.43 * Math.cos(a),
          z = 0.43 * Math.sin(a);
        bar([0, 0.13, 0], [x, 0.055, z], 0.047);
        oval(x, 0, z, 0.09, 0.07, 0.09);
      }
      oval(0, 0.1, 0, 0.11, 0.37, 0.11);
      block(0, 0.43, 0.03, 1, 0.1, 0.91, 0.045);
      block(0, 0.49, -0.42, 0.82, 0.51, 0.16, 0.07);
      for (const x of [-0.43, 0.43]) {
        block(x, 0.49, 0.02, 0.04, 0.15, 0.06);
        block(x, 0.64, 0.02, 0.13, 0.05, 0.57, 0.02);
      }
      break;
    case "ottoman":
      block(0, 0, 0, 0.82, 0.19, 0.82, 0.055);
      block(0, 0.14, 0, 1, 0.86, 1, 0.12);
      break;
    case "coffeeTable":
    case "squareSide":
      legs(0.93, 0.4, 0.38);
      block(0, 0.91, 0, 1, 0.09, 1, 0.024);
      block(0, 0.24, 0, 0.87, 0.055, 0.84, 0.015);
      break;
    case "sideTable":
    case "roundCoffee":
      roundTable(s);
      break;
    case "nestedCoffee":
      roundTable(s, -0.16, -0.12, 0.68, 0.76, 1);
      roundTable(s, 0.24, 0.22, 0.52, 0.56, 0.7);
      break;
    case "cantilever":
      block(0, 0.93, 0, 1, 0.07, 1, 0.025);
      for (const z of [-0.38, 0.38]) {
        block(0, 0, z, 0.96, 0.055, 0.075);
        block(-0.44, 0.05, z, 0.08, 0.9, 0.075);
      }
      break;
    case "standingTV":
      block(0, 0, 0, 0.55, 0.05, 1, 0.02);
      block(0, 0.04, -0.12, 0.08, 0.42, 0.16);
      screen(s, 0, 0.4, -0.13, 1, 0.6, 0.13);
      break;
    case "wallTV":
      screen(s, 0, 0, 0, 1, 1, 1);
      break;
    case "rug":
      block(0, 0, 0, 1, 1, 1, 0.035);
      break;
    case "plant":
      oval(0, 0, 0, 0.31, 0.3, 0.31, 1.28);
      bar([0, 0.25, 0], [0, 0.87, 0], 0.035);
      for (let i = 0; i < 8; i++) {
        const a = i * 2.4,
          y = 0.48 + 0.053 * i,
          reach = 0.29 * (1 - i * 0.07),
          x = reach * Math.cos(a),
          z = reach * Math.sin(a);
        bar([0, y - 0.16, 0], [x, y, z], 0.022);
        cushion(x, y + 0.036, z, 0.33, 0.2, 0.31);
      }
      break;
    case "platformBed":
      block(0, 0, 0, 1, 0.32, 1, 0.035);
      block(0, 0.32, 0.025, 0.94, 0.48, 0.91, 0.055);
      for (const x of [-0.23, 0.23])
        block(x, 0.8, -0.32, 0.35, 0.2, 0.17, 0.055);
      break;
    case "bunk":
    case "crib":
      for (const x of [-0.46, 0.46])
        for (const z of [-0.47, 0.47]) block(x, 0, z, 0.08, 1, 0.06, 0.012);
      if (key === "bunk") {
        bedFrame(s, 0.12);
        bedFrame(s, 0.69);
        for (const x of [-0.46, 0.46])
          block(x, 0.925, -0.13, 0.055, 0.065, 0.72);
        for (const z of [0.17, 0.43]) block(0.475, 0, z, 0.05, 0.85, 0.038);
        for (const y of [0.16, 0.32, 0.48, 0.64])
          block(0.475, y, 0.3, 0.05, 0.032, 0.29);
      } else {
        bedFrame(s, 0.22);
        for (const x of [-0.46, 0.46]) {
          block(x, 0.93, 0, 0.065, 0.07, 1);
          for (let i = 1; i <= 9; i++)
            block(x, 0.29, i / 10 - 0.5, 0.04, 0.66, 0.026);
        }
        for (const z of [-0.47, 0.47]) {
          block(0, 0.93, z, 1, 0.07, 0.06);
          for (let i = 1; i <= 6; i++)
            block(i / 7 - 0.5, 0.29, z, 0.035, 0.66, 0.04);
        }
      }
      break;
    case "wardrobe":
    case "wallCabinet":
    case "lowCabinet":
    case "shoeCabinet":
    case "tvConsole":
      cupboard(s, Math.max(1, Math.min(4, Math.round(w / 0.54))), 1);
      if (key === "shoeCabinet")
        for (const y of [0.21, 0.29, 0.37])
          block(0, y, 0.452, 0.85, 0.018, 0.018);
      break;
    case "mirrorCabinet":
      cupboard(s, 2, 1);
      for (const x of [-0.25, 0.25]) block(x, 0.08, 0.48, 0.45, 0.86, 0.025);
      break;
    case "slidingCabinet":
      block(0, 0, -0.05, 1, 1, 0.9);
      block(-0.24, 0.02, 0.41, 0.52, 0.96, 0.08);
      block(0.24, 0.02, 0.46, 0.52, 0.96, 0.08);
      block(0.04, 0.32, 0.5, 0.016, 0.34, 0.013);
      break;
    case "nightstand":
    case "drawers":
      if (key === "drawers" && w > h * 1.4) cupboard(s, 2, 3);
      else cupboard(s, 1, key === "nightstand" ? 2 : 5);
      break;
    case "bookshelf":
    case "toyStorage":
      shelves(
        s,
        Math.max(1, Math.min(4, Math.round(w / 0.51))),
        Math.max(2, Math.min(6, Math.round(h / 0.38))),
      );
      break;
    case "entryConsole":
    case "desk":
      legs(0.93);
      block(0, 0.94, 0, 1, 0.06, 1, 0.016);
      cupboard(s, key === "entryConsole" ? 2 : 1, 1, 0.93, 0.74);
      break;
    case "cornerDesk":
      block(0, 0.93, -0.235, 1, 0.07, 0.53);
      block(-0.305, 0.93, 0.265, 0.39, 0.07, 0.47);
      for (const [x, z] of [
        [-0.44, -0.44],
        [0.44, -0.44],
        [0.44, -0.04],
        [-0.44, 0.44],
        [-0.16, 0.44],
      ])
        block(x, 0, z, 0.05, 0.93, 0.05);
      break;
    case "standingDesk":
      block(0, 0.93, 0, 1, 0.07, 1, 0.015);
      for (const x of [-0.37, 0.37]) {
        block(x, 0, 0, 0.09, 0.05, 0.88);
        block(x, 0.05, 0, 0.08, 0.88, 0.13);
      }
      break;
    case "vanity":
      legs(0.5);
      block(0, 0.45, 0, 1, 0.095, 1, 0.025);
      block(0, 0.53, -0.37, 0.08, 0.23, 0.07);
      cushion(0, 0.78, -0.38, 0.61, 0.44, 0.075);
      break;
    default:
      return false;
  }
  return true;
}
