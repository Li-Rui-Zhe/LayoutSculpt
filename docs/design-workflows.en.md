[LayoutSculpt](../README.md) / [Documentation](README.en.md) · [简体中文](design-workflows.md)

# Design workflows

## Start from a floor plan

Choose **New project** and upload a complete plan with legible walls. Pick **Room tour** to check a white model and generate panoramas, or **Editable 3D model** to work with individual assets and export a GLB. Add a style and design requirements if needed. Reasoning effort defaults to **Medium** when supported, otherwise the model or service default applies.

The workspace checks the source, reviews uncertain walls and openings, and validates the geometry. **Automatic** continues directly to 3D. Select **Review plan first** for one opportunity to compare the overlay and adjust walls, rooms or openings before building. An early structural preview lets you orbit, zoom and compare the plan while furniture is being arranged.

A readable sketch or a plan without dimensions can proceed with estimates. If key walls are cropped, severely blurred or missing, replace the image to carry over the settings. A failed job can reuse completed stages with its original settings. Changing models creates a separate version. [AI settings](ai-connections.en.md)

## Room tours

1. Check the overhead view against the uploaded plan, then enter a room. The white model shows furniture categories, positions and dimensions. Its surfaces provide a base for rendering.
2. Choose a whole-home style and generate one room or the whole home. Image generation uses the white model and a furniture map captured from the same viewpoint. Where rooms share visible furniture, the next view can reuse details from a previous panorama. Rendering requires an available image generation service.
3. Compare the panorama with the white model. After a layout change, save and return to the tour. The app checks old viewpoints and reuses matching panoramas. Update only the affected rooms.

A room timeout or invalid image ratio can skip that room. Account, quota or service problems, or two consecutive failures, pause the queue. Resolve the problem and resume to continue in order, including after a restart. Stop the queue to cancel waiting work for this project.

[White model walkthrough](../README.md#white-model) · [Room tour controls](room-tour.en.md)

## Edit and save

Plan and 3D views share a draft. Select an object to inspect it. Click again to cycle through overlapping objects. Drag a selected object to move it or use the controls to rotate and resize. Press Escape to cancel a gesture. A completed drag creates one undo step.

| Object | Editing behavior |
| --- | --- |
| Furniture | Move across the floor, adjust elevation, rotate or change dimensions and style. |
| Walls and floors | Wall edits carry connected endpoints and attached openings. Floor edits change the room boundary. |
| Doors, windows and passages | Move along the host wall, adjust dimensions and set sill height for windows. |
| Lights | Place a fixture, then adjust elevation, brightness, color temperature and power. |

The viewer can apply supported furniture moves, door swings and lighting changes directly. Structural changes, some size or material edits and older models with incomplete metadata can require a local preview rebuild. Save a new version to update the delivered GLB. Open that version to inspect or download individual files. The export action in **Deliverables** builds and downloads an updated package.

In new copies of the sample home, linked decorations move with their furniture or wall. For example, the cushions and throw move with the sofa. Unlink them in the properties panel to place them independently. Older copies keep their saved links.

[Live editing details](live-3d-editing.en.md) · [Sample home](../README.md#preview)

## Assets and DIY

- **Library** lets you preview furniture, finishes, building components and lights. Choose a target project, preview the position, then click to place. Escape cancels. Check table lamp height against the supporting surface.
- **Furniture DIY** builds editable parts from a description or reference image. Adjust shapes, sizes, positions and finishes, then save to the local library. Editing an existing placement preserves its overall size by default.
- **Gaussian splatting** accepts a single furniture photo after [local model setup](../README.md#gaussian), an orbit video or 8–48 photos ordered by filename. History is local to the browser and site address. Save to the furniture library to make a placeable GLB. Check the default height of 80 cm before placement.

[Getting started](getting-started.en.md) · [Furniture](../README.md#furniture) · [Finishes](../README.md#materials)
