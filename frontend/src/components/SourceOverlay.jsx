import { displayApiError, localError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { useEffect, useId, useState } from "react";
import { api } from "../api.js";
import { openingPoints } from "../editor/geometry.js";
import DoorLeafLines from "./DoorLeafLines.jsx";
import {
  sourcePixel,
  validSourceAlignment,
} from "../editor/sourceAlignment.js";
import "./sourceOverlay.css";

export default function SourceOverlay({ job, layout: reviewLayout }) {
  const { t } = useTranslation();
  const [comparison, setComparison] = useState(null);
  const wallMask = useId();
  const [error, setError] = useState("");
  const [matchedImage, setMatchedImage] = useState(false);
  const [opacity, setOpacity] = useState(0.75);
  const [labels, setLabels] = useState(false);
  const [showLocal, setShowLocal] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setComparison(null);
    setError("");
    setMatchedImage(false);
    setShowLocal(false);
    if (!job.result?.source_alignment_url) return;
    Promise.all([
      api(`/jobs/${job.id}/artifacts/source-alignment.json`, options),
      reviewLayout || api(`/jobs/${job.id}/artifacts/layout.json`, options),
    ])
      .then(([alignment, layout]) => {
        if (!validSourceAlignment(alignment))
          throw localError("review.invalid");
        if (!controller.signal.aborted) setComparison({ alignment, layout });
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e);
      });
    return () => controller.abort();
  }, [job.id, job.result?.source_alignment_url, reviewLayout]);
  if (!job.result?.source_alignment_url)
    return <p className="field-note">{t("review.missing")}</p>;
  if (!comparison)
    return (
      <p className="field-note" role="status">
        {displayApiError(error, t) || t("review.preparing")}
      </p>
    );
  const { alignment, layout } = comparison;
  const local =
    alignment.local_segmentation?.artifact === "local-floorplan-mask.png"
      ? alignment.local_segmentation
      : null;
  const findingText = (finding) =>
    finding.error_code ? displayApiError(finding, t) : finding.message;
  const px = (p) => sourcePixel(p, alignment);
  const walls = new Map(layout.walls.map((w) => [w.id, w]));
  const openings = layout.openings.flatMap((opening) => {
    const wall = walls.get(opening.wall_id);
    if (!wall) return [];
    const [a, b] = openingPoints(opening, wall).map(px);
    return [{ opening, wall, a, b }];
  });
  const boundary = alignment.audit_outline || alignment.evidence_outline || [];
  return (
    <section className="source-overlay" aria-label={t("review.compare")}>
      <header>
        <div>
          <h3>{t("review.overlayHeading")}</h3>
          <p>
            {t("review.lines", {
              scan: t(
                alignment.independent_review
                  ? "review.independent"
                  : "review.initial",
              ),
            })}
          </p>
        </div>
        <div className="source-overlay-controls">
          <label>
            {t("review.opacity")}
            <input
              aria-label={t("review.lineOpacity")}
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={opacity}
              onChange={(e) => setOpacity(Number(e.target.value))}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={labels}
              onChange={(e) => setLabels(e.target.checked)}
            />
            {t("review.names")}
          </label>
          {local && (
            <label>
              <input
                type="checkbox"
                checked={showLocal}
                onChange={(event) => setShowLocal(event.target.checked)}
              />
              {t("review.local")}
            </label>
          )}
        </div>
      </header>
      {error && <p role="alert">{displayApiError(error, t)}</p>}
      <div
        className="source-overlay-stage"
        style={{
          maxWidth: Math.min(
            900,
            (alignment.image_width / alignment.image_height) * 650,
          ),
        }}
      >
        <img
          src={job.source_url}
          alt={t("review.overlaySource")}
          onLoad={(e) => {
            const matched =
              e.currentTarget.naturalWidth === alignment.image_width &&
              e.currentTarget.naturalHeight === alignment.image_height;
            setMatchedImage(matched);
            setError(matched ? "" : { localKey: "review.mismatch" });
          }}
          onError={() => {
            setMatchedImage(false);
            setError({ localKey: "review.loadFailed" });
          }}
        />
        {matchedImage && (
          <svg
            viewBox={`0 0 ${alignment.image_width} ${alignment.image_height}`}
            role="img"
            aria-label={t("review.overlayLabels")}
          >
            {local && showLocal && (
              <image
                href={`/api/jobs/${job.id}/artifacts/${local.artifact}`}
                width={alignment.image_width}
                height={alignment.image_height}
                preserveAspectRatio="none"
                opacity=".55"
              />
            )}
            <g opacity={opacity}>
              <defs>
                <mask
                  id={wallMask}
                  maskUnits="userSpaceOnUse"
                  x="0"
                  y="0"
                  width={alignment.image_width}
                  height={alignment.image_height}
                >
                  <rect
                    width={alignment.image_width}
                    height={alignment.image_height}
                    fill="white"
                  />
                  {openings.map(({ a, b }, i) => (
                    <path
                      key={i}
                      d={`M ${a.x} ${a.y} L ${b.x} ${b.y}`}
                      stroke="black"
                      strokeWidth="6"
                    />
                  ))}
                </mask>
              </defs>
              <g mask={`url(#${wallMask})`}>
                <polygon
                  points={layout.outline
                    .map((p) => {
                      const q = px(p);
                      return `${q.x},${q.y}`;
                    })
                    .join(" ")}
                  fill="none"
                  stroke="#008766"
                  strokeWidth="1.3"
                />
                {layout.walls.map((w) => {
                  const a = px(w.start),
                    b = px(w.end);
                  return (
                    <line
                      key={w.id}
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke="#008766"
                      strokeWidth="2.3"
                    >
                      <title>{w.id}</title>
                    </line>
                  );
                })}
              </g>
              <polygon
                points={boundary.map((p) => p.join(",")).join(" ")}
                fill="none"
                stroke="#c5761a"
                strokeWidth="2"
                strokeDasharray="7 5"
              />
              {openings.map(({ opening: o, wall, a, b }, i) => {
                return (
                  <g
                    key={i}
                    stroke={
                      o.kind === "window"
                        ? "#0076c0"
                        : o.kind === "passage"
                          ? "#ad2854"
                          : "#a343b7"
                    }
                  >
                    <title>{t("review." + o.kind)}</title>
                    <line
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      strokeWidth="3.5"
                      strokeDasharray={o.kind === "passage" ? "6 4" : undefined}
                    />
                    <DoorLeafLines
                      opening={o}
                      wall={wall}
                      project={px}
                      strokeWidth="2"
                    />
                  </g>
                );
              })}
              {[
                ...(alignment.findings || []),
                ...(showLocal ? local?.findings || [] : []),
              ]
                .filter((f) => Array.isArray(f.box) && f.box.length === 4)
                .map((f, i) => (
                  <rect
                    key={i}
                    x={f.box[0]}
                    y={f.box[1]}
                    width={f.box[2] - f.box[0]}
                    height={f.box[3] - f.box[1]}
                    fill="#dc4b3014"
                    stroke="#cb3e25"
                    strokeWidth="2"
                  >
                    <title>{findingText(f)}</title>
                  </rect>
                ))}
              {labels &&
                layout.rooms.map((room) => {
                  const center = room.polygon.reduce(
                    (sum, p) => ({
                      x: sum.x + p.x / room.polygon.length,
                      y: sum.y + p.y / room.polygon.length,
                    }),
                    { x: 0, y: 0 },
                  );
                  const p = px(center);
                  return (
                    <text
                      key={room.id}
                      x={p.x}
                      y={p.y}
                      textAnchor="middle"
                      fill="#00634a"
                      stroke="white"
                      strokeWidth="2"
                      paintOrder="stroke"
                      fontSize="11"
                    >
                      {room.name}
                    </text>
                  );
                })}
            </g>
          </svg>
        )}
      </div>
      {!!alignment.findings?.length && (
        <ul>
          {alignment.findings.map((f, i) => (
            <li key={i}>{findingText(f)}</li>
          ))}
        </ul>
      )}
      {showLocal && local?.findings?.length > 0 && (
        <ul aria-label={t("review.localDiff")}>
          {local.findings.map((finding, index) => (
            <li key={index}>{findingText(finding)}</li>
          ))}
        </ul>
      )}
      {reviewLayout && <p className="field-note">{t("review.check")}</p>}
    </section>
  );
}
