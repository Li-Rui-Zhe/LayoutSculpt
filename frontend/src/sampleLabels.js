import labels from "../../shared/project-labels.json" with { type: "json" };

// Only the bundled model and its saved views have fixed, authored room names.
const sampleLabels = new Map();
for (const key of [
  "sampleTitle",
  "openKitchen",
  "diningRoom",
  "livingRoom",
  "terrace",
  "bedroom",
  "study",
  "bathroom",
]) {
  for (const name of Object.values(labels[key]))
    sampleLabels.set(name, labels[key]);
}

export function sampleLabel(name, language) {
  return sampleLabels.get(name)?.[language] ?? name;
}

export function sampleRooms(rooms, language) {
  return rooms.map((room) => ({
    ...room,
    name: sampleLabel(room.name, language),
  }));
}

export function viewLabels(context, language) {
  // Imported previews may also use the fallback project ID.
  if (
    context?.projectId !== "sample" ||
    (context.title && sampleLabels.get(context.title) !== labels.sampleTitle)
  ) {
    return context;
  }
  return {
    ...context,
    title: sampleLabel(context.title, language),
    roomName: sampleLabel(context.roomName, language),
  };
}
