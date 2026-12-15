import {
  Armchair,
  Lightbulb,
  SquareDashed,
  BrickWall,
  DoorOpen,
  Route,
} from "lucide-react";
import { boundaryNames } from "./balcony.js";
import { furnitureNames, openingNames } from "./geometry.js";

export const tools = [
  ["furniture", Armchair, "家具"],
  ["walls", BrickWall, "墙体"],
  ["rooms", SquareDashed, "地板 / 空间"],
  ["openings", DoorOpen, "门窗"],
  ["passages", Route, "通道"],
  ["lights", Lightbulb, "灯具"],
];
export function objects(doc, type) {
  return type === "furniture" ? doc.furniture.items : doc.layout[type];
}
export function duplicateFurnitureNames(items) {
  const names = new Set(),
    duplicates = new Set();
  for (const item of items) {
    if (!item.name) continue;
    if (names.has(item.name)) duplicates.add(item.name);
    else names.add(item.name);
  }
  return duplicates;
}
export function labelFor(item, type, index, duplicates) {
  if (type === "furniture") {
    if (!item.name) return `${furnitureNames[item.kind]} ${index + 1}`;
    return duplicates?.has(item.name)
      ? `${item.name} · #${index + 1}`
      : item.name;
  }
  if (type === "lights" || type === "rooms") return item.name;
  if (type === "walls") {
    const kind =
      item.boundary_type && item.boundary_type !== "wall"
        ? boundaryNames[item.boundary_type]
        : item.exterior
          ? "外墙"
          : "隔墙";
    return `墙体 ${index + 1} · ${kind}`;
  }
  return `${openingNames[item.kind]} ${index + 1}`;
}
