import { useRef, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import {
  exteriorDescriptionLimit,
  interiorExteriors,
} from "../hooks/interiorDraft.js";
import { homeStyles } from "./roamRooms.js";

export default function RoamStyleFields({
  brief,
  updateBrief,
  busy,
  hasBrief,
  styleChanged,
}) {
  const { prompt, exterior, exteriorDescription } = brief;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const customPrompt = useRef("");
  const selectedStyle =
    Object.keys(homeStyles).find((name) => homeStyles[name] === prompt) ||
    "custom";
  return (
    <>
      <div className="roam-style-heading">
        <label htmlFor="roam-style">全屋风格</label>
        <button
          type="button"
          className="text-button"
          aria-expanded={settingsOpen}
          aria-controls="roam-settings"
          onClick={() => setSettingsOpen(!settingsOpen)}
        >
          <SlidersHorizontal size={14} />{" "}
          {settingsOpen ? "收起设置" : "装修与窗景"}
        </button>
      </div>
      <select
        id="roam-style"
        value={selectedStyle}
        disabled={!!busy}
        onChange={(event) => {
          const next = homeStyles[event.target.value];
          if (next) {
            if (selectedStyle === "custom") customPrompt.current = prompt;
            updateBrief({ prompt: next });
          } else {
            updateBrief({ prompt: customPrompt.current });
            setSettingsOpen(true);
            requestAnimationFrame(() =>
              document.getElementById("roam-prompt")?.focus(),
            );
          }
        }}
      >
        {Object.keys(homeStyles).map((name) => (
          <option key={name}>{name}</option>
        ))}
        <option value="custom">自定义装修描述</option>
      </select>
      {styleChanged && <p>当前显示上一版全景，生成后可查看新风格。</p>}
      <div className="roam-brief" id="roam-settings" hidden={!settingsOpen}>
        <label htmlFor="roam-prompt">装修想法</label>
        <textarea
          id="roam-prompt"
          value={prompt}
          onChange={(e) => {
            updateBrief({ prompt: e.target.value });
          }}
          maxLength={1200}
          rows={5}
          disabled={busy === "batch" || busy === "submit"}
        />
        <label htmlFor="roam-exterior">窗外景色</label>
        <select
          id="roam-exterior"
          value={exterior}
          onChange={(e) => {
            updateBrief({ exterior: e.target.value });
          }}
          disabled={busy === "batch" || busy === "submit"}
        >
          {Object.entries(interiorExteriors).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {exterior === "custom" && (
          <input
            id="roam-exterior-description"
            type="text"
            aria-label="自定义窗外景色"
            value={exteriorDescription}
            maxLength={exteriorDescriptionLimit}
            onChange={(e) => {
              updateBrief({ exteriorDescription: e.target.value });
            }}
            placeholder="例如：远处是河岸和树冠"
            disabled={busy === "batch" || busy === "submit"}
          />
        )}
      </div>
      {!hasBrief && !settingsOpen && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setSettingsOpen(true);
            requestAnimationFrame(() =>
              document
                .getElementById(
                  !prompt.trim() ? "roam-prompt" : "roam-exterior-description",
                )
                ?.focus(),
            );
          }}
        >
          {!prompt.trim()
            ? "填写装修想法或选择预设风格"
            : "填写窗外景色或选择自动匹配"}
        </button>
      )}
    </>
  );
}
