import { useCallback, useEffect, useRef, useState } from "react";
import {
  Boxes,
  Plus,
  FolderOpen,
  Ellipsis,
  Box,
  PencilRuler,
  Images,
  Cable,
  Compass,
  CircleHelp,
} from "lucide-react";
import { taskMode } from "../projects.js";
import TaskRail from "./TaskRail.jsx";

export default function WorkspaceNavigation({
  projects,
  surface,
  workspaceLabel,
  creating,
  creationMode,
  railOpen,
  setRailOpen,
  taskMenu,
  navigate,
  select,
  newFloorPlan,
  onHelp,
  sampleActive,
  onOpenSample,
}) {
  const defaultMode = surface === "roam" ? "roam" : creationMode;
  const [moreOpen, setMoreOpen] = useState(false);
  const navigation = useRef(null);
  useEffect(() => setMoreOpen(false), [surface]);

  const closeRail = useCallback(() => {
    setRailOpen(false);
    taskMenu.current?.focus();
  }, [setRailOpen, taskMenu]);
  const moreToggle = useRef(null);
  const extraLinks = useRef(null);
  useEffect(() => {
    if (!moreOpen) return;
    function dismiss(event) {
      if (
        extraLinks.current?.contains(event.target) ||
        moreToggle.current?.contains(event.target)
      )
        return;
      setMoreOpen(false);
    }
    function escape(event) {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        setMoreOpen(false);
        moreToggle.current?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape, true);
    };
  }, [moreOpen]);
  useEffect(() => {
    if (!railOpen) return;
    setMoreOpen(false);
    const close = (event) => {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        closeRail();
      }
    };
    document.addEventListener("keydown", close, true);
    return () => document.removeEventListener("keydown", close, true);
  }, [railOpen, closeRail]);
  const mainLinks = [
    ["workspace", Box, workspaceLabel],
    ["roam", Compass, "真实漫游"],
    ["effects", Images, "效果图"],
  ];
  const moreLinks = [
    ["diy", PencilRuler, "DIY 创作"],
    ["library", Boxes, "素材库"],
    ["ai", Cable, "AI 接入"],
  ];
  const selectedNav =
    railOpen || (moreOpen && !moreLinks.some(([id]) => id === surface))
      ? null
      : surface;
  useEffect(() => {
    const nav = navigation.current;
    const revealSelection = () => {
      if (moreToggle.current.offsetWidth) return;
      if (moreOpen) setMoreOpen(false);
      if (nav.scrollHeight > nav.clientHeight) {
        nav
          .querySelector("button.active")
          ?.scrollIntoView({ block: "nearest" });
      }
    };
    revealSelection();
    window.addEventListener("resize", revealSelection);
    return () => window.removeEventListener("resize", revealSelection);
  }, [selectedNav, moreOpen]);
  const renderLink = ([id, Icon, label]) => (
    <button
      key={id}
      data-surface={id}
      aria-label={`打开${label}`}
      className={selectedNav === id ? "active" : ""}
      aria-current={surface === id ? "page" : undefined}
      onClick={() => {
        setMoreOpen(false);
        navigate(id);
      }}
    >
      <Icon size={21} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
  return (
    <>
      <nav ref={navigation} className="navigation-strip" aria-label="项目导航">
        <button
          className={railOpen ? "active" : ""}
          ref={taskMenu}
          aria-label="我的方案"
          aria-expanded={railOpen}
          aria-controls="task-drawer"
          onClick={() => setRailOpen(!railOpen)}
        >
          <FolderOpen size={21} aria-hidden="true" />
          <span>我的方案</span>
        </button>
        <button
          aria-label="新建方案"
          className={
            creating && selectedNav ? "new-project active" : "new-project"
          }
          aria-current={creating ? "page" : undefined}
          onClick={() => newFloorPlan(defaultMode)}
        >
          <Plus size={22} aria-hidden="true" />
          <span>新建方案</span>
        </button>
        <span className="nav-divider" aria-hidden="true" />
        {mainLinks.map(renderLink)}
        <button
          ref={moreToggle}
          className="nav-more"
          aria-label="更多导航"
          aria-expanded={moreOpen}
          aria-controls="extra-navigation"
          onClick={() => {
            setRailOpen(false);
            setMoreOpen(!moreOpen);
          }}
        >
          <Ellipsis size={21} aria-hidden="true" />
          <span>更多</span>
        </button>
        <div
          id="extra-navigation"
          className="nav-extra"
          ref={extraLinks}
          data-open={moreOpen}
        >
          {moreLinks.map(renderLink)}
          <button
            aria-label="使用帮助"
            onClick={() => {
              setMoreOpen(false);
              onHelp();
            }}
          >
            <CircleHelp size={21} aria-hidden="true" />
            <span>帮助</span>
          </button>
        </div>
      </nav>
      {railOpen && (
        <button
          className="rail-backdrop"
          aria-label="收起任务栏"
          tabIndex={-1}
          onClick={closeRail}
        />
      )}
      <TaskRail
        projects={projects}
        creating={creating}
        open={railOpen}
        onClose={closeRail}
        onSelect={(job) => {
          const mode = taskMode(job);
          const target = mode === "unknown" ? defaultMode : mode;
          select(job, target === "roam" ? "roam" : "workspace");
        }}
        sampleActive={sampleActive}
        onOpenSample={onOpenSample}
      />
    </>
  );
}
