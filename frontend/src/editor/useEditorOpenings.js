import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import rules from "../../../shared/space-rules.json" with { type: "json" };
import { wallLength } from "./geometry.js";
import { validateOpening } from "./openingPlacement.js";

export function useEditorOpenings({
  layout,
  tool,
  setError,
  setSelected,
  onBegin,
  onAdd,
}) {
  const { t } = useTranslation();
  const [wallId, setWallId] = useState("");
  const [pickingWall, setPickingWall] = useState(false);
  const [openingKind, setOpeningKind] = useState(null);
  const [openingSequence, setOpeningSequence] = useState(0);
  const [openingPreview, setOpeningPreview] = useState(null);
  const [openingAnchor, setOpeningAnchor] = useState(null);
  const cancelOpening = () => {
    setPickingWall(false);
    setOpeningKind(null);
    setOpeningPreview(null);
    setOpeningAnchor(null);
  };
  const openingTool = ["openings", "passages"].includes(tool);
  const targetWallId = layout?.walls.some((wall) => wall.id === wallId)
    ? wallId
    : layout?.walls[0]?.id || "";
  useEffect(() => {
    setPickingWall(false);
  }, [tool]);
  const chooseOpeningWall = (id, point) => {
    setWallId(id);
    setSelected(null);
    setPickingWall(false);
    setError("");
    if (openingKind && point) {
      const wall = layout.walls.find((wall) => wall.id === id);
      if (!wall) return setOpeningAnchor(null);
      const length = wallLength(wall);
      setOpeningAnchor({
        wallId: id,
        offset: length
          ? ((point.x - wall.start.x) * (wall.end.x - wall.start.x) +
              (point.y - wall.start.y) * (wall.end.y - wall.start.y)) /
            length
          : 0,
      });
    } else setOpeningAnchor(null);
  };

  function addOpening(kind, targetId = targetWallId) {
    if (!layout.walls.some((wall) => wall.id === targetId)) {
      setError({ localKey: "live.selectAWallForTheDoor" });
      return;
    }
    if (layout.openings.length >= rules.maxOpenings) {
      setError({ localKey: "live.openingLimit" });
      return;
    }
    onBegin(kind === "passage" ? "passages" : "openings");
    chooseOpeningWall(targetId);
    setOpeningPreview(null);
    setOpeningKind(kind);
    setOpeningSequence((value) => value + 1);
  }

  function commitOpening(opening) {
    const errors = validateOpening(layout, opening);
    if (errors.length) {
      setError(errors.join(" "));
      return;
    }
    onAdd(opening);
  }

  const openingChoices =
    tool === "passages"
      ? { passage: t("live.openPassage") }
      : { door: t("live.door"), window: t("live.window") };

  return {
    pickingWall,
    setPickingWall,
    openingKind,
    openingPreview,
    setOpeningPreview,
    cancelOpening,
    openingTool,
    targetWallId,
    chooseOpeningWall,
    openingChoices,
    openingSequence,
    openingAnchor,
    addOpening,
    commitOpening,
    setWallId,
  };
}
