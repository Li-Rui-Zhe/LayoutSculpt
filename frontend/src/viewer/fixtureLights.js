import * as THREE from "three";
const colors = {
  2700: "#ffd6a3",
  3000: "#ffe0b5",
  4000: "#fff0d8",
  6500: "#e2edff",
};
// Calibrate saved lumens for the real-time preview; keep brightness linear so
// the editor's intensity and on/off controls retain their meaning.
const previewIntensity = 0.55;
const sampleFixtures = [
  { name: "床头灯罩", id: "sample_bedside_left", lumens: 350 },
  { name: "床头灯罩.001", id: "sample_bedside_right", lumens: 350 },
  { name: "落地灯灯罩", id: "sample_floor_lamp", lumens: 650 },
];

// Approximate an extended, diffused emitter: its own nearby shade must not
// magnify a point-source silhouette across the room. Keep the shade's shadows
// from sunlight and every other lamp, and keep all architectural occlusion.
function softenOwnShadeShadow(mesh, light) {
  const before = mesh.onBeforeShadow;
  const after = mesh.onAfterShadow;
  let saved;
  mesh.onBeforeShadow = function (...args) {
    before.apply(this, args);
    const [, , , camera, , material] = args;
    if (camera !== light.shadow.camera) return;
    saved = {
      material,
      depthWrite: material.depthWrite,
      colorWrite: material.colorWrite,
    };
    material.depthWrite = false;
    material.colorWrite = false;
  };
  mesh.onAfterShadow = function (...args) {
    if (saved) {
      Object.assign(saved.material, {
        depthWrite: saved.depthWrite,
        colorWrite: saved.colorWrite,
      });
      saved = undefined;
    }
    after.apply(this, args);
  };
}

function fixtureShades(model, data, position) {
  const shades = [];
  const legacyName =
    data.fixture_kind === "floor_lamp"
      ? /^落地灯顶罩(?:_\d+)?$/
      : data.fixture_kind === "table_lamp"
        ? /^台灯顶罩(?:_\d+)?$/
        : null;
  model.traverse((obj) => {
    if (!obj.isMesh) return;
    if (obj.userData.fixture_owner_id) {
      if (
        obj.userData.fixture_owner_id === data.fixture_id &&
        obj.userData.fixture_soft_shadow
      )
        shades.push(obj);
      return;
    }
    // Older GLBs have independent shade nodes without owner metadata. Restrict
    // compatibility to the builder's known cap geometry immediately above a bulb.
    if (!legacyName?.test(obj.name)) return;
    const center = model.worldToLocal(
      new THREE.Box3().setFromObject(obj).getCenter(new THREE.Vector3()),
    );
    const offset = data.fixture_kind === "floor_lamp" ? 0.16 : 0.1;
    if (
      Math.hypot(center.x - position.x, center.z - position.z) < 0.015 &&
      Math.abs(center.y - position.y - offset) < 0.015
    )
      shades.push(obj);
  });
  return shades;
}

function fixtureMarkers(model) {
  const markers = [];
  model.traverse((marker) => {
    if (marker.userData.fixture_id)
      markers.push({ marker, data: marker.userData });
  });
  return markers;
}

export function isOverheadLight(kind) {
  return ["bulb", "pendant", "ceiling", "downlight"].includes(kind);
}

// 只在加载时收集外形，拖动、切换显示时无需遍历整屋或改动独立光源。
const overheadMeshes = new WeakMap();

export function registerOverheadMeshes(model, meshes) {
  overheadMeshes.set(model, meshes);
  setOverheadLightsVisible(model, false);
}

export function setOverheadLightsVisible(model, visible) {
  const meshes = overheadMeshes.get(model);
  if (!meshes) return;
  for (const mesh of meshes) mesh.visible = visible;
  model.userData.hiddenFixtureVisualCount = visible ? 0 : meshes.length;
}

export function hidePlaceholderVisuals(model, markers = fixtureMarkers(model)) {
  const legacyKinds = new Set(
    markers
      .filter(
        ({ marker, data }) =>
          data.fixture_visual_placeholder !== false &&
          (data.fixture_kind === "bulb" ||
            (data.fixture_kind === "pendant" &&
              marker.name.startsWith("灯泡_"))),
      )
      .map(({ data }) => data.fixture_kind),
  );
  const meshes = [];
  model.traverse((obj) => {
    if (!obj.isMesh) return;
    const data = obj.userData;
    const placeholder =
      data.fixture_visual_placeholder ??
      ((data.fixture_id &&
        (data.fixture_kind === "bulb" ||
          (data.fixture_kind === "pendant" && obj.name.startsWith("灯泡_")))) ||
        (legacyKinds.has("bulb") && obj.name.startsWith("灯泡底座_")) ||
        (legacyKinds.has("pendant") && /^(吊灯灯座|吊灯吊线)_/.test(obj.name)));
    if (!placeholder) return;
    obj.castShadow = false;
    meshes.push(obj);
  });
  registerOverheadMeshes(model, meshes);
}

export function installFixtureLights(model, { sample = false } = {}) {
  if (model.userData.designLights) return;
  const markers = fixtureMarkers(model);
  if (sample && markers.length === 0) {
    for (const fixture of sampleFixtures) {
      const marker =
        model.getObjectByName(fixture.name) ||
        model.getObjectByName(
          THREE.PropertyBinding.sanitizeNodeName(fixture.name),
        );
      if (!marker) continue;
      const color = colors[3000];
      marker.traverse((obj) => {
        if (!obj.isMesh) return;
        obj.material = [obj.material].flat().map((material) => {
          const shade = material.clone();
          shade.emissive?.set(color);
          shade.emissiveIntensity = 0;
          return shade;
        });
        if (obj.material.length === 1) obj.material = obj.material[0];
      });
      markers.push({
        marker,
        data: {
          fixture_id: fixture.id,
          fixture_lumens: fixture.lumens,
          fixture_temperature: 3000,
          fixture_enabled: true,
        },
      });
    }
  }
  model.updateMatrixWorld(true);
  model.userData.designLights = markers.map(({ marker, data }) => {
    const LightType = ["pendant", "downlight", "ceiling"].includes(
      data.fixture_kind,
    )
      ? THREE.SpotLight
      : THREE.PointLight;
    const light = new LightType(
      colors[data.fixture_temperature] || colors[3000],
      0,
      0,
      2,
    );
    light.name = `人工设计光源_${data.fixture_id}`;
    if (data.presentation_layer_id) {
      light.userData.presentation_layer_id = data.presentation_layer_id;
      if (light.isSpotLight)
        light.target.userData.presentation_layer_id =
          data.presentation_layer_id;
    }
    // GLB may bake elevation into vertices rather than the node transform.
    // Anchor illumination to the emitting surface, including already saved GLBs.
    const emitter = new THREE.Vector3();
    if (marker.isMesh && marker.geometry?.attributes.position?.count) {
      marker.geometry.computeBoundingBox();
      marker.geometry.boundingBox.getCenter(emitter);
      marker.localToWorld(emitter);
    } else {
      marker.getWorldPosition(emitter);
    }
    light.position.copy(model.worldToLocal(emitter));
    if (light.isSpotLight) {
      light.angle =
        Math.PI *
        (data.fixture_kind === "downlight"
          ? 0.18
          : data.fixture_kind === "ceiling"
            ? 0.42
            : 0.38);
      light.penumbra = 1;
      light.decay = 2;
      light.target.position
        .copy(light.position)
        .add(new THREE.Vector3(0, -1, 0));
      model.add(light.target);
    }
    light.castShadow = data.fixture_cast_shadow !== false;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.radius = light.isSpotLight ? 5 : 7;
    light.shadow.bias = -0.001;
    light.shadow.normalBias = 0.035;
    light.shadow.camera.near = 0.1;
    light.shadow.camera.far = 30;
    for (const shade of fixtureShades(model, data, light.position))
      softenOwnShadeShadow(shade, light);
    const materials = [],
      surfaces = [];
    const ownedMaterials = new Map();
    marker.traverse((obj) => {
      if (obj.isMesh) {
        // 各灯泡可能共用 GLB 材质，独立开关/色温不能串到其他灯具。
        const own = (material) => {
          if (!ownedMaterials.has(material))
            ownedMaterials.set(material, material.clone());
          return ownedMaterials.get(material);
        };
        obj.material = Array.isArray(obj.material)
          ? obj.material.map(own)
          : own(obj.material);
        surfaces.push(obj);
        obj.castShadow = false;
        for (const m of [obj.material].flat())
          if (m.emissive) materials.push(m);
      }
    });
    model.add(light);
    return {
      id: data.fixture_id,
      light,
      materials,
      surfaces,
      enabled: data.fixture_enabled !== false,
      lumens: Number(data.fixture_lumens) || 0,
      // 吸顶灯向下漫射，减少剖切后向天空与外部地面发光；不改用户保存的流明。
      previewScale: data.fixture_kind === "ceiling" ? 0.65 : 1,
    };
  });
  // Lights are siblings of their geometry. Hiding a placeholder never hides
  // its illumination or removes its editable source record.
  hidePlaceholderVisuals(model, markers);
}

export function syncFixtureParameters(model, lights) {
  const byId = new Map(lights.map((light) => [light.id, light]));
  for (const fixture of model?.userData.designLights || []) {
    const value = byId.get(fixture.id);
    if (!value) continue;
    fixture.enabled = value.enabled !== false;
    fixture.lumens = value.lumens;
    const color = colors[value.temperature] || colors[3000];
    fixture.light.color.set(color);
    for (const material of fixture.materials) material.emissive.set(color);
  }
}

export function updateFixtureLights(model, night, strength = 1) {
  for (const fixture of model?.userData.designLights || []) {
    const enabled = night && fixture.enabled && fixture.lumens > 0;
    fixture.light.intensity = enabled
      ? (fixture.lumens / (4 * Math.PI)) *
        previewIntensity *
        strength *
        (fixture.previewScale ?? 1)
      : 0;
    fixture.light.visible = enabled;
    for (const material of fixture.materials)
      material.emissiveIntensity = enabled ? 2 * strength : 0;
  }
}
