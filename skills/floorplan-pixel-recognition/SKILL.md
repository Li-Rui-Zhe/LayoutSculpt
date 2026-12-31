---
name: floorplan-pixel-recognition
description: Read walls, rooms and openings in full-image pixel coordinates for conversion by the app.
---

Return PixelLayoutExtraction. Establish the outline and wall network from visible wall lines, then rooms and finally openings. Use source_evidence as observations to check, correcting discrepancies only with direct visual support. Explain corrections in warnings. Never add walls based solely on labels or design preferences.

- Use original full-image pixels for outline, room polygon, wall a/b/t and opening offset/width. Keep h, sill_height, bottom and height in meters. The app applies one common horizontal scale. Keep wall thickness within 0.06-0.6 m at the supplied scale. Explain estimates where thickness is uncertain.
- The first image is the full plan. Subsequent detail views show original regions listed in image_views. Map points back to the full image using the crop rectangle and its top-left offset. Preserve the original orientation. Crops clarify detail without adding evidence.
- Follow real recesses. Leave exterior voids outside rooms. Cabinets and furniture do not split bedrooms. Keep open living/dining areas open. Distinguish low balcony guards from full-height walls.
- Check each recognizable source_evidence.openings_px item against the drawing. Assign the real wall and kind, adding only visible openings. Measure offset along the wall from a to the nearer jamb and width between jambs. Recompute offset if the wall direction reverses. Describe the location and evidence of any disagreement with the initial reading in warnings.
- Along balconies and terraces check adjoining doors and windows segment by segment. Use both frames and the track for the full sliding door span. Record separately framed fixed windows separately. Avoid repeating windows over continuous glazing, preserving entrances with threshold or track evidence.
- For a visible open single hinged door, read leaf_px.hinge at the jamb pivot and leaf_px.tip at the free end of the straight leaf inside the room. Use full-image coordinates for both. The app derives hinge and swing. Return leaf_px=null for unclear leaves, sliders, double doors, windows and passages.
- Base input_check on visible structural usability, independent of confidence. Flag illegible dimensions and local uncertainty in warnings without fabricated precision.
