import { furnitureNames } from "./geometry.js";

const sizes = {
  sofa: [2, 0.85, 0.85],
  bed: [1.5, 2, 0.9],
  table: [1.2, 0.8, 0.75],
  chair: [0.45, 0.45, 0.8],
  cabinet: [1, 0.45, 1.5],
  counter: [1.2, 0.6, 0.85],
  bathtub: [0.7, 1.5, 0.6],
  toilet: [0.4, 0.65, 0.75],
  sink: [0.6, 0.45, 0.85],
  plant: [0.4, 0.4, 0.8],
  rug: [1.5, 1, 0.03],
  desk: [1.2, 0.6, 0.75],
  shower: [0.9, 0.9, 2.1],
  shower_walk_in: [1, 1, 2.1],
  shower_open: [0.9, 0.9, 2.1],
  refrigerator: [0.65, 0.65, 1.8],
  television: [1.24, 0.42, 1.36],
  wall_television: [1.24, 0.1, 0.71],
  tv_console: [1.8, 0.4, 0.52],
  coffee_table: [1.1, 0.62, 0.42],
  side_table: [0.45, 0.45, 0.55],
  nightstand: [0.48, 0.4, 0.52],
  bookshelf: [0.9, 0.32, 1.85],
  shoe_cabinet: [1, 0.35, 1.05],
  washing_machine: [0.6, 0.62, 0.85],
  dishwasher: [0.6, 0.6, 0.85],
  oven: [0.6, 0.6, 0.85],
  armchair: [0.78, 0.8, 0.86],
  bench: [0.9, 0.36, 0.46],
};

export const basicFurnitureKinds = Object.keys(sizes);

export function furnitureTemplate(kind) {
  const [width, depth, height] = sizes[kind];
  return {
    kind,
    name: furnitureNames[kind],
    auto_name: true,
    width,
    depth,
    height,
    elevation: kind === "wall_television" ? 1.05 : 0,
    rotation: 0,
  };
}
