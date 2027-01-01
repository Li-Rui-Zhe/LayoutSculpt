import { useTranslation } from "react-i18next";
import { localError } from "../apiErrors.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { initialPlacement } from "../library/initialPlacement.js";
import {
  commitFurniturePlacement,
  furniturePlacementAt,
  placeLibraryFurniture,
  validateFurnitureTemplate,
} from "../library/placement.js";
import { isWallMounted } from "../library/wallPlacement.js";
import {
  architecturePlacementAt,
  commitArchitecturePlacement,
  placementPreset,
} from "./architecturePlacement.js";
import { clone, toolFor } from "./geometry.js";

// 平面和三维共用一次放置。移动只更新候选，确认才向草稿提交。
export function useEditorPlacement({
  root,
  document,
  preferredRoomId,
  isActive,
  jobId,
  editorView,
  designMode,
  tool,
  onBegin,
  onPlace,
  setError,
}) {
  const { i18n } = useTranslation();
  const [pending, setPending] = useState(null);
  const committed = useRef(false);
  const placement = pending?.template ? pending : null;
  const architecturePlacement = pending?.configuration ? pending : null;
  const preset =
    architecturePlacement &&
    placementPreset(architecturePlacement.configuration);
  const canRotate = placement
    ? !isWallMounted(placement.template)
    : !!preset && !preset.light && !preset.opening;

  useEffect(() => {
    if (!isActive) setPending(null);
  }, [isActive]);
  useEffect(() => setPending(null), [jobId]);
  useEffect(() => {
    // 构件选择可同时指定目标视图，切换视图时保留构件预览。
    setPending((current) => (current?.template ? null : current));
  }, [editorView, designMode]);
  useEffect(() => {
    if (tool !== "furniture")
      setPending((current) => (current?.template ? null : current));
  }, [tool]);

  function startPlacement(template) {
    validateFurnitureTemplate(document, template);
    if (!document.layout.rooms.length)
      throw localError("draft.createASpaceBeforePlacingFurniture");
    const suggestion = initialPlacement(document, template, preferredRoomId);
    onBegin("furniture");
    committed.current = false;
    setPending({
      template: clone(template),
      point: suggestion ? { x: suggestion.x, y: suggestion.y } : null,
      rotation: suggestion?.rotation ?? template.rotation ?? 0,
      suggested: !!suggestion,
      preferredRoomId,
    });
  }

  function beginArchitecturePlacement(request) {
    const configuration = request.lightPreset
      ? { light_kind: request.lightPreset }
      : request.configuration;
    const target = placementPreset(configuration);
    if (!target)
      throw localError("placement.chooseAValidArchitecturalElement");
    const type = target.light
      ? "lights"
      : target.opening
        ? toolFor("openings", target.opening)
        : "walls";
    onBegin(type, request.view);
    committed.current = false;
    setPending({
      configuration: clone(configuration),
      point: null,
      rotation: 0,
    });
  }

  function changePlacement(patch) {
    setPending((current) => current && { ...current, ...patch });
  }
  function movePlacement(point) {
    changePlacement({ point, suggested: false });
  }
  function rotatePlacement() {
    if (!canRotate) return;
    setPending(
      (current) =>
        current && {
          ...current,
          rotation: (current.rotation + 90) % 360,
          suggested: false,
        },
    );
  }
  function cancelPlacement() {
    if (architecturePlacement) setError("");
    setPending(null);
  }
  function autoPlacement() {
    try {
      const next = placeLibraryFurniture(
        document,
        placement.template,
        placement.preferredRoomId,
      );
      const { x, y, rotation } = next.furniture.items.at(-1);
      changePlacement({ point: { x, y }, rotation, suggested: true });
      setError("");
    } catch (e) {
      setError(e);
    }
  }

  const placementResult = useMemo(
    () =>
      placement?.point && document
        ? furniturePlacementAt(
            document,
            placement.template,
            placement.point,
            placement.rotation,
          )
        : null,
    [document, placement, i18n.language],
  );
  const architectureResult = useMemo(
    () =>
      architecturePlacement && document
        ? architecturePlacementAt(
            document,
            architecturePlacement.configuration,
            architecturePlacement.point,
            architecturePlacement.rotation,
          )
        : null,
    [document, architecturePlacement, i18n.language],
  );

  function confirmPlacement(point = pending?.point) {
    if (!pending || !point || committed.current) return;
    if (architecturePlacement) {
      const invalid = root.current?.querySelector(
        '.architecture-placement-bar input:is(:invalid, [aria-invalid="true"])',
      );
      if (invalid) {
        invalid.focus();
        invalid.reportValidity();
        return;
      }
    }
    let placed;
    try {
      if (placement) {
        const next = commitFurniturePlacement(
          document,
          placement.template,
          point,
          placement.rotation,
        );
        placed = {
          document: next,
          selection: {
            type: "furniture",
            index: next.furniture.items.length - 1,
          },
        };
      } else {
        const result =
          point === architecturePlacement.point
            ? architectureResult
            : architecturePlacementAt(
                document,
                architecturePlacement.configuration,
                point,
                architecturePlacement.rotation,
              );
        placed = commitArchitecturePlacement(result);
      }
    } catch (e) {
      if (placement) movePlacement(point);
      else setError(e);
      return;
    }
    committed.current = onPlace(placed);
  }

  return {
    placement,
    architecturePlacement,
    placementResult,
    architectureResult,
    preset,
    canRotate,
    startPlacement,
    beginArchitecturePlacement,
    changePlacement,
    movePlacement,
    confirmPlacement,
    cancelPlacement,
    rotatePlacement,
    autoPlacement,
  };
}
