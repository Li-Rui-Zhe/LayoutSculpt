import { useEffect, useRef, useState } from "react";
import { objectFocusBounds } from "./objectFocus.js";
import { planOrigin } from "./liveModel.js";
import { bounds } from "./geometry.js";

export function useEditorFocus({ isActive, isScene, root, svg, navigation }) {
  const [focusRequest, setFocusRequest] = useState(null);
  const focusSerial = useRef(0);
  const focusObject = (selection, object, document) => {
    const request = {
      ...selection,
      id: object?.edit_id || object?.id,
      token: ++focusSerial.current,
    };
    setFocusRequest(request);
    if (document && !isScene && object) {
      const box = objectFocusBounds(document, request);
      if (box) {
        const origin = planOrigin(document),
          plan = bounds(document.layout);
        const spanX = box.max.x - box.min.x,
          spanY = box.max.z - box.min.z;
        navigation.focus(
          {
            x: (box.min.x + box.max.x) / 2 + origin.x,
            y: (box.min.z + box.max.z) / 2 + origin.y,
          },
          Math.max(
            1.2,
            Math.min(4, plan.width / (spanX * 2), plan.height / (spanY * 2)),
          ),
        );
      }
    }
  };
  useEffect(() => {
    if (!focusRequest || !isActive) return;
    const frame = requestAnimationFrame(() => {
      const panel = root.current?.querySelector(".edit-inspector");
      if (panel) panel.scrollTop = 0;
      const list = root.current?.querySelector(".edit-object-list");
      const selectedRow = list?.querySelector('[aria-pressed="true"]');
      if (selectedRow) {
        const rowBox = selectedRow.getBoundingClientRect(),
          listBox = list.getBoundingClientRect();
        list.scrollTop +=
          rowBox.top - listBox.top - (list.clientHeight - rowBox.height) / 2;
      }
      const dimension = panel?.querySelector(
        'input[data-field="height"], input[data-field="width"]',
      );
      const group = dimension?.closest("details");
      if (group) group.open = true;
      panel?.focus({ preventScroll: true });
      const canvas = isScene
        ? root.current?.querySelector(".scene-editor-canvas")
        : svg.current;
      canvas?.scrollIntoView({ block: "nearest", behavior: "auto" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest, isActive, isScene]);
  return { focusRequest, focusObject, clearFocus: () => setFocusRequest(null) };
}
