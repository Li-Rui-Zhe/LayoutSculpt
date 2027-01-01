import { api } from "./api.js";
import { operationKey, finishOperation } from "./hooks/operationKeys.js";
import type {
  CancelApiJobsJobIdCancelPostData as Cancel,
  RetryApiJobsJobIdRetryPostData as Retry,
  ContinueGenerationApiJobsJobIdContinuePostData as Continue,
  RebuildApiJobsJobIdRebuildPostData as Rebuild,
  JobResponse,
  ConfirmStructureApiJobsJobIdConfirmStructurePostData as Confirm,
  ConfirmStructureApiJobsJobIdConfirmStructurePostResponses as ConfirmResult,
  EditApiJobsJobIdEditPostData as Edit,
  EditApiJobsJobIdEditPostResponses as EditResult,
} from "./generated/types.gen";

function postJob(
  id: string,
  route: Confirm["url"] | Edit["url"],
  body: string,
  key?: string,
) {
  return api(
    route.slice("/api".length).replace("{job_id}", encodeURIComponent(id)),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      body,
    },
  );
}

export function confirmStructure(
  id: Confirm["path"]["job_id"],
  document: Confirm["body"],
): Promise<ConfirmResult[200]> {
  return postJob(
    id,
    "/api/jobs/{job_id}/confirm-structure",
    JSON.stringify(document),
  );
}

export async function saveEdit(
  id: Edit["path"]["job_id"],
  document: Edit["body"],
): Promise<EditResult[201]> {
  const operation = "edit:" + id;
  const body = JSON.stringify(document);
  const item = await postJob(
    id,
    "/api/jobs/{job_id}/edit",
    body,
    operationKey(operation, body),
  );
  finishOperation(operation);
  return item;
}

type JobAction<Route extends string> =
  Route extends `/api/jobs/{job_id}/${infer Verb}` ? Verb : never;
type RebuildFlag = keyof NonNullable<Rebuild["query"]>;
type RebuildVerb = JobAction<Rebuild["url"]>;

export async function runJobAction(
  id: JobResponse["id"],
  ...args:
    | [JobAction<Cancel["url"]>]
    | [JobAction<Continue["url"]>, Continue["body"]]
    | [JobAction<Retry["url"]>, Retry["body"]?]
    | [RebuildVerb | `${RebuildVerb}?${RebuildFlag}=true`]
): Promise<JobResponse> {
  const [verb, changes] = args;
  const operation = `${id}:${verb}`;
  const body = changes ? JSON.stringify(changes) : undefined;
  const item = await api(`/jobs/${encodeURIComponent(id)}/${verb}`, {
    method: "POST",
    headers: {
      "Idempotency-Key": operationKey(operation, body ?? "{}"),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body,
  });
  finishOperation(operation);
  return item;
}
