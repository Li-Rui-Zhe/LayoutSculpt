[LayoutSculpt](../README.md) / [Documentation](README.en.md) · [简体中文](source-evidence-recognition.md)

# Detailed recognition and overlays

## Read a plan

1. **Locate the evidence.** The first pass finds the outline, visible wall lines, opening endpoints, room labels and reliable dimension spans. It reads the original drawing without a candidate layout or decorating brief.
2. **Read rooms and openings.** The detailed pass uses the located walls to place room interiors and openings. It can use up to three overlapping crops alongside the original image.
3. **Convert and validate.** All coordinates refer to pixels in the full drawing. The program applies a common meters-per-pixel scale and checks for self-intersections, overlapping rooms and openings beyond their host walls.
4. **Review independently.** With review enabled, a separate pass sees the image and crop locations without the proposed structure or design notes. The app compares the two reads for outline, bedroom count, room labels, walls, opening positions, types and widths.
5. **Resolve disagreements.** Corrections must pass geometry, access and source checks. Remaining uncertainties are recorded. The default continues automatically. **Review plan first** adds one checkpoint before modeling.

Independent review and its transient connection retry share a time budget, normally 300 seconds. A timeout can leave a usable structure with an incomplete review. Account or quota problems may require resuming after restoring access. Completed, validated reads can be reused within a job even with the cross-job cache disabled.

## Compare walls and openings

The workspace compares wall coverage in both directions, excluding doors, windows and open passages. It checks possible missing stretches against the source pixels. Blank areas are skipped. A faint line in one read may generate a note. Repeated evidence or a clear wall can trigger local review. Weak evidence or timeout leaves the original structure available for inspection.

Opening endpoints are projected back to the drawing to compare location, width and type. Uncertain observations and spans below eight pixels skip this check. Clear conflicts can use the stage's existing correction attempt. Local segmentation can provide extra door and window candidates during the same read. Type conflicts take priority for crops. If both reads miss an opening, it can still be absent from the result.

Both providers use image resolution and half-wall thickness when comparing walls. The checks retain the distance an opening extends past a wall endpoint. The reviewer checks the source before correcting the host wall or opening. A crop can be reused for final review only when the source and candidate versions match.

## Local calibration with DeepSeek

When LayoutLens is available, local segmentation supplies horizontal and vertical wall candidates. The app checks pale walls against the background on both sides to reduce false edges from shadows. The detailed read receives wall endpoints and candidate boxes. Independent review remains separate.

After geometry validation, clear matches can align walls, connected boundaries and openings. A box that matches two openings is ambiguous and cannot move either one. Local alignment preserves the host wall and opening width. With sparse evidence you can still inspect the masks.

| `local_geometry` in `source-alignment.json` | Meaning |
| --- | --- |
| `fallback` | No usable wall segments. |
| `sparse` | Total segment length below 40% of the draft perimeter. |
| `guided` | The model received positioning hints. |
| `aligned` | The program adjusted coordinates. |

The `moves` field records pixel locations and offsets along walls. Later review can refine the final layout. [LayoutLens setup and offline installation](getting-started.en.md#local-wall-door-and-window-recognition)

## Inspect the result

Open **Original → Overlay** in a completed project. Adjust opacity or switch back to the original image. Green wall lines break at openings to reveal the drawing beneath them.

| Mark | Meaning |
| --- | --- |
| Green | Wall |
| Blue | Window |
| Solid purple | Door |
| Short magenta dashes | Doorless passage |
| Dashed orange during review | Independently identified boundary |
| Red box | A potential conflict or area with weak evidence |

The optional local segmentation layer shows predicted wall, door and window pixels. The layout overlay shows the structure used for modeling. The source record includes image dimensions, digest, pixel origin, scale, crop positions and comparison notes. Older projects can show the overlay if they have these records.

## Scale and limits

Dimension spans with reversed endpoints count once. The program uses the median of the consistent majority and records discarded outliers. If only the independent read supplies at least two consistent dimensions, the app can recalculate the whole layout and validate it before accepting the new scale. A difference above 5% between measured scales prompts review.

Without a reliable dimension, the first estimate assumes a 10 m long side. When multiple independent door widths agree and look implausibly narrow, a typical 0.85 m opening can provide a better estimate. The detailed path also checks unusually small bedrooms against door symbols. Both estimates remain uncalibrated. Use a known wall length to calibrate the plan.

The outline check can identify up to two local recesses, projections or slanted-wall differences even when overall overlap is good. Opening center tolerance is the larger of 10 cm and three source pixels. These thresholds identify areas to inspect. Geometry validation alone cannot measure recognition accuracy. Low resolution is a warning when the structure remains readable.

Reidentifying the plan creates a linked version with fresh recognition and review. Resuming a job reuses its verified steps. The selected provider receives the original and any necessary crops. Local crops, diagnostics and test output stay under the ignored data directory.

[Generation pipeline](ai-pipeline-design.en.md) · [Design workflows](design-workflows.en.md) · [Historical measurements in Chinese](source-evidence-recognition.md#验证)
