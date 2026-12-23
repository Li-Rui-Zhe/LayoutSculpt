import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileUp,
  RefreshCw,
  ScanLine,
} from "lucide-react";
import { api } from "../api.js";
import "./layoutLensPanel.css";

const progress = {
  check: "正在检查模型和运行环境…",
  install: "正在准备模型和运行环境…",
  import: "正在校验文件并准备运行环境…",
};

export default function LayoutLensPanel({ settings, lastStatus }) {
  const [state, setState] = useState(null);
  const [operation, setOperation] = useState("check");
  const [error, setError] = useState("");
  const input = useRef(null);
  const request = useRef(null);

  async function run(action, file) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setOperation(action);
    setError("");
    try {
      const options = { signal: controller.signal, timeoutMs: 40000 };
      let path = "/ai/layoutlens";
      if (action !== "check") {
        path += "/" + action;
        options.method = "POST";
        options.timeoutMs = 540000;
        if (file) {
          options.body = new FormData();
          options.body.append("file", file);
        }
      }
      const result = await api(path, options);
      if (!controller.signal.aborted) setState(result);
    } catch (e) {
      if (!controller.signal.aborted) setError(e.message);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setOperation("");
      }
    }
  }

  useEffect(() => {
    void run("check");
  }, [settings]);
  useEffect(() => {
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, []);
  useEffect(() => {
    if (state?.status !== "busy" || error || operation) return;
    const timer = setTimeout(() => run("check"), 1500);
    return () => clearTimeout(timer);
  }, [state, error, operation]);

  function selectModel(event) {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    if (file.size !== state.size) {
      setError(
        `文件大小不符，请选择 ${state.version} 的完整 LayoutLens.onnx 文件。`,
      );
      return;
    }
    void run("import", file);
  }

  const status = state?.status;
  const ready = status === "ready";
  const busy = !!operation || (status === "busy" && !error);
  const needsModel =
    state?.download_url &&
    !ready &&
    !["runtime", "python", "busy"].includes(status);
  const canInstall =
    state?.auto_install && (needsModel || status === "runtime");
  const retryDownload =
    status === "missing" &&
    state.auto_install &&
    ["network", "download"].includes(lastStatus);
  const firstDownload = status === "missing" && !retryDownload;
  const size = state && (state.size / 1024 / 1024).toFixed(1);
  const actionLabel =
    status === "runtime"
      ? "安装运行依赖"
      : firstDownload
        ? "下载并安装"
        : "重试下载";
  const warning = !busy && (error || (!ready && !firstDownload));
  let message = state?.message;
  if (ready) message = "已就绪 · 精细识别时自动使用";
  if (retryDownload)
    message = "上次下载失败，可能是网络或代理连接异常，请检查后重试。";
  if (firstDownload) {
    message = state.auto_install ? "首次精细识别时自动下载" : "待安装";
  }

  return (
    <section
      className="lens-panel"
      aria-label="LayoutLens 本地户型辅助"
      aria-busy={busy}
      data-priority={
        lastStatus &&
        !["checking", "disabled", "inconclusive"].includes(lastStatus)
      }
    >
      <header>
        <span className="lens-icon">
          <ScanLine size={21} aria-hidden="true" />
        </span>
        <div>
          <h2>
            LayoutLens
            {state && <span>{state.version || "自定义模型"}</span>}
          </h2>
          <p>在本机辅助识别墙体、门和窗</p>
        </div>
      </header>
      <div className="lens-status-row">
        <div role="status" className="lens-state" data-warning={!!warning}>
          {warning && <AlertCircle size={16} aria-hidden="true" />}
          {ready && !busy && !error && (
            <CheckCircle2 size={16} aria-hidden="true" />
          )}
          <span>{error || progress[operation] || message}</span>
        </div>
        {canInstall && (
          <button
            className="primary-button"
            type="button"
            disabled={busy}
            onClick={() => run("install")}
          >
            {firstDownload ? <Download size={15} /> : <RefreshCw size={15} />}
            {actionLabel}
          </button>
        )}
        {!busy && error && (
          <button
            className="ai-text-button"
            type="button"
            onClick={() => run("check")}
          >
            <RefreshCw size={14} /> 重新检查
          </button>
        )}
      </div>
      {state && !ready && !state.auto_install && (
        <p className="lens-offline">
          自动安装已关闭。手动准备好模型和运行依赖后，点击「刷新状态」。
        </p>
      )}
      {needsModel && (
        <div className="lens-manual">
          <p>
            手动安装 <span>LayoutLens.onnx · {size} MiB</span>
          </p>
          <div>
            <a href={state.download_url} target="_blank" rel="noreferrer">
              GitHub 下载 <ExternalLink size={14} />
            </a>
            <input
              ref={input}
              hidden
              type="file"
              accept=".onnx"
              onChange={selectModel}
            />
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => input.current.click()}
            >
              <FileUp size={15} /> 导入文件
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
