export const homeStyles = {
  原木奶油:
    "全屋使用暖白哑光墙、浅橡木地板和木作。沙发用沙色织物，床品用暖白亚麻。自然日光，保留门洞和通道，湿区使用协调的防滑砖。",
  现代胡桃木:
    "全屋使用浅灰米色墙、烟熏橡木地板和深胡桃木家具。沙发用深青色织物，床品用炭灰和米白，搭配哑黑五金。自然日光，保留门洞和通道，湿区使用协调的防滑砖。",
};

// 旧全景只有房间名。同名房间无法唯一定位时，保留历史记录供手动查看。
export function roomLookup(rooms) {
  const byId = new Map();
  const byName = new Map();
  for (const room of rooms) {
    byId.set(room.id, room);
    byName.set(room.name, byName.has(room.name) ? undefined : room);
  }
  return ({ context }) =>
    context.roomId ? byId.get(context.roomId) : byName.get(context.roomName);
}

export function groupPanoramas(
  rooms,
  findRoom,
  records,
  projectId,
  inherited,
  candidates,
) {
  const groups = new Map(
    rooms.map((room) => [room.id, { room, matches: [], outdated: false }]),
  );
  const inheritedSet = new Set(inherited);
  const versions = [];
  for (const record of records) {
    if (record.archived || record.context?.framing !== "panorama") continue;
    if (record.context.projectId === projectId) {
      versions.push(record);
      const room = findRoom(record);
      if (room) groups.get(room.id).matches.push(record);
    } else if (inheritedSet.has(record)) {
      versions.push(record);
    }
  }
  // 先使用当前版本，再补入经白模与区域图比对通过的历史全景。
  const outdated = new Set(candidates.map(findRoom));
  for (const record of inherited) {
    const room = findRoom(record);
    if (!room) continue;
    groups.get(room.id).matches.push(record);
    outdated.delete(room);
  }
  for (const group of groups.values())
    group.outdated = outdated.has(group.room);
  return { groups: [...groups.values()], versions, inheritedSet };
}

export function matchRoomStyles({ groups, inheritedSet }, brief) {
  const prompt = brief.prompt.trim();
  const exterior = brief.exterior;
  const description = brief.exteriorDescription.trim();
  return groups.map(({ room, matches, outdated }) => {
    const active = matches.find((record) =>
      ["queued", "generating"].includes(record.status),
    );
    const sameStyle = matches.filter(
      (record) =>
        record.prompt === prompt &&
        (record.context.exterior || "auto") === exterior &&
        (exterior !== "custom" ||
          record.context.exteriorDescription === description),
    );
    const matching = sameStyle.find((record) => record.status === "ready");
    const ready =
      matching || matches.find((record) => record.status === "ready");
    const needsStyle = !sameStyle.some((record) =>
      ["ready", "queued", "generating"].includes(record.status),
    );
    return {
      room,
      outdated,
      inherited: inheritedSet.has(ready),
      latest: matches[0],
      active,
      ready,
      matching,
      needsStyle,
    };
  });
}
