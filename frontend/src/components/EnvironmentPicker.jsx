import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState, useId } from "react";
import { Sun, Sunset, Moon, ChevronDown, Check } from "lucide-react";
import { normalizeEnvironment, presets } from "../catalog.js";
import "./environmentPicker.css";

const icons = { midday: Sun, sunset: Sunset, night: Moon };

export default function EnvironmentPicker({
  value,
  onChange,
  inline = false,
  thumbnails = {},
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const host = useRef(null),
    trigger = useRef(null),
    panelId = useId();
  const selected = presets.find((p) => p.id === normalizeEnvironment(value));
  const Icon = icons[selected.id];
  useEffect(() => {
    if (!open) return;
    const outside = (e) => {
      if (!host.current?.contains(e.target)) setOpen(false);
    };
    const escape = (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div
      ref={host}
      className={`environment-picker ${inline ? "is-inline" : ""}`}
    >
      {!inline && (
        <button
          ref={trigger}
          type="button"
          className="environment-trigger"
          aria-label={t("canvas.environment", {
            name: t("canvas." + selected.id),
          })}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen(!open)}
        >
          <Icon size={15} />
          <span>
            <span className="environment-prefix">{t("canvas.prefix")} </span>
            {t("canvas." + selected.id)}
          </span>
          <ChevronDown size={12} />
        </button>
      )}
      {(inline || open) && (
        <div
          id={panelId}
          className="environment-panel"
          aria-label={t("canvas.mood")}
          role="group"
        >
          {!inline && (
            <header>
              <strong>{t("canvas.light")}</strong>
              <span>{t("canvas.hint")}</span>
            </header>
          )}
          <div className="environment-options">
            {presets.map((p) => {
              const OptionIcon = icons[p.id];
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`environment-option environment-${p.id}`}
                  aria-pressed={p.id === selected.id}
                  aria-label={t("canvas.switch", { name: t("canvas." + p.id) })}
                  onClick={() => {
                    onChange(p.id);
                    setOpen(false);
                    if (!inline) trigger.current?.focus();
                  }}
                >
                  <span className="environment-art" aria-hidden="true">
                    {inline && thumbnails[p.id] ? (
                      <img src={thumbnails[p.id]} alt="" />
                    ) : (
                      <>
                        <i className="environment-orb" />
                        <i className="environment-horizon" />
                        <i className="environment-house" />
                      </>
                    )}
                    {p.id === selected.id && (
                      <span className="environment-check">
                        <Check size={11} />
                      </span>
                    )}
                  </span>
                  <span className="environment-name">
                    <OptionIcon size={13} />
                    {t("canvas." + p.id)}
                  </span>
                  <small>{t("canvas." + p.id + "Hint")}</small>
                </button>
              );
            })}
          </div>
          <p className="environment-caption">
            {selected.id === "night"
              ? t("canvas.nightNote")
              : t("canvas.preview")}
          </p>
        </div>
      )}
    </div>
  );
}
