import { matchesTerms } from "../text.js";
import { architectureItems } from "./architectureCatalog.js";

const english = {
  wall: [
    "Solid wall",
    "Interior partition · Balcony side wall",
    "A full wall for interior partitions and the sides of balconies.",
  ],
  parapet: [
    "Solid parapet",
    "Open balcony · Solid barrier",
    "A low, solid edge that keeps the view open.",
  ],
  glass_railing: [
    "Glass balcony railing",
    "Low base · Clear glass · Slim frame",
    "A low base with clear glass and slim metal frames for open balcony edges.",
  ],
  glazing: [
    "Balcony glazing",
    "Full enclosure · Adjustable sill",
    "A full-height glass enclosure with independently adjustable overall and sill wall heights.",
  ],
  low_partition: [
    "Half-height partition",
    "Room divider · Low solid wall",
    "A low solid wall with adjustable height to divide a space.",
  ],
  glass_partition: [
    "Full-height glass partition",
    "Clear divider · No solid base",
    "Clear floor-to-ceiling glass with a slim frame that fits the selected wall length.",
  ],
  single_door: ["Single hinged door", "Wood panel · Adjustable swing"],
  double_door: ["Double hinged door", "Paired panels · Symmetric swing"],
  sliding_door: ["Sliding glass door", "Balcony or kitchen · Two tracks"],
  bathroom_door: [
    "Narrow bathroom door",
    "Compact single panel · Separate opening",
  ],
  fixed_window: ["Fixed glass window", "Fixed frame · Clear glass"],
  casement_window: [
    "Double casement window",
    "Separate sashes · Frames and handles",
  ],
  sliding_window: [
    "Two-panel sliding window",
    "Offset tracks · Adjustable sill",
  ],
  full_height_window: ["Full-height fixed window", "Low sill · Ample daylight"],
  frosted_window: ["Frosted bathroom window", "Small window · Frosted glass"],
  doorway: ["Standard open doorway", "Door opening · No door leaf"],
  wide_passage: ["Wide open passage", "Living to dining room · No door leaf"],
};

export function architectureLabel(item, language) {
  if (language !== "en" || !Object.hasOwn(english, item.id)) return item;
  const [name, sub, description] = english[item.id];
  return {
    name,
    sub,
    description:
      description ||
      `${name} fits the selected wall. Adjust width, height, position and opening settings before applying.`,
  };
}

export function filterArchitecture(query, category) {
  return architectureItems.filter((item) => {
    if (category !== "all" && item.category !== category) return false;
    const label = architectureLabel(item, "en");
    return matchesTerms(query, [
      item.name,
      item.sub,
      item.description,
      label.name,
      label.sub,
      label.description,
      item.opening?.kind,
    ]);
  });
}
