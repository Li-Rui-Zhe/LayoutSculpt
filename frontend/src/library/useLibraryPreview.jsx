import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import { ArrowUp } from "lucide-react";

export default function useLibraryPreview(selectedId) {
  const { t } = useTranslation();
  const cards = useRef(null);
  const inspector = useRef(null);
  const back = useRef(null);
  const [importedId, previewImport] = useState(null);

  // 导入后的列表异步刷新，等新卡片出现再定位，避免跳到旧素材。
  useEffect(() => {
    if (!importedId || importedId !== selectedId) return;
    if (!back.current?.offsetWidth) {
      cards.current
        ?.querySelector('[aria-pressed="true"]')
        ?.scrollIntoView({ block: "nearest" });
    }
    showPreview();
    previewImport(null);
  }, [importedId, selectedId]);

  function showPreview() {
    const preview = inspector.current;
    if (!preview) return;
    if (back.current?.offsetWidth) {
      back.current.focus({ preventScroll: true });
      preview.scrollIntoView({ block: "start" });
    } else {
      preview.scrollTo({ top: 0 });
    }
  }

  function returnToList() {
    const current = cards.current?.querySelector('[aria-pressed="true"]');
    current?.focus({ preventScroll: true });
    (current || cards.current)?.scrollIntoView({ block: "center" });
  }

  const backButton = (
    <button
      ref={back}
      type="button"
      className="text-button library-back"
      onClick={returnToList}
    >
      <ArrowUp size={15} aria-hidden="true" /> {t("library.back")}
    </button>
  );
  return { cards, inspector, showPreview, backButton, previewImport };
}
