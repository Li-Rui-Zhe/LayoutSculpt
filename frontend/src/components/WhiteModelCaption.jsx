import { Box } from "lucide-react";
import "./white-model-caption.css";

export default function WhiteModelCaption() {
  return (
    <span className="white-model-caption">
      <Box size={14} aria-hidden="true" />
      白模预览
      <span>核对户型与家具摆放</span>
    </span>
  );
}
