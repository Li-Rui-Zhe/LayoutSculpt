---
name: floorplan-recognition
description: Extract verifiable rooms, walls and openings from a residential floor plan for 3D modeling.
---

Assess input_check and read the plan in one pass. Establish outline and scale, then adjacency, walls and openings. Preserve orientation and handedness. Use the visible structure even when a design preference suggests another layout.

## Input check

- Reject only a clearly unrelated image (not_floorplan, such as a portrait or landscape), blur that obscures main walls (severe_blur), irrecoverably cropped residential boundaries (cropped_structure), or genuinely unreadable main structure (unreadable). Give specific visual evidence. For status=rejected, return empty outline, rooms, walls and openings, a short title asking for another plan, empty scale_note and optionally empty warnings. This overrides completeness requirements. Do not invent geometry or generate an image to fill gaps.
- For legible structure use status=usable, reason=none and describe visible evidence. Accept sketches, monochrome plans, photographs, plans without dimensions, minor cropping of ads or margins, and isolated unclear labels. Explain estimates in scale_note and local doubts in warnings. Reduce confidence for blur, cuts or missing dimensions and explain why. Never use confidence as the acceptance threshold.

## Structure

Return one compact LayoutExtraction with complete outline, rooms, walls and openings. Points in outline and rooms.polygon are [x,y] in meters. Walls use a=start, b=end, t=thickness, h=height, ext=exterior. The app expands this representation. Keep precise coordinates, true wall thickness, turns, diagonal edges, openings and balcony recesses. Omit editor locks, textures, tiling settings and lights.

- Use a simple outline polygon and usable floor polygons aligned to wall faces, avoiding sliver gaps. Connect wall centerlines at the same L/T junction. Avoid parallel duplicates along a shared boundary. Do not add partition walls between open living/dining areas, entries and corridors without visible wall lines.
- Confirm that openings connect the right rooms and corridors. Check the entrance, bedrooms, bathrooms and balconies. Only add openings supported by the image. Estimate window bottom=0.9 and height=1.4 m only if unreadable. Explain any assumed door height.
- Use kind=balcony and balcony_type=open, enclosed or unknown according to the drawing. Explain unknowns in warnings. Appliances do not determine enclosure. Preserve interior dividers, solid sides and windows. Split continuous walls of different heights and attach openings to the correct segment.
- Set boundary_type per segment: wall for solid walls, parapet for solid low guards, glass_railing for glass guards and glazing for enclosed balcony glass. h is total height. sill_height is only the solid glass base, zero if absent. Glass guards carry no ordinary openings. Represent broad glass enclosures with glazing or the windows shown, preserving the full span. Do not guess glass where lines are unclear.
- Distinguish full walls, open balcony guards and low walls below enclosed windows. Use actual heights. For a clearly open balcony with no dimensions, an outer guard may be estimated at 1.1 m for display. Flag the need to verify actual height in warnings. Make no compliance claims. Do not lower all adjacent walls or assign guard height to a full enclosure.
- Preserve visible floor_finish: oak or walnut for readable wood grain, tile for tiles and stone for stone. Use default when unclear or shown only by structural lines. Never infer materials from room use.
