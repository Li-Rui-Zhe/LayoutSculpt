import { displayApiError, localError } from "../apiErrors.js";
import { i18n } from "../i18n/index.js";
// Each loaded draft owns its revision and pending writes, including after navigation.
import { mergeDraft } from "./mergeDraft.js";
export function createDraftSession(
  key,
  revision,
  write,
  report,
  delay = 650,
  options = {},
) {
  let pending = null,
    saved = options.baseDocument ? JSON.stringify(options.baseDocument) : null,
    timer,
    blocked = false,
    running = null,
    failures = 0,
    closed = false;
  const flush = () => {
    clearTimeout(timer);
    if (running) return running;
    running = Promise.resolve()
      .then(async () => {
        let mergeAttempts = 0;
        while (pending && !blocked) {
          const encoded = pending;
          pending = null;
          if (encoded === saved) {
            report({
              phase: "saved",
              get message() {
                return i18n.t("draft.draftSavedLocally");
              },
              error: "",
            });
            continue;
          }
          try {
            const result = await write(key, {
              revision,
              document: JSON.parse(encoded),
            });
            revision = result.revision;
            saved = encoded;
            failures = 0;
            report({
              phase: "saved",
              get message() {
                return i18n.t("draft.syncedLocally", {
                  time: new Date(result.updated_at).toLocaleTimeString(
                    i18n.language,
                  ),
                });
              },
              error: "",
              syncedDocument: JSON.parse(encoded),
              syncedRevision: revision,
            });
          } catch (error) {
            if (
              error.status === 409 &&
              saved &&
              options.read &&
              mergeAttempts++ < 2
            ) {
              try {
                const remote = await options.read(key);
                if (remote.document) {
                  const merged = mergeDraft(
                    JSON.parse(saved),
                    JSON.parse(pending || encoded),
                    remote.document,
                  );
                  if (!merged.conflicts.length) {
                    revision = remote.revision;
                    saved = JSON.stringify(remote.document);
                    pending = JSON.stringify(merged.document);
                    report({
                      phase: "saving",
                      get message() {
                        return i18n.t(
                          "draft.mergedIndependentEditsFromOtherTabs",
                        );
                      },
                      error: "",
                      document: merged.document,
                    });
                    continue;
                  }
                  error = Object.assign(
                    localError("draft.conflictsCurrentDraftKeptBackUp", () => ({
                      total: merged.conflicts.length,
                      fields: merged.conflicts.slice(0, 3).join(i18n.language === "zh" ? "、" : ", "),
                    })),
                    { status: 409 },
                  );
                }
              } catch (mergeError) {
                error = mergeError;
              }
            }
            const retryable =
              !error.status || error.status >= 500 || error.status === 429;
            pending ||= encoded;
            blocked = !retryable;
            report({
              phase: retryable ? "offline" : "conflict",
              get message() {
                return retryable
                  ? i18n.t("draft.syncResumesWhenConnected")
                  : i18n.t("draft.pendingServerSync");
              },
              get error() {
                return displayApiError(error, i18n.t);
              },
            });
            if (retryable && !closed) {
              timer = setTimeout(
                flush,
                Math.min(30000, 1000 * 2 ** Math.min(failures++, 5)),
              );
              timer.unref?.();
            }
            break;
          }
        }
      })
      .finally(() => {
        running = null;
      });
    return running;
  };
  return {
    flush,
    close() {
      closed = true;
      clearTimeout(timer);
      return flush();
    },
    schedule(document) {
      const encoded = JSON.stringify(document);
      if (blocked || encoded === pending) return;
      if (encoded === saved && !running) {
        clearTimeout(timer);
        pending = null;
        report({
          phase: "saved",
          get message() {
            return i18n.t("draft.draftSavedLocally");
          },
          error: "",
        });
        return;
      }
      pending = encoded;
      report({
        phase: "saving",
        get message() {
          return i18n.t("draft.savingDraft");
        },
        error: "",
      });
      clearTimeout(timer);
      timer = setTimeout(flush, delay);
    },
  };
}
