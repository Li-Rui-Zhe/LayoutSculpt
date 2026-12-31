import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { StudioScene } from "../src/viewer/StudioScene.js";
import { initialStudio } from "../src/hooks/useStudio.js";
import { materials, materialCategories, showcase } from "../src/catalog.js";
import { loadCustomTextures } from "../src/materials/customTextures.js";

function fixture() {
  const loads = [],
    loading = [],
    discarded = [],
    installed = [];
  const scene = Object.assign(Object.create(StudioScene.prototype), {
    revision: 0,
    disposed: false,
    active: true,
    cachedModels: new Map(),
    originals: new Map(),
    thumbnails: {},
    modelSize: new THREE.Vector3(),
    center: new THREE.Vector3(),
    scene: new THREE.Scene(),
    sun: new THREE.DirectionalLight(),
    camera: new THREE.OrthographicCamera(),
    controls: {
      target: new THREE.Vector3(),
      cursor: new THREE.Vector3(),
      update() {},
    },
    ground: new THREE.Object3D(),
    guide: new THREE.Object3D(),
    renderer: { domElement: { style: {}, dataset: {} }, shadowMap: { needsUpdate: false } },
    composer: { render() {} },
    state: structuredClone(initialStudio),
    callbacks: {
      onLoading: (value) => loading.push(value),
      onView: () => installed.push(scene.modelUrl),
    },
    light() {},
    surfaceTexture() { return new THREE.Texture(); },
    resize() {},
    async loadModel(url) {
      loads.push(url);
      return { scene: model(url) };
    },
  });
  function model(url) {
    const geometry = new THREE.BoxGeometry(4, 2, 3);
    geometry.addEventListener("dispose", () => discarded.push(url));
    const material = new THREE.MeshStandardMaterial({ color: "#eeeeee" });
    material.userData.surface_category = "walls";
    return new THREE.Mesh(geometry, material);
  }
  return { scene, loads, loading, discarded, installed, model };
}

test("俯视和三维复位保留渲染器的镜头惯性设置", async () => {
  for (const enabled of [false, true]) {
    const { scene } = fixture();
    scene.controls.enableDamping = enabled;
    await scene.load("A");
    scene.reset(true);
    assert.equal(scene.controls.enableDamping, enabled);
    scene.reset(false);
    assert.equal(scene.controls.enableDamping, enabled);
  }
});

test("缩略图结束前恢复选中光照，错误路径也不能残留其他光照", () => {
  let displayed, light;
  let ratio = 2;
  const engine = {
    width: 920,
    height: 600,
    renderPreview: StudioScene.prototype.renderPreview,
    withPixelRatio: StudioScene.prototype.withPixelRatio,
    renderer: {
      getPixelRatio: () => ratio,
      setPixelRatio: (value) => { ratio = value; },
    },
    state: { preset: "morning" },
    light(value) {
      light = value;
    },
    composer: {
      setPixelRatio(value) {
        assert.equal(value, ratio);
      },
      render() {
        displayed = light;
      },
    },
    thumbnail() {
      assert.equal(ratio, 0.5);
      return displayed;
    },
    callbacks: {
      onThumbnails(thumbs) {
        assert.equal(displayed, "morning");
        assert.equal(thumbs.night, "night");
      },
    },
  };
  StudioScene.prototype.refreshThumbnails.call(engine);
  assert.equal(displayed, "morning");
  assert.equal(ratio, 2);
  engine.thumbnail = () => {
    throw new Error("capture failed");
  };
  assert.throws(
    () => StudioScene.prototype.refreshThumbnails.call(engine),
    /capture failed/,
  );
  assert.equal(displayed, "morning");
  assert.equal(ratio, 2);
});

test("异步导出在编码完成前恢复画布，同步取景仍返回数据地址", async () => {
  const { scene } = fixture();
  scene.softwareRendering = true;
  scene.ao = { enabled: true };
  const passes = [];
  scene.composer.render = () => passes.push(scene.ao.enabled);
  scene.renderPreview();
  let finish, ratio = 1;
  Object.assign(scene.renderer, {
    capabilities: { maxTextureSize: 4096 },
    getSize: (size) => size.set(1024, 768),
    getPixelRatio: () => ratio,
    setPixelRatio: (value) => { ratio = value; },
  });
  scene.composer.setPixelRatio = (value) => assert.equal(value, ratio);
  scene.renderer.domElement.toBlob = (callback, type) => {
    assert.equal(type, "image/png");
    assert.equal(ratio, 4);
    finish = callback;
  };
  scene.renderer.domElement.toDataURL = (type) => `data:${type}`;
  const pending = scene.snapshot({ maxDimension: 4096, asBlob: true });
  assert.equal(ratio, 1);
  assert.equal(scene.dirty, true);
  finish(new Blob(["test"]));
  assert.equal((await pending).size, 4);
  assert.equal(scene.snapshot({ type: "image/jpeg" }), "data:image/jpeg");
  assert.equal(ratio, 1);
  scene.ao.enabled = false;
  scene.renderPreview();
  assert.equal(scene.ao.enabled, false);
  assert.deepEqual(passes, [false, true, true, false]);
});

test("已查看的任务复用模型并恢复镜头，材质仍按任务独立应用", async () => {
  const { scene, loads, loading } = fixture();
  await scene.load("A");
  const a = scene.model;
  scene.apply({ ...initialStudio, selected: { walls: "wall-matte" } });
  scene.camera.position.set(12, 18, 24);
  scene.camera.zoom = 1.5;
  scene.topView = true;
  await scene.load("B");
  scene.apply(initialStudio);
  assert.notEqual(scene.model, a);
  assert.equal(scene.model.material.color.getHexString(), "eeeeee");
  scene.apply({ ...initialStudio, selected: { walls: "wall-matte" } });
  loading.length = 0;
  await scene.load("A");
  assert.equal(scene.model, a);
  assert.deepEqual(loads, ["A", "B"]);
  assert.deepEqual(loading, [false]);
  assert.equal(scene.model.material.color.getHexString(), "e9e5dc");
  assert.equal(scene.camera.zoom, 1.5);
  assert.equal(scene.topView, true);
  assert.deepEqual(scene.camera.position.toArray(), [12, 18, 24]);
  assert.equal(scene.renderer.domElement.style.visibility, "visible");
});

test("切换到另一个任务还没加载完就返回时重新应用缓存模型的墙面", async () => {
  const { scene } = fixture();
  await scene.load("A");
  scene.apply({ ...initialStudio, selected: { walls: "wall-matte" } });
  const pending = scene.load("B");
  await scene.load("A");
  await pending;
  assert.equal(scene.modelUrl, "A");
  assert.equal(scene.model.material.color.getHexString(), "e9e5dc");
});

test("自定义材质比模型晚到时重新应用，保存后的刷新不复用保存前的列表", async (t) => {
  const { scene } = fixture();
  const id = "texture:" + "a".repeat(64);
  const texture = { id, categories: ["walls"], color: "#abcdef", surface: id };
  const state = { ...initialStudio, selected: { walls: id } };
  await scene.load("A");
  scene.apply(state);
  assert.equal(scene.model.material.color.getHexString(), "eeeeee");
  const originalCategories = { ...materialCategories };
  const originalLength = materials.length;
  t.after(() => {
    materials.length = originalLength;
    Object.assign(materialCategories, originalCategories);
  });
  let reads = 0;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ items: ++reads === 1 ? [] : [texture] }),
  );
  const initial = loadCustomTextures();
  const refreshed = loadCustomTextures(true);
  await Promise.all([initial, refreshed]);
  assert.ok(materialCategories.walls.includes(id));
  scene.apply(state);
  assert.equal(scene.model.material.color.getHexString(), "abcdef");
  assert.ok(scene.model.material.map);
});

test("首次取景等模型和阴影就绪后只绘制一次", () => {
  const { scene, model } = fixture();
  scene.host = { clientWidth: 960, clientHeight: 640 };
  scene.width = 960;
  scene.height = 640;
  delete scene.resize;
  const frames = [];
  scene.composer.render = () => {
    frames.push({ fitting: scene.fittingCamera, shadow: scene.renderer.shadowMap.needsUpdate });
  };
  scene.installModel("A", { model: model("A") });
  assert.deepEqual(frames, [{ fitting: false, shadow: true }]);
});

test("加载示例时灯罩不遮挡自身光源，墙体仍可投射阴影", () => {
  const { scene, model } = fixture();
  const house = new THREE.Group();
  const wall = model("wall");
  house.add(wall);
  const glass = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 0.02),
    new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.2 }),
  );
  house.add(glass);
  const shades = ["床头灯罩", "床头灯罩001", "落地灯灯罩"].map(
    (name, index) => {
      const shade = new THREE.Mesh(
        new THREE.SphereGeometry(0.1),
        new THREE.MeshStandardMaterial(),
      );
      shade.name = name;
      shade.userData = { fixture_id: String(index), fixture_lumens: 350 };
      shade.position.set(index, 1.5, 0);
      house.add(shade);
      return shade;
    },
  );
  scene.installModel(showcase.model_url, { model: house });
  assert.equal(house.userData.designLights.length, 3);
  assert.ok(shades.every((shade) => !shade.castShadow && shade.visible));
  assert.equal(wall.castShadow, true);
  assert.equal(glass.castShadow, false);
});

test("快速切换时迟到模型被释放，不能覆盖当前任务", async () => {
  const { scene, installed, discarded, model } = fixture();
  let finishA;
  scene.loadModel = (url) =>
    url === "A"
      ? new Promise((resolve) => {
          finishA = () => resolve({ scene: model(url) });
        })
      : Promise.resolve({ scene: model(url) });
  const pending = scene.load("A");
  await scene.load("B");
  finishA();
  await pending;
  assert.deepEqual(installed, ["B"]);
  assert.deepEqual(discarded, ["A"]);
  assert.equal(scene.modelUrl, "B");
});

test("缓存有界，淘汰最久未使用的任务并释放几何资源", async () => {
  const { scene, discarded } = fixture();
  for (const url of ["A", "B", "A", "C", "D"]) await scene.load(url);
  assert.equal(scene.cachedModels.size, 2);
  assert.deepEqual(discarded, ["B"]);
  assert.deepEqual([...scene.cachedModels.keys()], ["A", "C"]);
});
