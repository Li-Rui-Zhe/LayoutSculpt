import assert from "node:assert/strict";
import test from "node:test";
import {
  canReuseRoom,
  groupPanoramas,
  matchRoomStyles,
  roomLookup,
} from "../src/components/roamRooms.js";

const rooms = [
  { id: "a", name: "卧室" },
  { id: "b", name: "卧室" },
  { id: "c", name: "客厅" },
];
const findRoom = roomLookup(rooms);
const brief = { prompt: "原木", exterior: "auto", exteriorDescription: "" };

function panorama(id, context, status = "ready") {
  return {
    id,
    status,
    prompt: brief.prompt,
    context: { framing: "panorama", projectId: "current", ...context },
  };
}

test("只按编号匹配房间，不从唯一的名称推断房间编号", () => {
  const legacy = panorama("legacy", { roomName: "卧室" });
  const exact = panorama("exact", { roomName: "卧室", roomId: "b" });
  const removed = panorama("removed", { roomName: "客厅", roomId: "old" });
  const living = panorama("living", { roomName: "客厅" });
  const history = [legacy, exact, removed, living];
  const index = groupPanoramas(rooms, findRoom, history, "current", [], []);
  assert.deepEqual(index.versions, history);
  const [first, second, third] = matchRoomStyles(index, brief);
  assert.equal(first.ready, undefined);
  assert.equal(second.ready, exact);
  assert.equal(third.ready, undefined);
  assert.equal(findRoom(living), undefined);
  assert.equal(findRoom(removed), undefined);
});

test("房间用途变更或缺失后不沿用已有全景", () => {
  const currentRooms = rooms.map((room) => ({ ...room, kind: "study" }));
  const ancestor = (roomId, roomKind) =>
    panorama(roomId, { projectId: "parent", roomId, roomKind });
  const candidates = [
    ancestor("a", "bedroom"),
    ancestor("b", "study"),
    ancestor("c"),
  ];
  const old = panorama("old", { roomId: "a", roomKind: "bedroom" });
  const index = groupPanoramas(
    currentRooms,
    roomLookup(currentRooms),
    [old, ...candidates],
    "current",
    candidates,
    candidates,
  );
  assert.deepEqual(index.versions, [old, candidates[1]]);
  const [changed, same, missing] = matchRoomStyles(index, brief);
  assert.equal(changed.outdated, true);
  assert.equal(changed.needsStyle, true);
  assert.equal(changed.ready, undefined);
  assert.equal(same.matching, candidates[1]);
  assert.equal(missing.matching, undefined);
  assert.equal(missing.outdated, true);
});

test("当前模型和历史全景都缺少房间用途时不跨版本复用", () => {
  const record = panorama("old", { projectId: "parent", roomId: "a" });
  assert.equal(canReuseRoom(findRoom(record), record), false);
});

test("仅沿用比对通过的祖先全景，同风格优先显示当前方案", () => {
  const typedRooms = rooms.map((room) => ({
    ...room,
    kind: room.id === "c" ? "living" : "bedroom",
  }));
  const old = typedRooms.map(({ id, kind }) =>
    panorama(id, { projectId: "parent", roomId: id, roomKind: kind }),
  );
  const current = panorama("new", { roomId: "a", roomKind: "bedroom" });
  const records = [
    ...old,
    panorama("other", { projectId: "other", roomId: "c" }),
    panorama("effect", { framing: "room", roomId: "c" }),
    { ...current, id: "hidden", archived: true },
    current,
  ];
  const inherited = old.slice(0, 2);
  const index = groupPanoramas(
    typedRooms,
    roomLookup(typedRooms),
    records,
    "current",
    inherited,
    old,
  );
  assert.deepEqual(index.versions, [...inherited, current]);
  const [first, second, third] = matchRoomStyles(index, brief);
  assert.equal(first.ready, current);
  assert.equal(first.inherited, false);
  assert.equal(second.inherited, true);
  assert.equal(second.needsStyle, false);
  assert.equal(third.ready, undefined);
  assert.equal(third.outdated, true);
  assert.equal(third.needsStyle, true);
});

test("漫游预设按编号复用，自定义要求和窗景单独匹配", () => {
  const ready = panorama("ready", { roomId: "a", stylePreset: "woodCream" });
  const index = groupPanoramas(rooms, findRoom, [ready], "current", [], []);
  const state = (patch) => matchRoomStyles(index, { ...brief, ...patch })[0];
  const preset = { stylePreset: "woodCream", prompt: "Updated oak brief" };
  assert.equal(state(preset).matching, ready);
  assert.equal(state(preset).needsStyle, false);
  assert.equal(state({ ...preset, exterior: "trees" }).needsStyle, true);
  assert.equal(state({ stylePreset: "modernWalnut" }).needsStyle, true);
  assert.equal(state({}).needsStyle, true);
});

test("换风格或自定义窗景后可看旧图，同设置排队中不会重复补图", () => {
  const window = { exterior: "custom", exteriorDescription: "河岸" };
  const ready = panorama("ready", { roomId: "a" });
  const queued = panorama("queued", { roomId: "a", ...window }, "queued");
  const index = groupPanoramas(
    rooms,
    findRoom,
    [queued, ready],
    "current",
    [],
    [],
  );
  const state = (patch) => matchRoomStyles(index, { ...brief, ...patch })[0];
  assert.equal(state({}).matching, ready);
  assert.equal(state(window).active, queued);
  assert.equal(state(window).needsStyle, false);
  const changed = state({ ...window, exteriorDescription: "树冠" });
  assert.equal(changed.needsStyle, true);
  assert.equal(changed.ready, ready);
  assert.equal(changed.matching, undefined);
  assert.equal(state({ prompt: "胡桃木" }).needsStyle, true);
});
