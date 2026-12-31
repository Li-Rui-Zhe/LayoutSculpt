import numpy as np
import pytest

pytest.importorskip("cv2")
pytest.importorskip("pycolmap")
pytest.importorskip("scipy")
from backend.app.gaussian_reconstruction import check_capture_order


def check_yaw(yaw, *, missing=(), pitch=0, camera_angles=None):
    names = [f"{i:03}.png" for i in range(len(yaw))]
    kept = [i for i in range(len(yaw)) if i not in missing]
    headings = np.deg2rad(yaw)[kept]
    tilt = np.deg2rad(pitch)
    forward = np.column_stack(
        (
            np.sin(headings) * np.cos(tilt),
            np.full(len(kept), -np.sin(tilt)),
            np.cos(headings) * np.cos(tilt),
        )
    )
    positions = np.deg2rad(yaw if camera_angles is None else camera_angles)[kept]
    check_capture_order(names, [names[i] for i in kept], forward, positions)


@pytest.mark.parametrize("turns", [0, 2])
def test_rejects_repeated_headings_with_apparent_full_position_coverage(turns):
    positions = np.arange(24) * 15
    with pytest.raises(ValueError, match="Repeated camera headings"):
        check_yaw(turns * positions, camera_angles=positions)


def test_uses_original_slots_for_odd_frame_count_with_missing_views():
    angles = np.arange(25) * 360 / 25
    with pytest.raises(ValueError, match="Repeated camera headings"):
        check_yaw(2 * angles, missing=(3, 10, 16))
    check_yaw(angles, missing=(3, 10, 16))


@pytest.mark.parametrize("direction", [-1, 1])
def test_uneven_single_turn_in_either_direction_is_accepted(direction):
    # Most half-sequence pairs point almost the same way during a long pause.
    angles = np.r_[np.arange(19), 75, 135, 195, 255, 315]
    check_yaw(direction * angles)


def test_steep_capture_can_keep_a_fixed_heading_and_still_circle_the_object():
    check_yaw(np.zeros(24), pitch=89, camera_angles=np.arange(24) * 15)
