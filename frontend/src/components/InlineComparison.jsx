import { useState } from "react";
import { Columns2 } from "lucide-react";
import "./inlineComparison.css";

export function ComparisonButton({ label, active, onClick, disabled = false, children = "原图对照" }) {
  return (
    <button type="button" className="comparison-toggle" aria-label={label} title={label}
      aria-pressed={active} disabled={disabled} onClick={onClick}>
      <Columns2 size={15} aria-hidden="true" />{children}
    </button>
  );
}

export function ReferencePlan({ src }) {
  const [failed, setFailed] = useState(false);
  return (
    <figure className="comparison-reference">
      <figcaption>原始户型图</figcaption>
      {failed ? <p role="status">原图暂时无法加载</p> : (
        <img src={src} alt="上传的原始户型图" onError={() => setFailed(true)} />
      )}
    </figure>
  );
}
