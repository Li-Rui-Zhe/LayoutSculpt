import numpy as np
import pytest

pytest.importorskip("cv2")
pytest.importorskip("onnxruntime")
pytest.importorskip("scipy")
pytest.importorskip("skimage")
from backend.app.gaussian_single import restore_photo_detail


def test_detail_only_reaches_visible_matching_surfaces():
    mask = np.zeros((128, 128), np.uint8)
    mask[8:120, 8:120] = 1
    photo = np.full((128, 128, 3), 128, np.uint8)
    photo[mask > 0] = [120, 110, 90]
    points = np.array(
        [
            [-0.5, -0.5, 0],  # Silhouette edges
            [0.5, 0.5, 0],
            [0, 0, 0],  # Visible
            [0, 0, -0.3],  # Behind the visible vertex
            [0.2, 0, 0],  # Back-facing
            [-0.2, 0, 0],  # Unrelated colour
        ],
        np.float32,
    )
    normals = np.zeros_like(points)
    normals[:, 2] = 1
    normals[4, 2] = -1
    colors = np.full(points.shape, 100, np.uint8)
    colors[5] = [0, 0, 255]
    result = restore_photo_detail(points, normals, colors, photo, mask, 0.007)
    assert 100 < result[2, 0] <= 120
    assert 90 <= result[2, 2] < 100
    protected = [0, 1, 3, 4, 5]
    np.testing.assert_array_equal(result[protected], colors[protected])

    # A stretched or badly misaligned silhouette must keep the model colours.
    mask[:70] = 0
    result = restore_photo_detail(points, normals, colors, photo, mask, 0.007)
    np.testing.assert_array_equal(result, colors)
