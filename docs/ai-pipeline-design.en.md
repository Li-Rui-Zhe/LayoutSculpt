[LayoutSculpt](../README.md) / [Documentation](README.en.md) · [简体中文](ai-pipeline-design.md)

# How a floor plan becomes a 3D model

AI reads the drawing and proposes furniture. LayoutSculpt validates the structure, builds the mesh locally and checks the exported GLB. By default it continues automatically. Choosing **Review plan first** adds a single confirmation before modeling.

## Workflow and code

```mermaid
flowchart TD
  A[recognize] --> B[review]
  A --> C[automatic_review]
  B --> C
  A --> D[prepare_review]
  B --> D
  C --> D
  D -->|Automatic| E[preview]
  D -->|After user confirmation| F[furnish]
  G[Replan furniture] --> F
  E --> H[build]
  F --> H
  I[Save manual edits] --> H
```

The node names match the LangGraph checkpoints. SQLite holds job data and progress. The automatic preview node runs the early model and furniture planning concurrently. [Workflow implementation](../backend/app/workflows/) · [Runtime and models](../backend/app/api/runtime.py) · [Application startup](../backend/app/main.py)

Furniture DIY, materials, single-item suggestions and local structural review run as asynchronous Python tasks. Floor plans, DIY and materials have separate concurrency limits and share registration, deduplication, cancellation and shutdown behavior. After a restart, floor plans can resume from checkpoints. DIY and materials restart queued work. Request-scoped suggestions are cancelled on disconnect and enter the draft only after acceptance.

Structured design requests share `generate_structured`. Pydantic checks a complete JSON object before domain validation. A correctable stage can request one correction. Parse feedback identifies the field and error type. LangGraph brings in `langchain-core` indirectly.

The browser sends the selected language in `Accept-Language`. New jobs and replans store `output_language` with the job options. The English Skill instructions specify this output language and preserve the original request, drawing labels and custom names. Resuming a job keeps the language it started with. Switching the UI updates automatic furniture labels, stages and coded messages. Generated free text keeps its original wording.

## Recognition and review

The detailed path first locates source evidence, then runs the detailed pixel read and an independent image review in parallel when review is enabled. Both use coordinates from the full image. The program converts measured spans to meters, compares the two reads and sends significant disagreements for resolution against the source. The independent read receives the drawing and crop positions without the first result. A successful read can be reused on resume after checking the source digest. See [Recognition and overlays](source-evidence-recognition.en.md).

The fast path can use an incremental review. The reviewer proposes additions, removals and corrections tied to an original version and object IDs. The app applies the patch to a copy and validates it as a whole. Invalid IDs, versions or results prevent partial changes. On timeout or a failed optional correction, a valid candidate can continue with the review marked incomplete.

Compact coordinates such as `[x,y]` expand to the standard layout. The workflow preserves geometry, wall thickness, opening spans, door swings, room finishes and observed lights. Invalid polygons, out-of-range openings and stale references require correction. Heuristics such as possible duplicate walls create review notes. Missing scale information is recorded as an estimate.

When a failed read produces a candidate for inspection, `recognition-candidate.json` stores the source digest, proposed structure and attempt history. Recovery verifies the source digest and validates the candidate. Logs are for diagnostics only.

## Confirmation and preview

`prepare_review` checks the source and geometry. The default `preview` mode can show a read-only draft during review or furniture planning. The `manual` mode pauses until the user confirms. Only explicit confirmation stores the source and structure digests, timestamp and `method=user_review`. An automatic result can have `source_reviewed=false`. Furniture planning keeps walls, rooms, openings and the outline fixed.

Structure hashes treat numerically equivalent representations such as 90 and 90.0 alike while preserving coordinate precision. Reusing a confirmation requires matching source and structure digests. The exported GLB is read back to check closure, wall volumes, sections at opening heights, floors and the base.

An initial model still under review carries `under_review=true`. A matching structure digest lets the workflow reuse it. A changed structure requires a new model. Superseded preview revisions return HTTP 409. The builder publishes from `initial-pending/` to `initial/` after checking the source. When furniture finishes first, the workflow proceeds to the final model. Editing opens after delivery.

## Furniture and delivery

Room tours use [white model templates](../assets/white-model/furniture.json). In library mode, the 3D planner receives the original request and all eligible designs in a single call. Chinese and English requests share the same catalog, so the planner can choose a model from any room category. Resume preserves the saved mode. The preview, tour and export share [geometry](../shared/white-model/geometry.js) and [template mappings](../shared/white-model/templates.js). Python deduplicates dimensions and a Node.js batch builds meshes. Check `furniture-report.json` for shapes that fell back to simpler geometry.

Furniture `kind` identifies the type, `white_template` identifies the shape and `use_id` distinguishes uses that share a shape. For example, `bedSingle` with `bed_kids` represents a child’s bed. Library mode derives the use from the selected asset. Renaming a piece preserves its style selection, size checks and tour guidance. Register a specific use under the template’s `uses` with its catalog ID and label. Set `room_defaults` for room-specific choices.

When users enter notes or a custom style, the planner returns furniture and `design_intent` in one response. Each affected `room_id` records the requested use (`intended_use`) and explicitly excluded furniture types (`excluded_furniture`). For example, “Use the primary bedroom as a study” changes desk, seating and lighting checks for that room. The second bedroom still needs a bed. The confirmed rooms and walls retain their original data. “Keep the bed away from the door” limits placement and still calls for a bed.

In `layout.json`, `room_uses` maps room IDs to their intended uses. GLB room nodes carry both `room_type` and `intended_use`. Tour recommendations and furniture previews prioritize the intended use. A separate shower room (`shower_room`) or sauna (`sauna`) can have its own layout without a full set of bathroom fixtures.

Targeted completion, delivery checks and resumed furnishing share the intent saved in the quality report. The workflow recalculates missing items from the current layout and structured intent. Each gap carries a `room_id` and a `need_code`. Room names are for display. A full replan interprets the original input again.

The editor and backend share [spatial rules](../shared/space-rules.json) in meters and square meters. Chairs can tuck partway under tables or desks. Devices need a supporting surface clear of sinks, cooktops, the corners outside a round tabletop and the cutout of a corner desk.

Automatic placement checks room membership, walls, footprints, overlaps, doors, access and circulation. With default settings or style-only requests, local checks can try a missing bed or sink along a wall and match seats to a desk or table. The planner can receive a targeted request for remaining needs. Manual designs receive checks without automatic rearrangement.

The client and server share [job statuses](../shared/job-statuses.json) and [stage codes](../shared/job-stages.json). Job responses and progress events include `status` and `stage_code`. The UI localizes each stage. On failure, `result.failure.code` identifies the cause and `retryable` indicates whether an automatic retry is appropriate. The first two rows describe `delivery_status` and the last two describe `status`.

| State | Result |
| --- | --- |
| `ready` | Furnishing completed and the model passed delivery checks. See the report for local adjustments. |
| `structure_ready` | Structure delivered. Furniture planning can continue in a separate version. |
| `awaiting_review` | Waiting for explicit confirmation. |
| `failed` | Delivery stopped. The source and valid intermediate work remain available. |

Furniture timeouts or unusable responses may still allow a structure-only delivery. A damaged structure, changed source, confirmation mismatch or inconsistent GLB blocks delivery. Save manual changes as a version before using them as a new planning baseline.

## Time limits and recovery

The default AI stage budget is 1,800 seconds, including startup, queuing, one correction and the response. Optional review has a 300-second limit capped by the stage budget. A stage budget of zero removes its limit. A transient connection failure allows one reconnect with the same model. File processing and cleanup may add time.

Restarts requeue active and queued jobs after verifying the job ID, source, parameters and confirmations. A job waiting for confirmation stays paused. The checkpoint retains generation parameters even if someone later changes the list category. Without a checkpoint, the job can start from the original input and reuse verified cache entries.

| Request | Purpose |
| --- | --- |
| `POST /api/jobs` | Create a job with `review_mode` set to `preview` or `manual`. |
| `POST /api/jobs/{id}/continue` | Resume a failed or cancelled job with the original settings. Send its `updated_at` as JSON field `revision`. |
| `POST /api/jobs/{id}/retry` | Create a separate version with selected settings. |
| `GET /api/jobs/{id}/timeline?recent=true` | Read the latest 100 events in chronological order. |
| `GET /api/jobs/{id}/events?compact=true&after=…` | Stream batches, using `Last-Event-ID` on reconnect. |
| `GET /api/jobs/{id}/preview/model.glb` | Fetch the read-only generation draft. |
| `POST /api/jobs/{id}/preview` | Request a local editor preview from a draft. |

A revision check in SQLite prevents duplicate resumes. The client subscribes to fresh progress after the previous worker exits. [Activity subscription](../frontend/src/hooks/useJobActivity.js)

## Cache and measurements

The cache key includes the source digest, stage inputs, instructions, schema, workflow version, model, effort and runtime identity. The instructions include `output_language` so each language has its own cache entries. Cache reads verify the digest and rerun current validation. Explicit review or replanning bypasses the applicable cache. Cached results cannot confer manual confirmation.

`pipeline-metrics.json` records stages, models, effort, attempts, reconnects, cache hits, character counts and durations. Measure success separately by source drawing, strategy and delivery type. A replay checks deterministic construction. New-image recognition requires fresh inputs. [Testing guide in Chinese](testing.md)
