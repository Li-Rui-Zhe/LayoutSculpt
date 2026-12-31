[LayoutSculpt](../README.md) / [Documentation](README.en.md) · [简体中文](room-tour.md)

# Room tours and walking through a 3D model

## From a plan to a panorama

1. In **New project**, choose **Room tour**, upload the floor plan and build a white model. Select **Review plan first** if you want one confirmation before building.
2. Open **Overview** and compare the model with the original drawing. The two views appear side by side on wide screens and stack on narrow screens. Enter a room to look around at eye level.
3. Choose a **Home style** preset or write a custom description. Select **Generate this room** or **Generate all panoramas**. The white model is available before rendering. Photorealistic images require access to image generation.
4. Use **Compare** to turn the original white view and rendered panorama together. Previous styles remain available in the tour history.

Preset descriptions follow the interface language. Each preset uses the same English brief for rendering in both languages. Editing the description makes it a custom brief. Your wording survives language changes and trips through the layout editor.

The workspace captures a white view and a furniture map from the same camera. The map identifies sofas, beds, doors, windows and other objects. Both images accompany the whole-home brief. In connected spaces, the next room can reuse furniture crops from a finished panorama with matching project, style and window view. When identifiable, dining chair counts and positions carry over as well.

### Pause, resume or stop

A timeout or incorrect aspect ratio can skip a room while the queue moves on. A sign-in, quota or service problem, or failures in two consecutive rooms, pauses the queue. The local workspace retains the views, brief and completed panoramas. Fix the reported problem and choose **Resume queued panoramas** to continue in order, even after restarting the service. **Stop queue** cancels waiting work for this project. Use **Stop generation** for active generation when available.

### What the white model represents

Open **Library → 3D models → White model templates**. The default selection shows 30 common pieces. Expand the list or search across all 76 templates. Rotate a piece to inspect its shape.

![White model examples for living rooms, kitchens, bathrooms and dining rooms](../assets/white-model/preview.jpg)

The [template catalog](../assets/white-model/furniture.json) covers 29 functional categories and maps all 115 built-in variants. A sectional keeps its chaise side, a corner desk keeps its cutout and a sink or hob sits in the counter. Open showers retain their entrance. Wall-mounted items keep their installation heights.

The overview, room preview and rendering reference use the same dimensions, position and orientation. Imported GLBs, DIY assets, pieces with verified measurements and items without a reliable catalog match retain their original shape with a white finish.

### Edit and reuse existing panoramas

Choose **Edit layout** below the white model or panorama. In the editor, templates can preview matching catalog styles. Select a replacement and save the design to write that style into a new GLB. Use **Save and return to tour** to reopen the same room or overview. If the room was removed, the viewer selects another room that can be captured.

After moving or rotating furniture, the updated white model can appear while the full export finishes. The workspace compares each original viewpoint and available furniture maps. Matching panoramas are reused. **Update affected panoramas** regenerates existing views that need an update. The full-home action skips rooms already finished, queued or running under the same settings.

Reusing a panorama from an earlier design requires a matching room ID and intended use, a saved camera rotation, and matching white model and furniture images at that angle. Views missing any of this information remain available in the original history. Renaming a room keeps its ID.

## Walk through an editable model

Choose **Walk indoors** in the design preview. The viewer tries the selected room, the living room or another room with a usable starting point. Suggested views prioritize living rooms, dining rooms, bedrooms and studies. Both the tour and the image request use the intended room type, even if the display name still reflects its original use. The map lists all available rooms.

| Control | Action |
| --- | --- |
| Drag or arrow keys | Look around. Dragging stops click-to-walk movement. |
| Mouse wheel | Adjust the field of view. |
| W / S, A / D | Move forward or backward and strafe relative to the camera. Hold Shift for faster movement. |
| On-screen arrows | Hold to move continuously or tap to take a small step. |
| Click the floor | Walk to a reachable point, following a route around structural obstacles. |
| Doorway shortcut or room map | Switch rooms directly. The map can also jump between rooms without a direct doorway. |
| **Aerial view** or Escape | Restore the camera, wall display and previous panel state. |

Walking stops on release, focus loss, page hiding or a room change. Open passages and confirmed doorways connect floors. Nearby furniture fades and can be passed through. Walls, glass and architectural components block movement. An unreachable destination leaves the camera in place with an explanation. The help button expands the controls.

### How walking works

Walking uses the loaded GLB and its room metadata. The viewer checks floor boundaries and openings, projects structural obstacles at body height and checks the entire movement segment. Click-to-walk tries a straight path first, then a bounded A* search. For complex spaces, try a nearer point. Temporary ceilings follow indoor floor outlines and holes. Furniture fading uses temporary materials that are released on exit.

Generic imported models without room boundaries support an aerial view. Older models with uncertain door connections can still offer a room map where valid starting points exist. Navigation is single-level and approximate. It cannot establish real-world accessibility or construction clearances.

[Design workflows](design-workflows.en.md) · [Live 3D editing](live-3d-editing.en.md) · [Demonstration](../README.md#white-model)
