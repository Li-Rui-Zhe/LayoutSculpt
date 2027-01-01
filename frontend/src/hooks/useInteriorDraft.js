import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import { readInteriorDraft, writeInteriorDraft } from "./interiorDraft.js";

const empty = {
  reference: null,
  prompt: "",
  exterior: "auto",
  exteriorDescription: "",
  submissionId: null,
};
export default function useInteriorDraft() {
  const { t } = useTranslation();
  const [value, setValue] = useState(empty);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState("");
  const touched = useRef(false);
  const sequence = useRef(0);
  useEffect(() => {
    let alive = true;
    readInteriorDraft()
      .then((saved) => {
        if (alive && !touched.current && saved) {
          setValue(saved);
          setStatus("draft.lastViewAndDescriptionRestored");
        }
      })
      .catch(() => {
        if (alive) setStatus("draft.cannotReadDraftKeepThisPage");
      })
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!loaded || !touched.current) return;
    const id = ++sequence.current;
    setStatus("draft.savingDraft");
    writeInteriorDraft(value)
      .then(() => {
        if (sequence.current === id)
          setStatus(
            value.reference ? "draft.viewAndDescriptionSavedLocally" : "",
          );
      })
      .catch(() => {
        if (sequence.current === id)
          setStatus("draft.draftSaveFailedKeepThisPage");
      });
    return () => {
      sequence.current++;
    };
  }, [value, loaded]);
  function update(patch) {
    touched.current = true;
    setValue((v) => ({ ...v, ...patch }));
  }
  function choose(reference, options) {
    touched.current = true;
    setValue((v) => ({
      ...(v.reference?.projectId === reference?.projectId ? v : empty),
      ...options,
      reference,
      submissionId: null,
    }));
  }
  function submitted(reference, id) {
    touched.current = true;
    setValue((v) =>
      v.reference === reference ? { ...v, submissionId: id } : v,
    );
  }
  return {
    ...value,
    loaded,
    statusLabel: status ? t(status) : "",
    update,
    choose,
    submitted,
  };
}
