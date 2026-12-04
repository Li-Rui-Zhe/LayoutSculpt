import numpy as np
import pytest

pytest.importorskip("cv2")
pytest.importorskip("pycolmap")
pytest.importorskip("scipy")
from backend.app.gaussian_reconstruction import select_foreground, touches_border


def _box(shape, rect):
    mask = np.zeros(shape, np.uint8)
    top, bottom, left, right = rect
    mask[top:bottom, left:right] = 1
    return mask


def test_model_mask_keeps_a_subject_when_background_color_reaches_the_edge():
    color = _box((80, 80), (20, 60, 15, 80))
    model = _box((80, 80), (22, 58, 24, 62))
    chosen = select_foreground(color, model)
    assert not touches_border(chosen)
    assert np.array_equal(chosen, model)


def test_border_touching_model_does_not_replace_a_clean_color_mask():
    color = _box((80, 80), (20, 60, 20, 60))
    model = _box((80, 80), (20, 60, 20, 80))
    chosen = select_foreground(color, model)
    assert np.array_equal(chosen, color)


def test_clean_color_mask_is_kept_when_both_masks_leave_a_margin():
    color = _box((80, 80), (18, 62, 18, 70))
    model = _box((80, 80), (24, 56, 24, 58))
    chosen = select_foreground(color, model)
    assert np.array_equal(chosen, color)
