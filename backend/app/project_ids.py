"""Keep project identifiers and references consistent across input boundaries."""

from __future__ import annotations

import re
from itertools import chain
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .schemas import Furnishing, Layout

PROJECT_ID_PATTERN = r"^[a-zA-Z0-9_.:-]+$"


def require_stable_ids(layout: Layout, furniture: Furnishing | None = None):
    """Existing project IDs must remain stable across edits, imports and retries."""
    groups = (
        layout.rooms, layout.walls, layout.openings, layout.lights,
        layout.presentation_layers,
        layout.dimension_basis.anchors if layout.dimension_basis else (),
        furniture.items if furniture else (),
    )
    for obj in chain.from_iterable(groups):
        for field, value in obj:
            if value is None or not (field == "id" or field.endswith("_id")):
                continue
            if not re.fullmatch(PROJECT_ID_PATTERN, value):
                raise ValueError("Invalid project identifier")


def normalize_ids(objects, prefix, *, field="id", original=(), references=()):
    """Allocate collision-free IDs without masking duplicate or dangling references."""
    reserved = set(original).union(references, (getattr(obj, field) for obj in objects))
    renamed = {}
    number = 1
    for obj in objects:
        value = getattr(obj, field)
        if not value or value in original or re.fullmatch(PROJECT_ID_PATTERN, value):
            continue
        if value not in renamed:
            while f"{prefix}_{number}" in reserved:
                number += 1
            renamed[value] = f"{prefix}_{number}"
            number += 1
        setattr(obj, field, renamed[value])
    return renamed


def normalize_generated_ids(layout, previous: Layout | None = None):
    """Preserve objects from the previous revision and update structural references."""
    from .schemas import Layout

    def existing(key):
        return {obj.id for obj in getattr(previous, key)} if previous else set()

    rooms = normalize_ids(layout.rooms, "room", original=existing("rooms"))
    normalize_ids(getattr(layout, "lights", ()), "light", original=existing("lights"))
    references = list(layout.openings)
    if isinstance(layout, Layout):
        if layout.dimension_basis:
            references.extend(layout.dimension_basis.anchors)
        layout.room_uses = {rooms.get(key, key): use for key, use in layout.room_uses.items()}
    walls = normalize_ids(
        layout.walls, "wall", original=existing("walls"),
        references=(ref.wall_id for ref in references),
    )
    for ref in references:
        ref.wall_id = walls.get(ref.wall_id, ref.wall_id)
    if isinstance(layout, Layout):
        # A deleted measurement wall must stay unlinked until recalibration.
        if layout.dimension_basis:
            normalize_ids(
                layout.dimension_basis.anchors, "missing_wall", field="wall_id",
                original={wall.id for wall in layout.walls},
            )
        for layer in layout.presentation_layers:
            layer.parent_wall_id = walls.get(layer.parent_wall_id, layer.parent_wall_id)


def normalize_review_ids(patch, layout):
    """Update a validated patch and all its references together before caching."""
    for section in ("rooms", "walls"):
        additions = [change for change in getattr(patch, section) if change.action == "add"]
        existing = {item["id"] for item in layout[section]}
        renamed = normalize_ids(additions, section[:-1], original=existing)
        for change in additions:
            change.value.id = change.id
        if section == "walls":
            for change in patch.openings:
                change.wall_id = renamed.get(change.wall_id, change.wall_id)
                for opening in change.values:
                    opening.wall_id = change.wall_id
