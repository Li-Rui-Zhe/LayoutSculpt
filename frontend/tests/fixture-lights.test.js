import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  installFixtureLights,
  setOverheadLightsVisible,
  updateFixtureLights,
} from "../src/viewer/fixtureLights.js";
import { presets } from "../src/catalog.js";
import { bindLiveLayers, syncLiveLayers } from "../src/editor/liveLayers.js";

test("示例陈设层移动、隐藏时光源和照射目标同步", () => {
  const model = new THREE.Group();
  const marker = new THREE.Mesh(new THREE.SphereGeometry(.1), new THREE.MeshStandardMaterial());
  marker.position.set(1, 2, 1);
  marker.userData = { fixture_id: "sample", fixture_kind: "pendant", fixture_lumens: 300, presentation_layer_id: "decor" };
  model.add(marker);
  installFixtureLights(model);
  const doc = { layout: { outline: [{x: 0, y: 0}, {x: 4, y: 4}],
    presentation_layers: [{id: "decor", x: 3, y: 3, elevation: 0, visible: true}] } };
  const groups = bindLiveLayers(model, doc);
  const {light} = model.userData.designLights[0];
  const before = light.getWorldPosition(new THREE.Vector3());
  doc.layout.presentation_layers[0].x += 2;
  syncLiveLayers(groups, doc);
  assert.equal(light.getWorldPosition(new THREE.Vector3()).x, before.x + 2);
  assert.equal(light.parent, marker.parent);
  assert.equal(light.target.parent, marker.parent);
  doc.layout.presentation_layers[0].visible = false;
  syncLiveLayers(groups, doc);
  assert.equal(light.parent.visible, false);
});

test("吸顶灯向下柔光，隐藏外形仍保留光照，亮度调节保持线性", () => {
  const model = new THREE.Group();
  const marker = new THREE.Mesh(new THREE.SphereGeometry(.1), new THREE.MeshStandardMaterial());
  marker.position.set(2, 2.6, 3);
  marker.userData = { fixture_id: "ceiling", fixture_kind: "ceiling", fixture_lumens: 1200, fixture_visual_placeholder: true };
  model.add(marker);
  installFixtureLights(model);
  const fixture = model.userData.designLights[0];
  assert.equal(fixture.light.isSpotLight, true);
  assert.equal(marker.visible, false);
  assert.ok(fixture.light.target.position.y < fixture.light.position.y);
  updateFixtureLights(model, true, 1);
  const full = fixture.light.intensity;
  assert.ok(full > 0);
  updateFixtureLights(model, true, .5);
  assert.equal(fixture.light.intensity, full / 2);
});

test("落地灯只对自身灯罩使用柔光近似，保留其他光源与墙体的投影", () => {
  for (const metadata of [false, true]) {
    const model = new THREE.Group();
    model.position.set(10, 0, -3);
    const marker = new THREE.Object3D();
    marker.position.set(2, 1.5, 3);
    marker.userData = {
      fixture_id: "lamp",
      fixture_kind: "floor_lamp",
      fixture_lumens: 650,
    };
    model.add(marker);
    const shade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, 0.055),
      new THREE.MeshStandardMaterial(),
    );
    shade.name = metadata ? "重命名灯罩" : "落地灯顶罩_42";
    shade.position.set(2, 1.66, 3);
    shade.castShadow = true;
    shade.userData = { fixture_owner_id: "lamp", fixture_soft_shadow: true };
    const unrelated = shade.clone();
    unrelated.name = "落地灯顶罩_42";
    unrelated.userData = metadata
      ? { fixture_owner_id: "other", fixture_soft_shadow: true }
      : {};
    const originalHook = unrelated.onBeforeShadow;
    model.add(shade, unrelated);
    installFixtureLights(model);
    const { light } = model.userData.designLights[0];
    assert.equal(light.castShadow, true);
    assert.equal(shade.castShadow, true);
    assert.equal(unrelated.onBeforeShadow, originalHook);
    const material = new THREE.MeshDistanceMaterial();
    const args = [
      null,
      shade,
      null,
      light.shadow.camera,
      shade.geometry,
      material,
      null,
    ];
    for (let face = 0; face < 6; face++) {
      shade.onBeforeShadow(...args);
      assert.equal(material.depthWrite, false);
      assert.equal(material.colorWrite, false);
      shade.onAfterShadow(...args);
      assert.equal(material.depthWrite, true);
      assert.equal(material.colorWrite, true);
    }
    args[3] = new THREE.PerspectiveCamera();
    shade.onBeforeShadow(...args);
    assert.equal(material.depthWrite, true);
    assert.equal(material.colorWrite, true);
    shade.onAfterShadow(...args);
  }
});

test("三种环境光照，灯具位置、强度、开关独立且安装幂等", () => {
  assert.deepEqual(
    presets.map((p) => p.id),
    ["midday", "sunset", "night"],
  );
  const model = new THREE.Group();
  model.position.set(3, 0, 2);
  for (let i = 0; i < 2; i++) {
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.1),
      new THREE.MeshStandardMaterial({ emissive: "#ffd091" }),
    );
    bulb.position.set(i, 2, 1);
    bulb.userData = {
      fixture_id: `l${i}`,
      fixture_lumens: 800,
      fixture_temperature: 3000,
      fixture_enabled: i === 0,
    };
    model.add(bulb);
  }
  installFixtureLights(model);
  installFixtureLights(model);
  assert.equal(model.userData.designLights.length, 2);
  const [a, b] = model.userData.designLights;
  assert.deepEqual(a.light.position.toArray(), [0, 2, 1]);
  updateFixtureLights(model, true);
  assert.ok(a.light.intensity > 0);
  assert.equal(b.light.visible, false);
  assert.equal(a.materials[0].emissiveIntensity, 2);
  updateFixtureLights(model, false);
  assert.equal(a.light.intensity, 0);
  assert.equal(a.materials[0].emissiveIntensity, 0);
  const other = new THREE.Group();
  installFixtureLights(other);
  updateFixtureLights(other, true);
  assert.equal(other.userData.designLights.length, 0);
});

test("灯具高度烘焙在网格中时，光源仍位于灯罩中心；隐藏外形不影响照明", () => {
  for (const baked of [true, false]) {
    const model = new THREE.Group();
    model.position.set(7, 0.3, -4);
    model.rotation.y = 0.4;
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.15),
      new THREE.MeshStandardMaterial({ emissive: "#ffe0b5" }),
    );
    mesh.position.set(2, baked ? 0 : 2.45, -1);
    if (baked) mesh.geometry.translate(0, 2.45, 0);
    mesh.userData = {
      fixture_id: "room_main",
      fixture_kind: "pendant",
      fixture_lumens: 1200,
      fixture_temperature: 3000,
      fixture_enabled: true,
      fixture_visual_placeholder: true,
    };
    model.add(mesh);
    installFixtureLights(model);
    const { light } = model.userData.designLights[0];
    assert.ok(light.position.distanceTo(new THREE.Vector3(2, 2.45, -1)) < 1e-6);
    assert.ok(
      light.target.position.distanceTo(new THREE.Vector3(2, 1.45, -1)) < 1e-6,
    );
    assert.equal(mesh.visible, false);
    updateFixtureLights(model, true);
    assert.equal(light.visible, true);
    assert.ok(light.intensity > 0);
    updateFixtureLights(model, false);
    assert.equal(light.visible, false);
  }
});

test("示例模型的灯罩在夜晚点亮，且不改变共享材质或普通模型", () => {
  const model = new THREE.Group();
  const shared = new THREE.MeshStandardMaterial({ color: "#eee8dc" });
  for (const name of ["床头灯罩", "床头灯罩.001", "落地灯灯罩"]) {
    const shade = new THREE.Mesh(new THREE.SphereGeometry(0.1), shared);
    shade.name = name;
    shade.userData = { fixture_id: String(model.children.length), fixture_lumens: 350 };
    shade.position.set(1, 1.5, 2);
    model.add(shade);
  }
  installFixtureLights(model);
  assert.equal(model.userData.designLights.length, 3);
  assert.equal(shared.emissiveIntensity, 1);
  assert.notEqual(model.children[0].material, shared);
  updateFixtureLights(model, true);
  assert.ok(model.userData.designLights.every(({ light }) => light.visible));
  assert.ok(
    model.userData.designLights.every(
      ({ materials }) => materials[0].emissiveIntensity === 2,
    ),
  );
  updateFixtureLights(model, false);
  assert.ok(model.userData.designLights.every(({ light }) => !light.visible));

  const ordinary = new THREE.Group();
  ordinary.add(new THREE.Mesh(new THREE.SphereGeometry(0.1), shared));
  ordinary.children[0].name = "床头灯罩";
  installFixtureLights(ordinary);
  assert.equal(ordinary.userData.designLights.length, 0);
});

test("只隐藏带标记的灯泡和吊线，保留实际灯具与独立光源", () => {
  const model = new THREE.Group();
  const mesh = (name, data, x = 0) => {
    const item = new THREE.Mesh(
      new THREE.SphereGeometry(0.1),
      new THREE.MeshStandardMaterial(),
    );
    item.name = name;
    item.userData = data;
    item.position.set(x, 2.4, 0);
    model.add(item);
    return item;
  };
  const source = (id, kind, extra = {}) => ({
    fixture_id: id,
    fixture_kind: kind,
    fixture_lumens: 900,
    fixture_temperature: 3000,
    fixture_enabled: true,
    ...extra,
  });
  const pendant = mesh("灯泡_1", source("pendant", "pendant", { fixture_visual_placeholder: true }));
  const wire = mesh("吊灯吊线_2", { fixture_visual_placeholder: true });
  const holder = mesh("吊灯灯座_3", { fixture_visual_placeholder: true });
  const unmarked = mesh("吊灯灯座_4", {});
  const bulb = mesh(
    "自定义标记",
    source("new", "bulb", { fixture_visual_placeholder: true }),
    1,
  );
  const base = mesh("自定义底座", {
    fixture_visual_placeholder: true,
    fixture_visual_id: "new",
  });
  const floorLamp = mesh("灯泡_floor_4", source("floor", "floor_lamp"), 2);
  const realPendant = mesh(
    "灯泡_designed_5",
    source("designed", "pendant", { fixture_visual_placeholder: false }),
    3,
  );
  const before = structuredClone(bulb.userData);
  installFixtureLights(model);
  for (const item of [pendant, wire, holder, bulb, base])
    assert.equal(item.visible, false);
  assert.equal(model.userData.hiddenFixtureVisualCount, 5);
  assert.equal(floorLamp.visible, true);
  assert.equal(realPendant.visible, true);
  assert.deepEqual(bulb.userData, before);
  updateFixtureLights(model, true);
  assert.equal(model.userData.designLights.length, 4);
  for (const { light } of model.userData.designLights) {
    assert.equal(light.parent, model);
    assert.equal(light.visible, true);
    assert.ok(light.intensity > 0);
  }
  assert.deepEqual(
    model.userData.designLights[1].light.position.toArray(),
    [1, 2.4, 0],
  );
  const intensities = model.userData.designLights.map(({ light }) => light.intensity);
  for (const visible of [true, false]) {
    setOverheadLightsVisible(model, visible);
    for (const item of [pendant, wire, holder, bulb, base])
      assert.equal(item.visible, visible);
    assert.equal(model.userData.hiddenFixtureVisualCount, visible ? 0 : 5);
    assert.equal(floorLamp.visible, true);
    assert.equal(realPendant.visible, true);
    assert.equal(unmarked.visible, true);
    assert.deepEqual(
      model.userData.designLights.map(({ light }) => light.intensity),
      intensities,
    );
  }
  updateFixtureLights(model, false);
  assert.ok(
    model.userData.designLights.every(
      ({ light }) => !light.visible && light.intensity === 0,
    ),
  );
  assert.equal(bulb.visible, false);
});

test("柔化照明后亮度仍随流明线性变化，色温与关闭状态独立保留", () => {
  const model = new THREE.Group();
  for (const [i, lumens, temperature, enabled] of [
    [0, 600, 2700, true],
    [1, 1200, 6500, true],
    [2, 1200, 3000, false],
  ]) {
    const marker = new THREE.Object3D();
    marker.userData = {
      fixture_id: String(i),
      fixture_lumens: lumens,
      fixture_temperature: temperature,
      fixture_enabled: enabled,
    };
    model.add(marker);
  }
  installFixtureLights(model);
  updateFixtureLights(model, true);
  const [warm, cool, off] = model.userData.designLights;
  assert.equal(cool.light.intensity / warm.light.intensity, 2);
  assert.ok(warm.light.color.r > warm.light.color.b);
  assert.ok(cool.light.color.b > cool.light.color.r);
  assert.equal(off.light.intensity, 0);
  assert.equal(off.light.visible, false);
  updateFixtureLights(model, false);
  assert.ok(
    model.userData.designLights.every(({ light }) => light.intensity === 0),
  );
});
