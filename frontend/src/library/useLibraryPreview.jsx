import { useRef } from "react";
import { ArrowUp } from "lucide-react";

export default function useLibraryPreview() {
  const cards = useRef(null);
  const inspector = useRef(null);
  const back = useRef(null);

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
    <button ref={back} type="button" className="text-button library-back" onClick={returnToList}>
      <ArrowUp size={15} aria-hidden="true" /> 返回素材列表
    </button>
  );
  return { cards, inspector, showPreview, backButton };
}
