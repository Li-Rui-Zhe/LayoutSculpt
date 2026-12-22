"""Legacy command and imports for the pinned offline LayoutLens worker."""

import sys
from pathlib import Path

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from backend.vendor.layoutlens.inference import (
    CLASSES,
    CPU,
    PALETTE,
    REFERENCE_OUTPUT,
    checked_logits,
    classify_points,
    classify_span,
    confirmed_doors,
    cpu_session,
    image_tensor,
    main,
    opening_components,
    opening_key,
    predict,
    read_image,
    recover_windows,
    refine_opening_interiors,
    refined_mask,
    segmentation_mask,
    supported_fragment,
    unmatched_openings,
    valid_refinement,
)

__all__ = [
    "CLASSES",
    "CPU",
    "PALETTE",
    "REFERENCE_OUTPUT",
    "checked_logits",
    "classify_points",
    "classify_span",
    "confirmed_doors",
    "cpu_session",
    "image_tensor",
    "main",
    "opening_components",
    "opening_key",
    "predict",
    "read_image",
    "recover_windows",
    "refine_opening_interiors",
    "refined_mask",
    "segmentation_mask",
    "supported_fragment",
    "unmatched_openings",
    "valid_refinement",
]

if __name__ == "__main__":
    main()
