import { limitText } from "../text.js";
import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import ImageCompare from "./ImageCompare.jsx";
import { useEffect, useLayoutEffect, useState, useRef } from "react";
import { api } from "../api.js";
import Modal from "./Modal.jsx";
import Viewport from "./Viewport.jsx";
import { ViewportProvider } from "../viewer/ViewportRuntime.jsx";
import { initialStudio } from "../hooks/useStudio.js";
import { toDraft } from "../editor/geometry.js";
import { versionChanges } from "./versionDiff.js";

const compareState = structuredClone(initialStudio);
const compareSettings = {
  shadows: true,
  rotate: false,
  grid: false,
  cutaway: true,
};
function ComparisonScene({ job, other }) {
  const { t } = useTranslation();
  const viewer = useRef(null),
    camera = useRef(null);
  const [side, setSide] = useState(0),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const change = (next) => {
    camera.current = viewer.current?.cameraState();
    setLoading(true);
    setError("");
    setSide(next);
  };
  return (
    <div className="version-scene">
      <div className="compare-switch">
        <button disabled={loading || side === 0} onClick={() => change(0)}>
          {t("versions.currentVersion")}
        </button>
        <button disabled={loading || side === 1} onClick={() => change(1)}>
          {t("versions.comparisonVersion")}
        </button>
        <button
          disabled={loading}
          onClick={() => {
            camera.current = null;
            viewer.current?.reset(false);
          }}
        >
          {t("versions.fitHome")}
        </button>
      </div>
      <Viewport
        ref={viewer}
        url={(side === 0 ? job : other).result.model_url}
        state={compareState}
        settings={compareSettings}
        onLoading={(busy) => {
          setLoading(busy);
          if (!busy && camera.current)
            viewer.current?.restoreCamera(camera.current);
        }}
        onError={(message) => {
          setError(message);
          setLoading(false);
        }}
      />
      {loading && (
        <p className="compare-loading">
          {t("versions.loadingVersion", {
            version:
              side === 0
                ? t("versions.currentVersion")
                : t("versions.comparisonVersion"),
          })}
        </p>
      )}
      {error && <p role="alert">{displayApiError(error, t)}</p>}
      <small>{t("versions.switchVersionsAtTheSameCamera")}</small>
    </div>
  );
}

const categories = [
  ["rooms", "versions.spaces"],
  ["walls", "versions.walls"],
  ["openings", "versions.doorsWindowsAndPassages"],
  ["furniture", "versions.furniture"],
  ["lights", "versions.lights"],
];
function Plan({ data }) {
  const { t } = useTranslation();
  const points = data.outline,
    xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  return (
    <svg
      viewBox={`${Math.min(...xs) - 0.5} ${Math.min(...ys) - 0.5} ${Math.max(...xs) - Math.min(...xs) + 1} ${Math.max(...ys) - Math.min(...ys) + 1}`}
      aria-label={t("versions.versionFloorPlan")}
    >
      {data.rooms.map((r) => (
        <polygon
          key={r.id}
          points={r.polygon.map((p) => `${p.x},${p.y}`).join(" ")}
          fill="#e3dfcf"
          stroke="white"
          strokeWidth=".04"
        />
      ))}
      {data.walls.map((w) => (
        <line
          key={w.id}
          x1={w.start.x}
          y1={w.start.y}
          x2={w.end.x}
          y2={w.end.y}
          stroke="#3a5848"
          strokeWidth={w.thickness}
        />
      ))}
      {(data.furniture || []).map((f, i) => (
        <rect
          key={i}
          x={f.x - f.width / 2}
          y={f.y - f.depth / 2}
          width={f.width}
          height={f.depth}
          transform={`rotate(${f.rotation} ${f.x} ${f.y})`}
          fill="#bcad88"
          stroke="#8b815f"
          strokeWidth=".02"
        />
      ))}
    </svg>
  );
}
export default function VersionCompare({
  job,
  versions,
  onClose,
  onRestore,
  onRestored,
}) {
  const { t, i18n } = useTranslation();
  const others = versions
    .filter((v) => v.status === "succeeded" && v.id !== job.id)
    .sort((a, b) => (b.version || 0) - (a.version || 0));
  const [selectedId, setSelectedId] = useState(others[0]?.id),
    [data, setData] = useState(null),
    [error, setError] = useState("");
  const [restoring, setRestoring] = useState(false),
    [show3d, setShow3d] = useState(false);
  const restoreLock = useRef(false);
  useLayoutEffect(() => {
    return () => {
      restoreLock.current = false;
    };
  }, []);
  const otherJob = others.find((v) => v.id === selectedId) ?? others[0];
  const other = otherJob?.id;
  const changes = data ? versionChanges(data[1], data[0]) : [];
  useEffect(() => {
    let alive = true;
    setData(null);
    setError("");
    if (!other) return;
    Promise.all(
      [job.id, other].map((id) => api(`/jobs/${id}/artifacts/layout.json`)),
    )
      .then((v) => {
        if (alive) setData(v);
      })
      .catch((e) => {
        if (alive) setError(e);
      });
    return () => {
      alive = false;
    };
  }, [job.id, other]);
  return (
    <Modal
      title={t("versions.compareDesignVersions")}
      className="workspace-help version-compare"
      onClose={onClose}
    >
      <p>
        {t("tours.current")} {job.name} · V{job.version}
      </p>
      {otherJob ? (
        <label>
          {t("versions.comparisonVersion")}
          <select
            disabled={restoring}
            value={other}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {others.map((v) => (
              <option key={v.id} value={v.id}>
                V{v.version} · {v.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p>{t("versions.saveASecondDesignVersionTo")}</p>
      )}
      {error && <p role="alert">{displayApiError(error, t)}</p>}
      {data && (
        <>
          {job.result?.model_url && otherJob?.result?.model_url && (
            <button
              className="secondary-button"
              onClick={() => setShow3d((v) => !v)}
            >
              {show3d
                ? t("versions.hide3DComparison")
                : t("versions.compareIn3DAtThe")}
            </button>
          )}
          {show3d && otherJob && (
            <ViewportProvider>
              <ComparisonScene key={other} job={job} other={otherJob} />
            </ViewportProvider>
          )}
          {otherJob && (
            <ImageCompare
              title={t("versions.enlargeBothFloorPlans")}
              sources={[`/api/jobs/${otherJob.id}/drawing/svg`]}
              sourceLabel={t("versions.comparison", { name: otherJob.name })}
              result={`/api/jobs/${job.id}/drawing/svg`}
              resultLabel={t("versions.currentLabel", { name: job.name })}
            />
          )}
          <div className="compare-plans">
            {data.map((d, i) => (
              <div key={i}>
                <h3>
                  {i === 0
                    ? t("versions.currentVersion")
                    : t("versions.comparisonVersion")}
                </h3>
                <Plan data={d} />
              </div>
            ))}
          </div>
          <details>
            <summary>{t("versions.showObjectCountsByType")}</summary>
            <table>
              <thead>
                <tr>
                  <th>{t("versions.object")}</th>
                  <th>{t("versions.current")}</th>
                  <th>{t("versions.compare")}</th>
                  <th>{t("versions.changes")}</th>
                </tr>
              </thead>
              <tbody>
                {categories.map(([key, labelKey]) => (
                  <tr key={key}>
                    <td>{t(labelKey)}</td>
                    <td>{data[0][key]?.length || 0}</td>
                    <td>{data[1][key]?.length || 0}</td>
                    <td>
                      {changes.some((change) => change.categoryId === key)
                        ? t("versions.modified")
                        : t("versions.identical")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          <details open className="version-change-list">
            <summary>
              {t("versions.comparisonToCurrent")} {changes.length}{" "}
              {t("versions.objectChanges")}
            </summary>
            <ul>
              {changes.map((change, i) => (
                <li key={i}>
                  <strong>
                    {change.action} · {change.name}
                  </strong>{" "}
                  <span>
                    {change.fields.join(i18n.language === "zh" ? "、" : ", ") ||
                      change.category}
                  </span>
                </li>
              ))}
            </ul>
          </details>
          {onRestore && (
            <button
              className="primary-button"
              disabled={restoring}
              onClick={async () => {
                if (restoreLock.current) return;
                restoreLock.current = true;
                setRestoring(true);
                setError("");
                try {
                  const item = await onRestore({
                    ...toDraft(data[1]),
                    name: t("versions.restoreV", {
                      name: limitText(job.name, 90),
                      version: otherJob?.version || t("versions.history"),
                    }),
                  });
                  if (!restoreLock.current) return;
                  onRestored?.(item);
                  onClose();
                } catch (e) {
                  setError(e);
                } finally {
                  restoreLock.current = false;
                  setRestoring(false);
                }
              }}
            >
              {restoring
                ? t("versions.creatingRestoredVersion")
                : t("versions.restoreAsANewVersion")}
            </button>
          )}
          <small>{t("versions.restoringCreatesANewVersionAnd")}</small>
        </>
      )}
    </Modal>
  );
}
