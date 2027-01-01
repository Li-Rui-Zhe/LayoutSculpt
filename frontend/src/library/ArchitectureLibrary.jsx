import { useTranslation } from "react-i18next";
import ProjectTargetSelect from "./ProjectTargetSelect.jsx";
import { useEffect, useMemo, useRef, useState } from "react";
import useLibraryPreview from "./useLibraryPreview.jsx";
import { Search, Check, ArrowRight } from "lucide-react";
import { api } from "../api.js";
import { displayApiError } from "../apiErrors.js";
import { toDraft } from "../editor/geometry.js";
import { openingParameterErrors } from "../editor/openingPlacement.js";
import { boundaryProblem, isGlassBoundary } from "../editor/balcony.js";
import {
  architectureItems,
  architectureCategories,
  applyArchitecture,
  openingReference,
  architectureOpening,
} from "./architectureCatalog.js";
import ArchitecturePreview from "./ArchitecturePreview.jsx";
import "./architecture.css";
import { architectureLabel, filterArchitecture } from "./architectureLabels.js";

export default function ArchitectureLibrary({
  job,
  document: liveDocument,
  selectedWallId = "",
  onApply,
  refreshKey = 0,
  jobs = [],
  onSelectProject,
}) {
  const { t, i18n } = useTranslation();
  const labelFor = (item) => architectureLabel(item, i18n.language);

  const [selected, setSelected] = useState(architectureItems[2]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [height, setHeight] = useState(selected.height);
  const [thickness, setThickness] = useState(selected.thickness);
  const [sill, setSill] = useState(selected.sill_height);
  const [width, setWidth] = useState(0.9),
    [bottom, setBottom] = useState(0);
  const [offset, setOffset] = useState("auto"),
    [angle, setAngle] = useState(75);
  const [hinge, setHinge] = useState("start"),
    [swing, setSwing] = useState("left");
  const [replaceKey, setReplaceKey] = useState("");
  const [wallId, setWallId] = useState(selectedWallId);
  const [length, setLength] = useState(2.4);
  const [loaded, setLoaded] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState("");
  const lock = useRef(false);
  const { cards, inspector, showPreview, backButton } = useLibraryPreview();
  const eligible = job && ["succeeded", "awaiting_review"].includes(job.status);
  useEffect(() => {
    let alive = true;
    setLoaded(null);
    setLoadError("");
    if (!eligible || liveDocument) return;
    api(
      `/jobs/${job.id}/artifacts/${job.status === "awaiting_review" ? "structure" : "layout"}.json`,
    )
      .then((data) => {
        if (alive) setLoaded({ id: job.id, document: toDraft(data) });
      })
      .catch((e) => {
        if (alive) setLoadError(e);
      });
    return () => {
      alive = false;
    };
  }, [job?.id, job?.status, liveDocument, retry, refreshKey]);
  useEffect(() => {
    setWallId(selectedWallId);
    setApplyError("");
  }, [job?.id, selectedWallId]);
  const document = eligible
    ? liveDocument || (loaded?.id === job.id ? loaded.document : null)
    : null;
  const walls = document?.layout.walls || [];
  const target = walls.find((w) => w.id === wallId);
  const isOpening = !!selected.opening;
  const previousOpening =
    replaceKey !== "" ? document?.layout.openings[Number(replaceKey)] : null;
  const glass =
    !isOpening &&
    isGlassBoundary({ boundary_type: selected.boundary_type || selected.id });
  const configuration = {
    preset_id: selected.id,
    boundary_type: selected.id,
    height,
    thickness,
    sill_height: glass ? sill : 0,
    length,
    ...(isOpening
      ? {
          width,
          bottom,
          offset: offset === "auto" ? undefined : offset,
          angle,
          hinge,
          swing,
          opening_ref: previousOpening
            ? openingReference(previousOpening)
            : undefined,
        }
      : {}),
  };
  const placementError = isOpening
    ? openingParameterErrors({ ...selected.opening, ...configuration })[0]
    : !Number.isFinite(length) || length < 0.1 || length > 30
      ? t("placement.newWallSegmentsMustBe0")
      : boundaryProblem({ boundary_type: selected.boundary_type || selected.id, height, thickness, sill_height: glass ? sill : 0 }, [])?.text;
  const signature = JSON.stringify(configuration);
  useEffect(() => {
    setReplaceKey("");
    setOffset("auto");
    setApplyError("");
  }, [wallId, job?.id, selected.id]);
  const resolvedOpening = useMemo(() => {
    if (!isOpening || !document || !target) return null;
    try {
      return architectureOpening(document, target.id, configuration).opening;
    } catch {
      return null;
    }
  }, [document, target, signature]);
  const validation = useMemo(() => {
    if (!document || !target) return "";
    try {
      applyArchitecture(document, target.id, configuration);
      return "";
    } catch (e) {
      return displayApiError(e, t);
    }
  }, [document, target, signature, t]);
  const visible = filterArchitecture(query, category);
  const choose = (item) => {
    setSelected(item);
    setHeight(item.height);
    setThickness(item.thickness);
    setSill(item.sill_height);
    if (item.opening) {
      setWidth(item.opening.width);
      setBottom(item.opening.bottom);
      setAngle(item.opening.angle ?? 75);
      setHinge("start");
      setSwing("left");
    }
    setOffset("auto");
    setReplaceKey("");
    setApplyError("");
  };
  const filter = (nextQuery, nextCategory) => {
    setQuery(nextQuery);
    setCategory(nextCategory);
    const matches = filterArchitecture(nextQuery, nextCategory);
    if (matches.length && !matches.includes(selected)) choose(matches[0]);
    inspector.current?.scrollTo({ top: 0 });
  };
  const apply = async () => {
    if (
      lock.current ||
      !document ||
      !target ||
      !onApply
    )
      return;
    lock.current = true;
    setApplying(true);
    setApplyError("");
    try {
      applyArchitecture(document, target.id, configuration);
      await onApply({ wallId: target.id, configuration });
    } catch (e) {
      setApplyError(e);
    } finally {
      lock.current = false;
      setApplying(false);
    }
  };
  return (
    <>
      <div className="library-filters architecture-filters">
        <label className="library-search">
          <Search size={15} />
          <input
            type="search"
            aria-label={t("architecture.search")}
            placeholder={t("architecture.searchHint")}
            value={query}
            onChange={(e) => filter(e.target.value, category)}
          />
        </label>
        <div className="library-tabs" aria-label={t("architecture.category")}>
          {architectureCategories.map(([id]) => (
            <button
              key={id}
              aria-pressed={category === id}
              onClick={() => filter(query, id)}
            >
              {t("architecture." + id)}
              <small>
                {id === "all"
                  ? architectureItems.length
                  : architectureItems.filter((item) => item.category === id)
                      .length}
              </small>
            </button>
          ))}
        </div>
      </div>
      <div className="library-content architecture-content">
        <div className="library-browser">
          <div className="library-result-label">
            <h2>
              {t("library.architecture")} <span>{visible.length}</span>
            </h2>
            <span>{t("architecture.summary")}</span>
          </div>
          <div
            ref={cards}
            className="library-cards architecture-cards"
            aria-label={t("architecture.list")}
          >
            {visible.map((item) => (
              <button
                key={item.id}
                className="library-card architecture-card"
                aria-pressed={selected.id === item.id}
                onClick={() => {
                  choose(item);
                  showPreview();
                }}
              >
                <div className="architecture-card-model">
                  <ArchitecturePreview
                    type={item.boundary_type || item.id}
                    height={item.height}
                    thickness={item.thickness}
                    sillHeight={item.sill_height}
                    opening={item.opening}
                    label={t("architecture.sample", {
                      name: labelFor(item).name,
                    })}
                  />
                  {selected.id === item.id && (
                    <i className="library-card-check" aria-hidden="true">
                      <Check size={12} />
                    </i>
                  )}
                </div>
                <strong>{labelFor(item).name}</strong>
                <small>{labelFor(item).sub}</small>
                <span className="library-card-dimensions">
                  {item.opening
                    ? `${item.opening.width.toFixed(2)} × ${item.height.toFixed(2)} m${item.opening.kind === "window" ? t("architecture.sill", { height: item.opening.bottom.toFixed(2) }) : ""}`
                    : t("architecture.fit", { height: item.height.toFixed(2) })}
                </span>
              </button>
            ))}
          </div>
          {!visible.length && (
            <p className="library-empty">{t("architecture.empty")}</p>
          )}
          <p className="library-note architecture-guidance">
            {t("architecture.info")}
          </p>
        </div>
        <aside
          ref={inspector}
          hidden={!visible.length}
          className="library-inspector architecture-inspector"
        >
          {backButton}
          <div className="library-selection">
            <span>
              {t("library.architecture")} ·{" "}
              {t("architecture." + selected.category)}
            </span>
            <h2>{labelFor(selected).name}</h2>
            <p>{labelFor(selected).description}</p>
          </div>
          <ArchitecturePreview
            type={selected.boundary_type || selected.id}
            height={height}
            thickness={thickness}
            sillHeight={sill}
            opening={
              isOpening
                ? {
                    ...selected.opening,
                    width,
                    height,
                    bottom: selected.opening.kind === "window" ? bottom : 0,
                    angle,
                    hinge,
                    swing,
                  }
                : undefined
            }
            interactive
            label={t("architecture.preview", { name: labelFor(selected).name })}
          />
          <div className="architecture-dimensions">
            <label>
              {isOpening
                ? t("architecture.openingHeight")
                : t("architecture.total")}
              <input
                aria-label={
                  isOpening
                    ? t("architecture.heightLabel")
                    : t("architecture.totalLabel")
                }
                type="number"
                min={isOpening ? "0.1" : "0.3"}
                max="4.5"
                step="0.05"
                value={height}
                onChange={(e) =>
                  setHeight(e.target.value === "" ? "" : Number(e.target.value))
                }
              />
            </label>
            {isOpening ? (
              <label>
                {t("architecture.width")}
                <input
                  aria-label={t("architecture.widthLabel")}
                  type="number"
                  min="0.1"
                  max="60"
                  step="0.05"
                  value={width}
                  onChange={(e) =>
                    setWidth(
                      e.target.value === "" ? "" : Number(e.target.value),
                    )
                  }
                />
              </label>
            ) : (
              <label>
                {t("architecture.thickness")}
                <input
                  aria-label={t("architecture.thicknessLabel")}
                  type="number"
                  min="0.06"
                  max="0.6"
                  step="0.01"
                  value={thickness}
                  onChange={(e) =>
                    setThickness(
                      e.target.value === "" ? "" : Number(e.target.value),
                    )
                  }
                />
              </label>
            )}
            {isOpening && selected.opening.kind === "window" && (
              <label>
                {t("architecture.bottom")}
                <input
                  aria-label={t("architecture.bottomLabel")}
                  type="number"
                  min="0"
                  max="3"
                  step="0.05"
                  value={bottom}
                  onChange={(e) =>
                    setBottom(
                      e.target.value === "" ? "" : Number(e.target.value),
                    )
                  }
                />
              </label>
            )}
            {isOpening && (
              <label>
                {t("architecture.offset")}
                <input
                  aria-label={t("architecture.offsetLabel")}
                  type="number"
                  min="0"
                  max="60"
                  step="0.05"
                  value={offset === "auto" ? "" : offset}
                  placeholder={t("architecture.auto")}
                  onChange={(e) =>
                    setOffset(
                      e.target.value === "" ? "" : Number(e.target.value),
                    )
                  }
                />
                <button
                  className="text-button"
                  onClick={() => setOffset("auto")}
                >
                  {t("architecture.find")}
                </button>
              </label>
            )}
            {isOpening &&
              selected.opening.kind === "door" &&
              selected.opening.door_style !== "sliding" && (
                <>
                  <label>
                    {t("architecture.angle")}
                    <input
                      aria-label={t("architecture.angleLabel")}
                      type="number"
                      min="0"
                      max="110"
                      step="5"
                      value={angle}
                      onChange={(e) =>
                        setAngle(
                          e.target.value === "" ? "" : Number(e.target.value),
                        )
                      }
                    />
                  </label>
                  <label>
                    {t("architecture.direction")}
                    <select
                      aria-label={t("architecture.directionLabel")}
                      value={swing}
                      onChange={(e) => setSwing(e.target.value)}
                    >
                      <option value="left">{t("architecture.sideA")}</option>
                      <option value="right">{t("architecture.sideB")}</option>
                    </select>
                  </label>
                  {selected.opening.door_style === "hinged" && (
                    <label>
                      {t("architecture.hinge")}
                      <select
                        aria-label={t("architecture.hingeLabel")}
                        value={hinge}
                        onChange={(e) => setHinge(e.target.value)}
                      >
                        <option value="start">{t("architecture.start")}</option>
                        <option value="end">{t("architecture.end")}</option>
                      </select>
                    </label>
                  )}
                </>
              )}
            {glass && (
              <label>
                {t("architecture.base")}
                <input
                  aria-label={t("architecture.baseLabel")}
                  type="number"
                  min="0"
                  max={Math.max(0, Number(height) - 0.05)}
                  step="0.05"
                  value={sill}
                  onChange={(e) =>
                    setSill(e.target.value === "" ? "" : Number(e.target.value))
                  }
                />
              </label>
            )}
          </div>
          <p className="library-note">
            {isOpening
              ? t("architecture.measurement")
              : t("architecture.example")}
          </p>
          <div className="library-placement architecture-placement">
            <strong>{job?.name || t("architecture.choose")}</strong>
            {!!onSelectProject && (
              <ProjectTargetSelect
                jobs={jobs}
                value={job?.id || ""}
                currentId={job?.id}
                caption={t("library.insert")}
                label={t("architecture.target")}
                allowReview
                disabled={applying}
                onChange={onSelectProject}
              />
            )}
            {eligible ? (
              <>
                <div className="architecture-canvas-entry">
                  <strong>
                    {isOpening
                      ? t("architecture.install")
                      : t("architecture.newWall")}
                  </strong>
                  {!isOpening && (
                    <label>
                      {t("architecture.length")}
                      <input
                        type="number"
                        aria-label={t("architecture.lengthLabel")}
                        min="0.1"
                        max="30"
                        step="0.1"
                        value={length}
                        onChange={(e) =>
                          setLength(
                            e.target.value === "" ? "" : Number(e.target.value),
                          )
                        }
                      />
                    </label>
                  )}
                  <p className="library-note">
                    {isOpening
                      ? t("architecture.attach")
                      : t("architecture.place")}
                  </p>
                  {placementError && <p className="form-error" role="alert">{placementError}</p>}
                  <div className="architecture-entry-actions">
                    {[
                      ["plan", t("library.placePlan")],
                      ["scene", t("library.placeScene")],
                    ].map(([view, label]) => (
                      <button
                        key={view}
                        className="primary-button"
                        disabled={
                          !document ||
                          !!placementError ||
                          !onApply ||
                          applying
                        }
                        onClick={async () => {
                          if (lock.current) return;
                          lock.current = true;
                          setApplying(true);
                          setApplyError("");
                          try {
                            await onApply({
                              placement: true,
                              configuration: {
                                ...configuration,
                                opening_ref: undefined,
                              },
                              view,
                            });
                          } catch (e) {
                            setApplyError(e);
                          } finally {
                            lock.current = false;
                            setApplying(false);
                          }
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <strong className="architecture-existing-title">
                  {t("architecture.existing")}
                </strong>
                <label>
                  {t("architecture.wallTarget")}
                  <select
                    aria-label={t("architecture.wallLabel")}
                    value={target?.id || ""}
                    onChange={(e) => {
                      setWallId(e.target.value);
                      setApplyError("");
                    }}
                    disabled={!document || applying}
                  >
                    <option value="">{t("architecture.chooseWall")}</option>
                    {walls.map((wall, index) => (
                      <option key={wall.id} value={wall.id}>
                        {t("architecture.wallNumber", { number: index + 1 })} ·{" "}
                        {wall.id} ·{" "}
                        {t("architecture." + (wall.boundary_type || "wall"))} ·{" "}
                        {Math.hypot(
                          wall.end.x - wall.start.x,
                          wall.end.y - wall.start.y,
                        ).toFixed(2)}{" "}
                        m
                      </option>
                    ))}
                  </select>
                </label>
                {isOpening && target && (
                  <label>
                    {t("architecture.method")}
                    <select
                      aria-label={t("architecture.methodLabel")}
                      value={replaceKey}
                      onChange={(e) => {
                        setReplaceKey(e.target.value);
                        setApplyError("");
                        const old =
                          e.target.value !== ""
                            ? document.layout.openings[Number(e.target.value)]
                            : null;
                        if (old) {
                          setOffset(old.offset);
                          setWidth(old.width);
                          setHeight(old.height);
                          setBottom(
                            selected.opening.kind === "window" ? old.bottom : 0,
                          );
                          setAngle(old.angle ?? selected.opening.angle ?? 75);
                          setHinge(old.hinge || "start");
                          setSwing(old.swing || "left");
                        } else setOffset("auto");
                      }}
                    >
                      <option value="">{t("architecture.add")}</option>
                      {document.layout.openings.map((o, i) =>
                        o.wall_id === target.id ? (
                          <option key={o.edit_id || i} value={String(i)}>
                            {t("architecture.replace", {
                              name: t("architecture." + o.kind),
                              number: i + 1,
                              width: o.width.toFixed(2),
                              offset: o.offset.toFixed(2),
                            })}
                          </option>
                        ) : null,
                      )}
                    </select>
                  </label>
                )}
                {!document && !loadError && (
                  <small role="status">{t("architecture.reading")}</small>
                )}
                {loadError && (
                  <p role="alert">
                    {displayApiError(loadError, t)}
                    <button
                      className="text-button"
                      onClick={() => setRetry((r) => r + 1)}
                    >
                      {t("architecture.reload")}
                    </button>
                  </p>
                )}
                {target && (
                  <small>
                    {isOpening
                      ? t("architecture.mount", {
                          height: target.height.toFixed(2),
                          offset:
                            resolvedOpening && !validation
                              ? t("architecture.distance", {
                                  offset: resolvedOpening.offset.toFixed(2),
                                })
                              : "",
                          action: previousOpening
                            ? t("architecture.replaceExisting")
                            : t("architecture.addNew"),
                        })
                      : t("architecture.changeHeight", {
                          from: target.height.toFixed(2),
                          to: Number(height).toFixed(2),
                        })}
                  </small>
                )}
                {(validation || applyError) && (
                  <p className="form-error" role="alert">
                    {displayApiError(applyError, t) || validation}
                  </p>
                )}
                <button
                  className="primary-button"
                  disabled={
                    !onApply ||
                    !target ||
                    !!validation ||
                    applying
                  }
                  onClick={apply}
                >
                  <ArrowRight size={15} />
                  {applying
                    ? t("architecture.applying")
                    : isOpening
                      ? previousOpening
                        ? t("architecture.replaceSelected")
                        : t("architecture.installSelected")
                      : t("architecture.applySelected")}
                </button>
                <small>{t("architecture.undo")}</small>
              </>
            ) : (
              <p className="library-note">{t("architecture.eligible")}</p>
            )}
          </div>
        </aside>
      </div>
    </>
  );
}
