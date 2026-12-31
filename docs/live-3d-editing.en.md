[LayoutSculpt](../README.md) / [Documentation](README.en.md) · [简体中文](live-3d-editing.md)

# Live 3D editing

Open a completed project to edit it. The early preview shown during generation is read-only. The plan and 3D views share one draft. Switching views keeps completed changes and the selected object, and cancels unfinished gestures or placements.

## Select and adjust objects

Click an object to locate it in the list and open its properties. Click again at the same position to cycle through overlapping objects. Click empty space or press Escape to clear the selection. Drawing, placing and choosing a host wall take precedence over selection.

Select an object before dragging it. Dragging an unselected or locked object moves the camera in 3D or pans the plan. Use the view controls to orbit without moving objects. Focus mode hides the side panels while keeping the model loaded.

| Object | On the canvas | In properties |
| --- | --- | --- |
| Built-in, imported or DIY furniture | Move, raise, rotate horizontally or resize along local axes | Name, type, dimensions and room |
| Walls | Move, rotate or change length, thickness and height | Endpoints, finishes, sides and local wall regions |
| Floors and rooms | Move, rotate or scale the boundary | Corners, material and name |
| Doors, windows and passages | Slide along the wall, resize or adjust window sill height | Host wall, opening type and door leaf |
| Lighting | Move or change height | Fixture type, switch, lumens and color temperature |

Wall edits carry nearby connected endpoints, floor corners and attached openings. Changing a room boundary leaves furniture at its existing position. Doors and passages stay at floor level. Dragging a window in overhead view moves it along its wall. Sills and openings must fit the wall height.

Numeric fields apply after a 450 ms pause, on Enter or when focus leaves the field. Invalid values remain in the input with an explanation. Escape cancels pending input. Use undo for applied changes. During a drag, Escape restores the starting state and releasing the pointer commits one undo step. Invalid geometry returns to the last valid design.

## Place and rotate furniture

Choose a piece in the editor, GLB library or DIY studio. Move over the plan or 3D view to inspect its footprint. Green indicates a valid placement and red marks a conflict. Click to place or let the editor find a free spot, then confirm. Press **R** for a quarter turn or Escape to cancel. In 3D, use the middle button to orbit, right button to pan and wheel to zoom while placing.

The preview stays outside draft history until confirmation. The editor checks the latest boundaries, walls, door clearance, overlapping heights and shower entrances. Rugs can sit under furniture. Wall-mounted TVs snap to a usable solid wall within 0.75 m. Automatic placement favors the selected room. Finish or cancel placement before generating a version.

Select a piece and open its rotation controls. Turn left or right by 45° or 90°, drag the angle slider or enter an exact angle in properties. Locked furniture stays fixed. The whole drag creates one undo step.

## Save and preview

The draft syncs to the current project. Choose **Generate updated 3D model** to create a separate deliverable. With no changes, **View 3D model** opens the saved result. For a room tour, use **Save and return to tour**.

The editor maps GLB meshes to stable object IDs. When the bindings are complete, it updates furniture positions, door swings, light positions and lighting settings in the loaded scene. Draw requests are combined per frame. Releasing the pointer runs a full validation.

Additions, removals, structural edits, changes to dimensions, styles or materials, and some light height changes require local rebuilding. Older models with incomplete bindings use the same fallback. The editor coalesces preview requests to `POST /api/jobs/{id}/preview`. It discards stale responses, preserves the camera and keeps the previous model available if rebuilding fails. This preview runs locally without a new AI request.

[Design workflows](design-workflows.en.md) · [Room tours](room-tour.en.md) · [Generation pipeline](ai-pipeline-design.en.md)
