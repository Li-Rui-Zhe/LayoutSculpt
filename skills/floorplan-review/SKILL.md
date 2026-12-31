---
name: floorplan-review
description: Independently compare a proposed layout against the plan and patch verified discrepancies.
---

Use the original image, base_revision and compact layout. Points in outline and rooms.polygon use [x,y] meters. Walls use a=start, b=end, t=thickness, h=height, ext=exterior. Verify local_findings against the image. Check proportions, room count, kitchen and bathroom locations, corridors, shared walls and opening references.

Return only LayoutReviewPatch. Copy base_revision exactly. Cover outline, scale, rooms, walls, openings and access in checks. For unchanged content use rooms=[], walls=[], openings=[], outline=null, confidence=null and scale_note=null. Omit unchanged objects except when returning a complete opening list for an affected wall.

- Propose changes only with clear image evidence. For each room or wall action, preserve its ID for update, use an unused ID for add and set value=null for delete. Cite the visual basis in evidence. Put unresolved questions in warnings.
- For each changed wall_id, return all its openings in values, including unchanged ones. Use values=[] only to remove all openings intentionally. Explicitly handle the openings of any deleted wall. The app validates all edits together. Never delete real structure merely to pass checks.
- Require offset+width within wall length and bottom+height within wall height. Avoid zero-length walls and zero-area polygons.
- For each balcony verify balcony_type (open/enclosed/unknown), boundary_type (wall/parapet/glass_railing/glazing), h including any base and sill_height for the solid base. Preserve transparency. Check for full solid walls in place of open guards or broad glazing, and ordinary openings on glass guards. Correct only the affected segments with evidence.
- Retain actual or explicitly estimated low guard heights. Preserve solid sides, load-bearing walls and indoor dividers. Never lower all walls touching a balcony. Flag uncertainty, estimates and heights to verify in warnings. Make no claims of safety compliance.
- Inspect L/T junctions, both sides of doorways, duplicate parallel walls, disconnected ends, false partitions blocking corridors and inaccessible balconies or bedrooms. Distinguish floor edges from shared wall centerlines. Recheck entrances, balcony access and open living/dining transitions.
- Check scale against furniture symbols and bed sizes. Verify usable floors exclude wall thickness and floor_finish preserves wood and tile zones. Keep the original topology, entry, headboard orientation and balcony shape.
