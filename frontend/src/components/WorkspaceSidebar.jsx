import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";

export default function WorkspaceSidebar({
  label,
  compactToggle = null,
  compactExpanded = null,
  onCompactChange = null,
  toggleRef = null,
  header = null,
  className = "",
  children,
  ...props
}) {
  const panelId = useId();
  const [localExpanded, setLocalExpanded] = useState(false);
  const expanded = compactExpanded ?? localExpanded;

  return (
    <aside
      className={`workspace-sidebar ${className}`}
      aria-label={label}
      {...props}
    >
      {header}
      {compactToggle ? (
        <>
          <button
            ref={toggleRef}
            type="button"
            className="sidebar-compact-toggle"
            aria-expanded={expanded}
            aria-controls={panelId}
            onClick={() => (onCompactChange ?? setLocalExpanded)(!expanded)}
          >
            {compactToggle}
            <ChevronDown size={16} aria-hidden="true" />
          </button>
          <div
            id={panelId}
            className="sidebar-compact-body"
            data-expanded={expanded}
          >
            {children}
          </div>
        </>
      ) : (
        children
      )}
    </aside>
  );
}
