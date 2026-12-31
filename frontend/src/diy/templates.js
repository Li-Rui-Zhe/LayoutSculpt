import { i18n } from "../i18n/index.js";
import { newPart } from "./design.js";

const part = (name, values) => ({ ...newPart(), name, ...values });
export function furnitureTemplate(kind) {
  let parts;
  if (kind === "bed") {
    parts = [
      part(i18n.t("diy.insetPlinth"), {
        shape: "rounded_box",
        width: 1.3,
        depth: 1.73,
        height: 0.11,
        color: "#684c3c",
      }),
      part(i18n.t("diy.woodBedFrame"), {
        shape: "rounded_box",
        width: 1.62,
        depth: 2.08,
        height: 0.22,
        z: 0.1,
        color: "#8b674e",
      }),
      part(i18n.t("diy.fabricMattress"), {
        shape: "rounded_box",
        width: 1.58,
        depth: 2,
        height: 0.22,
        z: 0.32,
        color: "#eee7dc",
        roughness: 0.95,
      }),
      part(i18n.t("diy.paddedHeadboard"), {
        shape: "rounded_box",
        width: 1.7,
        depth: 0.13,
        height: 0.95,
        y: -0.99,
        z: 0.1,
        color: "#c6b8a2",
        roughness: 0.95,
      }),
      part(i18n.t("diy.lightQuilt"), {
        shape: "rounded_box",
        width: 1.59,
        depth: 1.2,
        height: 0.06,
        y: 0.35,
        z: 0.54,
        color: "#a8b4aa",
        roughness: 0.95,
      }),
      ...[-0.4, 0.4].map((x) =>
        part(i18n.t("diy.pillow"), {
          shape: "rounded_box",
          width: 0.65,
          depth: 0.43,
          height: 0.12,
          x,
          y: -0.67,
          z: 0.54,
          color: "#f3eee5",
          roughness: 0.95,
        }),
      ),
    ];
  } else if (kind === "sofa") {
    parts = [
      part(i18n.t("diy.base"), {
        shape: "rounded_box",
        width: 2.1,
        depth: 0.9,
        height: 0.18,
        z: 0.12,
        color: "#897765",
      }),
      ...[-0.45, 0.45].map((x) =>
        part(i18n.t("diy.seatCushion"), {
          shape: "rounded_box",
          width: 0.88,
          depth: 0.71,
          height: 0.17,
          x,
          y: 0.06,
          z: 0.3,
          color: "#d9d1c5",
          roughness: 0.94,
        }),
      ),
      ...[-0.45, 0.45].map((x) =>
        part(i18n.t("diy.backCushion"), {
          shape: "rounded_box",
          width: 0.88,
          depth: 0.19,
          height: 0.43,
          x,
          y: -0.35,
          z: 0.42,
          color: "#d9d1c5",
          roughness: 0.94,
        }),
      ),
      ...[-0.99, 0.99].map((x) =>
        part(i18n.t("diy.armrest"), {
          shape: "rounded_box",
          width: 0.16,
          depth: 0.89,
          height: 0.38,
          x,
          z: 0.3,
          color: "#c7bcac",
          roughness: 0.94,
        }),
      ),
      ...[-0.85, 0.85].flatMap((x) =>
        [-0.31, 0.31].map((y) =>
          part(i18n.t("diy.woodFoot"), {
            width: 0.06,
            depth: 0.06,
            height: 0.12,
            x,
            y,
            color: "#70533f",
          }),
        ),
      ),
    ];
  } else if (kind === "shelf") {
    parts = [
      ...[-0.46, 0.46].map((x) =>
        part(i18n.t("diy.sidePanel"), {
          x,
          width: 0.04,
          depth: 0.32,
          height: 1.8,
        }),
      ),
      ...[0.06, 0.48, 0.9, 1.32, 1.76].map((z) =>
        part(i18n.t("diy.shelf"), {
          width: 0.88,
          depth: 0.32,
          height: 0.04,
          z,
        }),
      ),
      part(i18n.t("diy.backPanel"), {
        width: 0.88,
        depth: 0.02,
        height: 1.76,
        y: -0.15,
        color: "#d8c2a0",
      }),
    ];
  } else if (kind === "table" || kind === "desk") {
    parts = [
      part(i18n.t("diy.roundedDesktop"), {
        shape: "rounded_box",
        width: 1.2,
        depth: 0.75,
        height: 0.06,
        z: 0.7,
      }),
      ...[-0.48, 0.48].flatMap((x) =>
        [-0.27, 0.27].map((y) =>
          part(i18n.t("diy.woodTableLeg"), {
            shape: "cylinder",
            x,
            y,
            width: 0.055,
            depth: 0.055,
            height: 0.7,
          }),
        ),
      ),
    ];
  } else if (kind === "cabinet") {
    parts = [
      part(i18n.t("diy.insetBase"), {
        width: 1.06,
        depth: 0.28,
        height: 0.105,
        color: "#6e5647",
      }),
      part(i18n.t("diy.cabinetBody"), {
        width: 1.2,
        depth: 0.35,
        height: 0.85,
        z: 0.1,
      }),
      ...[-0.3, 0.3].map((x) =>
        part(i18n.t("diy.cabinetDoor"), {
          x,
          y: -0.19,
          width: 0.59,
          depth: 0.025,
          height: 0.79,
          z: 0.13,
          color: "#e5e0d2",
        }),
      ),
      ...[-0.08, 0.08].map((x) =>
        part(i18n.t("diy.brassHandle"), {
          x,
          y: -0.215,
          width: 0.018,
          depth: 0.025,
          height: 0.15,
          z: 0.49,
          color: "#b79558",
          metallic: 0.8,
          roughness: 0.3,
        }),
      ),
    ];
  } else {
    parts = [
      part(i18n.t("diy.seatCushion"), {
        shape: "rounded_box",
        width: 0.5,
        depth: 0.48,
        height: 0.08,
        z: 0.43,
        color: "#d3c8b7",
      }),
      part(i18n.t("diy.backrest"), {
        shape: "rounded_box",
        width: 0.5,
        depth: 0.07,
        height: 0.4,
        y: 0.22,
        z: 0.48,
        color: "#d3c8b7",
      }),
      ...[-0.2, 0.2].flatMap((x) =>
        [-0.18, 0.18].map((y) =>
          part(i18n.t("diy.chairLeg"), {
            shape: "cylinder",
            x,
            y,
            width: 0.035,
            depth: 0.035,
            height: 0.43,
          }),
        ),
      ),
    ];
  }
  return {
    name: {
      table: i18n.t("diy.roundedSolidWoodDiningTable"),
      cabinet: i18n.t("diy.doubleDoorEntryCabinet"),
      chair: i18n.t("diy.upholsteredDiningChair"),
      bed: i18n.t("diy.woodDoubleBedWithPaddedHeadboard"),
      sofa: i18n.t("diy.twoSeatFabricSofa"),
      desk: i18n.t("diy.simpleSolidWoodDesk"),
      shelf: i18n.t("diy.openFiveTierBookcase"),
    }[kind],
    category: "furniture",
    parts,
  };
}
