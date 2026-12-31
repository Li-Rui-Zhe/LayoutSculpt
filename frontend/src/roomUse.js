// Room IDs can be arbitrary strings, including Object prototype property names.
export function roomUse(layout, room, fallback = room.kind) {
  const uses = layout.room_uses;
  return uses && Object.hasOwn(uses, room.id) ? uses[room.id] : fallback;
}
