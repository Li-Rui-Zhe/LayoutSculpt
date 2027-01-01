import { localError } from "../apiErrors.js";
import { modelResources } from "./modelResources.js";
import { i18n } from "../i18n/index.js";
import * as THREE from "three";
import categoryColors from "../../../assets/panorama-categories.json";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { whiteFurnitureInstances } from "./whiteFurnitureInstances.js";
import { panoramaLandmarks } from "./panoramaSemantics.js";
import {
  panoramaAnchorFinder,
  panoramaObjects,
  panoramaSightline,
} from "./panoramaAnchors.js";
import { panoramaEyeFinder, panoramaFocus } from "./panoramaFraming.js";
import {
  bindLiveFurniture,
  syncLiveFurniture,
  liveKey,
} from "../editor/liveModel.js";
import { canSyncLiveScene } from "../editor/liveSceneUpdates.js";
import { buildTour } from "./tourModel.js";
import { openRoomYaw } from "./tourPresentation.js";
import { recommendedRooms } from "./RoomViews.js";
import { TourCeiling } from "./TourCeiling.js";
import { hidePlaceholderVisuals } from "./fixtureLights.js";

const width = 2048;
const near = 0.025;
const far = 100;
// 固定相机不需要步行碰撞余量，也能为狭小的玄关或卫生间取景。
const tourOptions = { minimumClearance: 0.12 };

// 同一眼点采集六个方向，再把立方体投影到整张经纬全景。
const projection = {
  vertexShader: `
    varying vec2 screenUv;
    void main() {
      screenUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: `
    #include <packing>
    uniform samplerCube room;
    uniform samplerCube roomDepth;
    uniform vec2 clipRange;
    uniform bool shadeClay;
    uniform float rotation;
    varying vec2 screenUv;

    // 深度沿所在立方体面的轴测量，换回射线参数后才能跨面比较。
    float rayDepth(vec3 ray) {
      float depth = unpackRGBAToDepth(textureCube(roomDepth, ray));
      vec3 axis = abs(ray);
      return -perspectiveDepthToViewZ(depth, clipRange.x, clipRange.y) /
        max(axis.x, max(axis.y, axis.z));
    }

    // 对称采样抵消平墙斜率，只有两侧整体更靠近相机的凹角才压暗。
    // 半径用米表示，遮挡跨越前后景时衰减，避免家具外圈出现黑边。
    float contactLight(vec3 ray, float longitude) {
      float distanceToEye = rayDepth(ray);
      if (distanceToEye >= clipRange.y) return 1.0;
      vec3 tangent = vec3(-sin(longitude), 0., cos(longitude));
      vec3 up = cross(tangent, ray);
      float occlusion = 0.;
      vec2 axis = vec2(1., 0.);
      // 每对采样旋转 1.2 弧度，远景至少跨过几个深度像素，避免平面出现波纹。
      for (int i = 0; i < 16; ++i) {
        float radius = max(0.035, distanceToEye * 0.014) + 0.24 * float(i * i) / 225.;
        vec3 offset = (tangent * axis.x + up * axis.y) * (radius / distanceToEye);
        float a = distanceToEye - rayDepth(ray + offset);
        float b = distanceToEye - rayDepth(ray - offset);
        float range = 1.0 - smoothstep(0.18, 0.58, max(abs(a), abs(b)));
        occlusion += range * smoothstep(0.25, 1.5, (a + b) / radius);
        axis = mat2(0.36237, 0.93203, -0.93203, 0.36237) * axis;
      }
      return 1.0 - 0.53 * occlusion / 16.;
    }

    void main() {
      float longitude = (screenUv.x - 0.5) * 6.28318530718 + rotation;
      float latitude = (screenUv.y - 0.5) * 3.14159265359;
      float horizontal = cos(latitude);
      vec3 direction = vec3(
        horizontal * cos(longitude), sin(latitude), horizontal * sin(longitude)
      );
      gl_FragColor = textureCube(room, direction);
      if (shadeClay) gl_FragColor.rgb *= contactLight(direction, longitude);
      #include <colorspace_fragment>
    }
  `,
};

function relativeLongitude(longitude, rotation) {
  const offset = longitude - rotation;
  return Math.atan2(Math.sin(offset), Math.cos(offset));
}

// 优先把接缝放在连续的中性色区域。用低分辨率预渲染查找
// 横向色差和竖向边缘都较少的一段，避开窗框、家具轮廓与窗外天空。
function seamRotation(renderer, scene, camera) {
  const probeWidth = 360;
  const probeHeight = 180;
  renderer.setSize(probeWidth, probeHeight, false);
  renderer.render(scene, camera);
  const gl = renderer.getContext();
  const pixels = new Uint8Array(probeWidth * probeHeight * 4);
  gl.readPixels(
    0,
    0,
    probeWidth,
    probeHeight,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    pixels,
  );
  const rowOffset = (x, y) =>
    4 * ((probeHeight - 1 - y) * probeWidth + ((x + probeWidth) % probeWidth));
  const colorDistance = (a, b) =>
    (Math.abs(pixels[a] - pixels[b]) +
      Math.abs(pixels[a + 1] - pixels[b + 1]) +
      Math.abs(pixels[a + 2] - pixels[b + 2])) /
    3;

  let best = Infinity;
  let boundary = 0;
  for (let x = 0; x < probeWidth; x++) {
    let cost = 0;
    for (let y = 52; y < 133; y += 2) {
      const current = rowOffset(x, y);
      const rgb = pixels.subarray(current, current + 3);
      const weight = y >= 67 && y <= 109 ? 2 : 1;
      cost += Math.max(...rgb) - Math.min(...rgb);
      for (const offset of [-10, -6, -3, 3, 6, 10])
        cost += weight * colorDistance(current, rowOffset(x + offset, y));
      if (y >= 60 && y <= 122)
        cost += 2 * colorDistance(current, rowOffset(x, y + 2));
    }
    if (cost < best) {
      best = cost;
      boundary = x;
    }
  }
  return (2 * Math.PI * (boundary + 0.5)) / probeWidth;
}

function landmarksFor(objects, eye, room, visiblePoint) {
  const landmarks = [];
  for (const item of objects.values()) {
    const { index, label, guideLabel, kind, bounds } = item;
    if (item.room !== room.id || !label) continue;
    const point = visiblePoint(eye, index, bounds);
    if (!point) continue;
    const center = point.sub(eye);
    landmarks.push({
      index,
      label,
      guideLabel,
      kind,
      yaw: Math.atan2(center.z, center.x),
      pitch: Math.atan2(center.y, Math.hypot(center.x, center.z)),
    });
    if (landmarks.length === 32) break;
  }
  return landmarks;
}

export function panoramaDoors(room, view) {
  if (!room?.doors.length || !Number.isFinite(view?.rotation)) return [];
  const rotation = THREE.MathUtils.degToRad(view.rotation);
  return room.doors.map((door) => ({
    ...door,
    yaw: relativeLongitude(door.yaw, rotation),
  }));
}

export async function loadPanoramaProject(
  modelUrl,
  edit = null,
  layoutUrl = null,
) {
  const [{ scene: model }, layout] = await Promise.all([
    new GLTFLoader().loadAsync(modelUrl),
    !edit && layoutUrl
      ? fetch(layoutUrl, { signal: AbortSignal.timeout(5000) })
          .then((response) => (response.ok ? response.json() : null))
          .catch(() => null)
      : null,
  ]);
  let captureLayout = layout;
  const disposeModel = modelResources(model);
  let session;
  let disposed = false;
  try {
    if (edit) {
      const current = new Map(
        edit.current.furniture.items.map((item, i) => [liveKey(item, i), item]),
      );
      captureLayout = {
        outline: edit.base.layout.outline,
        rooms: edit.current.layout.rooms,
        room_uses: edit.current.layout.room_uses,
        furniture: edit.base.furniture.items.map((item, i) =>
          current.get(liveKey(item, i)),
        ),
      };
      const groups = bindLiveFurniture(model, edit.base);
      if (
        !canSyncLiveScene(edit.base, edit.current, {
          furnitureKeys: [...groups.keys()],
        })
      )
        throw localError("tours.exportingTheFullEditedModel");
      syncLiveFurniture(groups, edit.current);
      edit.current.furniture.items.forEach((item, index) => {
        const group = groups.get(liveKey(item, index));
        if (!group) return;
        if (!group.visible) {
          // 隐藏的家具也不能占用站位或影响取景。
          group.removeFromParent();
          return;
        }
        group.traverse((node) => {
          if (node.userData.furniture_index != null)
            node.userData.room_id = item.room_id;
        });
      });
    }
    const { available, portals } = buildTour(model, tourOptions);
    const eyePoint = panoramaEyeFinder(model, tourOptions.minimumClearance);
    const preferred = recommendedRooms(available)[0];
    const rooms = available
      .map((room) => {
        const eye = eyePoint(room);
        const doors = portals
          .filter((portal) => portal.rooms.includes(room.id))
          .map((portal) => {
            const destination = available.find(
              (item) => item.id !== room.id && portal.rooms.includes(item.id),
            );
            const x = portal.x - eye.x;
            const z = portal.y - eye.z;
            return {
              id: portal.id,
              roomId: destination.id,
              name: destination.name,
              yaw: Math.atan2(z, x),
              pitch: Math.atan2(portal.height + 0.25 - eye.y, Math.hypot(x, z)),
            };
          });
        return {
          id: room.id,
          name: room.name,
          kind: room.kind,
          eye,
          // 行走以 -Z 为正前方，全景以 +X 为零度。
          openYaw: openRoomYaw(room, { x: eye.x, y: eye.z }) - Math.PI / 2,
          doors,
        };
      })
      .sort(
        (a, b) =>
          Number(b.id === preferred?.id) - Number(a.id === preferred?.id),
      );
    function getSession() {
      if (disposed) throw localError("tours.layoutChanged");
      if (!session || session.lost()) {
        session?.dispose();
        session = openPanoramaCapture(model.clone(true), rooms, captureLayout);
      }
      return session;
    }
    return {
      rooms,
      createOverviewScene() {
        const white = createWhiteModelScene(model.clone(true));
        const furniture = whiteFurnitureInstances(
          white.model,
          captureLayout,
          white.clay,
        );
        furniture.set(true);
        return {
          ...white,
          dispose() {
            furniture.dispose();
            white.dispose();
          },
        };
      },
      capture(id, heading) {
        return getSession().capture(id, heading);
      },
      async captureForGeneration(id, heading, rotation) {
        return getSession().capture(id, heading, rotation);
      },
      referenceForComparison(id, rotation) {
        return getSession().referenceForComparison(id, rotation);
      },
      captureGuide(view) {
        return getSession().captureGuide(view);
      },
      dispose() {
        disposed = true;
        session?.dispose();
        disposeModel();
      },
    };
  } catch (error) {
    disposeModel();
    throw error;
  }
}

function createWhiteModelScene(model) {
  const clay = new THREE.MeshStandardMaterial({
    color: "#e9e8e4",
    roughness: 1,
  });
  const glass = new THREE.MeshStandardMaterial({
    color: "#f0f5f7",
    transparent: true,
    opacity: 0.12,
    roughness: 1,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const floor = new THREE.MeshStandardMaterial({
    color: "#d6d6d1",
    roughness: 1,
  });
  const walls = new THREE.MeshStandardMaterial({
    color: "#f1f1ed",
    roughness: 1,
  });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#e1e6e8");
  scene.add(model);
  hidePlaceholderVisuals(model);

  // glTF 允许省略顶点法线。GLTFLoader 对这些面使用平面着色，
  // 换成白模材质时同样需要保留，否则墙体在鸟瞰下会变黑。
  const flatMaterials = new Map();
  function flatVersion(material) {
    if (!flatMaterials.has(material)) {
      const flat = material.clone();
      flat.flatShading = true;
      flatMaterials.set(material, flat);
    }
    return flatMaterials.get(material);
  }
  model.traverse((mesh) => {
    if (mesh.isLight) mesh.visible = false;
    if (!mesh.isMesh) return;
    const originals = [mesh.material].flat();
    mesh.material = originals.map((material) =>
      (mesh.userData.opening_glass ||
        mesh.userData.boundary_glass ||
        material.transparent) &&
      material.opacity < 0.85
        ? glass
        : mesh.userData.structure_kind === "room"
          ? floor
          : mesh.userData.wall_id
            ? walls
            : clay,
    );
    mesh.castShadow =
      mesh.userData.structure_kind !== "ceiling" &&
      mesh.material.every((material) => !material.transparent);
    mesh.receiveShadow = true;
    if (mesh.material.length === 1) mesh.material = mesh.material[0];
    if (!mesh.geometry.hasAttribute("normal")) {
      mesh.material = Array.isArray(mesh.material)
        ? mesh.material.map(flatVersion)
        : flatVersion(mesh.material);
    }
  });
  const bounds = new THREE.Box3().setFromObject(model);
  const center = bounds.getCenter(new THREE.Vector3());
  const radius = Math.max(
    1,
    bounds.getSize(new THREE.Vector3()).length() * 0.58,
  );
  const hemi = new THREE.HemisphereLight("#ffffff", "#d3d1cb", 2);
  scene.add(hemi);
  const key = new THREE.DirectionalLight("#fffaf3", 1.65);
  key.position.set(-0.65, 1.7, 0.75).multiplyScalar(radius).add(center);
  key.target.position.copy(center);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, {
    left: -radius,
    right: radius,
    top: radius,
    bottom: -radius,
    far: radius * 4,
  });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = 0.008;
  key.shadow.bias = -0.00015;
  key.shadow.radius = 2;
  scene.add(key, key.target);
  return {
    model,
    scene,
    primaryLight: key,
    hemi,
    bounds,
    clay,
    dispose() {
      key.shadow.dispose();
      for (const material of [
        clay,
        glass,
        floor,
        walls,
        ...flatMaterials.values(),
      ])
        material.dispose();
    },
  };
}

function openPanoramaCapture(model, rooms, layout) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  const white = createWhiteModelScene(model);
  const { scene } = white;
  let ceiling, target, quad, screen, depthTarget, depthMaterial;
  const guideMaterials = new Map();
  let finder, furniture;
  function dispose() {
    furniture?.dispose();
    white.dispose();
    ceiling?.dispose();
    for (const material of guideMaterials.values()) material.dispose();
    target?.dispose();
    depthTarget?.dispose();
    depthMaterial?.dispose();
    quad?.geometry.dispose();
    screen?.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
  try {
    furniture = whiteFurnitureInstances(model, layout, white.clay);
    furniture.set(true);
    ceiling = new TourCeiling(scene, model);
    ceiling.material.color.set("#eeeeea");
    target = new THREE.WebGLCubeRenderTarget(768, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
    });
    const camera = new THREE.CubeCamera(near, far, target);
    // 独立的 RGBA 深度图避免部分设备重复采集时读到上一房间的深度。
    depthTarget = new THREE.WebGLCubeRenderTarget(512, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
    });
    depthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
    });
    const depthCamera = new THREE.CubeCamera(near, far, depthTarget);
    const emptyDepth = new THREE.Color(0xffffff);

    function captureRoom(eye, shaded) {
      camera.position.copy(eye);
      camera.update(renderer, scene);
      screen.uniforms.shadeClay.value = shaded;
      if (!shaded) return;
      const background = scene.background;
      try {
        scene.background = emptyDepth;
        scene.overrideMaterial = depthMaterial;
        depthCamera.position.copy(eye);
        depthCamera.update(renderer, scene);
      } finally {
        scene.overrideMaterial = null;
        scene.background = background;
      }
    }

    screen = new THREE.ShaderMaterial({
      ...projection,
      uniforms: {
        room: { value: target.texture },
        roomDepth: { value: depthTarget.texture },
        clipRange: { value: new THREE.Vector2(near, far) },
        shadeClay: { value: false },
        rotation: { value: 0 },
      },
    });
    quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), screen);
    const output = new THREE.Scene();
    output.add(quad);
    const outputCamera = new THREE.Camera();
    function referenceForComparison(roomId, rotation) {
      const room = rooms.find((value) => value.id === roomId);
      captureRoom(room.eye, true);
      screen.uniforms.rotation.value = THREE.MathUtils.degToRad(rotation);
      renderer.setSize(width, width / 2, false);
      renderer.render(output, outputCamera);
      return renderer.domElement;
    }
    function capture(roomId, preferredHeading, fixedRotation) {
      const room = rooms.find((value) => value.id === roomId);
      if (!room)
        throw localError("tours.noAvailableViewpointInThisRoom");
      captureRoom(room.eye, true);
      screen.uniforms.rotation.value = 0;
      // 存档和重拍共用同一个规范化接缝角，避免 GPU 对相差一整圈的浮点数取样略有差异。
      const rotationDegrees = Number.isFinite(fixedRotation)
        ? fixedRotation
        : THREE.MathUtils.radToDeg(
            relativeLongitude(seamRotation(renderer, output, outputCamera), 0),
          );
      const rotation = THREE.MathUtils.degToRad(rotationDegrees);
      screen.uniforms.rotation.value = rotation;
      renderer.setSize(width, width / 2, false);
      renderer.render(output, outputCamera);
      const image = renderer.domElement.toDataURL("image/jpeg", 0.94);
      if (!image.startsWith("data:image/jpeg;base64,"))
        throw localError("tours.whiteModelPanoramaExportFailed");
      if (!finder) {
        const visiblePoint = panoramaSightline(model);
        const objects = panoramaObjects(model, layout, rooms);
        finder = {
          visiblePoint,
          objects,
          anchors: panoramaAnchorFinder(model, visiblePoint, objects),
        };
      }
      const subjects = landmarksFor(
        finder.objects,
        room.eye,
        room,
        finder.visiblePoint,
      );
      const anchors = finder.anchors(room.eye, rotation);
      const landmarks = panoramaLandmarks(
        subjects,
        anchors,
        finder.objects,
        rotation,
        room.id,
      );
      const focus = panoramaFocus(subjects);
      const yaw = preferredHeading ?? focus?.yaw ?? room.openYaw;
      return {
        image,
        roomId: room.id,
        roomName: room.name,
        roomKind: room.kind,
        anchors,
        landmarks,
        heading: THREE.MathUtils.radToDeg(relativeLongitude(yaw, rotation)),
        pitch:
          preferredHeading == null && focus
            ? THREE.MathUtils.clamp(
                THREE.MathUtils.radToDeg(focus.pitch),
                -32,
                20,
              )
            : undefined,
        rotation: rotationDegrees,
      };
    }
    // Generate only on submission, from the exact eye and seam of the saved white view.
    function captureGuide({ roomId, rotation }) {
      const room = rooms.find((item) => item.id === roomId);
      const originals = new Map();
      const background = scene.background;
      try {
        scene.traverse((mesh) => {
          if (!mesh.isMesh) return;
          const kind =
            mesh.userData.opening_kind ||
            mesh.userData.guide_kind ||
            mesh.userData.furniture_kind;
          const color = categoryColors[kind] || "#191919";
          if (!guideMaterials.has(color)) {
            guideMaterials.set(
              color,
              new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
            );
          }
          originals.set(mesh, mesh.material);
          mesh.material = guideMaterials.get(color);
        });
        scene.background = new THREE.Color(0x191919);
        captureRoom(room.eye, false);
        screen.uniforms.rotation.value = THREE.MathUtils.degToRad(rotation);
        renderer.setSize(width, width / 2, false);
        renderer.render(output, outputCamera);
        return new Promise((resolve, reject) =>
          renderer.domElement.toBlob(
            (blob) =>
              blob
                ? resolve(blob)
                : reject(
                    new Error(i18n.t("tours.furnitureMaskExportFailedRetry")),
                  ),
            "image/png",
          ),
        );
      } finally {
        scene.background = background;
        for (const [mesh, material] of originals) mesh.material = material;
      }
    }
    return {
      capture,
      referenceForComparison,
      captureGuide,
      lost: () => renderer.getContext().isContextLost(),
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
