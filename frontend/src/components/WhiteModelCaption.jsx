import { useTranslation } from "react-i18next";
import { Box } from "lucide-react";
import "./white-model-caption.css";

export default function WhiteModelCaption() {
  const { t } = useTranslation();
  return (
    <span className="white-model-caption">
      <Box size={14} aria-hidden="true" />
      {t("versions.whiteModelPreview")}
      <span>{t("versions.checkTheLayoutAndFurniturePlacement")}</span>
    </span>
  );
}
