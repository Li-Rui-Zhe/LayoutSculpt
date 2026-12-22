import assert from "node:assert/strict";
import test from "node:test";
import {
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

test("重名房间只按编号匹配，无法定位的旧全景仍可手动查看", () => {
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
  assert.equal(third.ready, living);
  assert.equal(findRoom(removed), undefined);
});

test("仅沿用比对通过的祖先全景，同风格优先显示当前方案", () => {
  const old = rooms.map(({ id }) =>
    panorama(id, { projectId: "parent", roomId: id }),
  );
  const current = panorama("new", { roomId: "a" });
  const records = [
    ...old,
    panorama("other", { projectId: "other", roomId: "c" }),
    panorama("effect", { framing: "room", roomId: "c" }),
    { ...current, id: "hidden", archived: true },
    current,
  ];
  const inherited = old.slice(0, 2);
  const index = groupPanoramas(
    rooms,
    findRoom,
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
