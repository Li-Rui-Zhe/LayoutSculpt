"""Standalone LayoutLens worker for the isolated inference environment."""

import sys
from pathlib import Path

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from backend.vendor.layoutlens.inference import (
    CLASSES,
    classify_points,
    classify_span,
    main,
    opening_components,
)

__all__ = ["CLASSES", "classify_points", "classify_span", "main", "opening_components"]

if __name__ == "__main__":
    main()
