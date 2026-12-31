import roam from "../i18n/roam.json" with { type: "json" };

// A preset has one generation prompt across locales. User briefs keep their exact text.
export const homeStyles = {
  woodCream: roam.woodCreamBrief.en,
  modernWalnut: roam.modernWalnutBrief.en,
};

export function displayBrief({ stylePreset, prompt }, t) {
  return Object.hasOwn(homeStyles, stylePreset)
    ? t("roam." + stylePreset + "Brief")
    : prompt;
}

export function roomLookup(rooms) {
  const byId = new Map(rooms.map((room) => [room.id, room]));
  return ({ context }) => byId.get(context.roomId);
}

export function canReuseRoom(room, { context }) {
  return !!room?.kind && room.kind === context.roomKind;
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
  const outdated = new Set(candidates.map(findRoom));
  const inheritedSet = new Set(
    inherited.filter((record) => canReuseRoom(findRoom(record), record)),
  );
  const versions = [];
  for (const record of records) {
    if (record.archived || record.context?.framing !== "panorama") continue;
    if (record.context.projectId === projectId) {
      versions.push(record);
      const room = findRoom(record);
      if (!room) continue;
      if (room.kind === record.context.roomKind) groups.get(room.id).matches.push(record);
      else outdated.add(room);
    } else if (inheritedSet.has(record)) {
      versions.push(record);
    }
  }
  // 先使用当前版本，再补入经白模与区域图比对通过的历史全景。
  for (const record of inheritedSet) {
    const room = findRoom(record);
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
        (record.context.stylePreset ?? null) === (brief.stylePreset ?? null) &&
        (brief.stylePreset || record.prompt.trim() === prompt) &&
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
