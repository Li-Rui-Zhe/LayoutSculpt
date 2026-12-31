import { i18n } from "../i18n/index.js";
import { Component } from "react";

export default class ErrorBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="empty-state app-recovery" role="alert">
        <h1>{i18n.t("utility.workspaceUnavailable")}</h1>
        <p>{i18n.t("utility.savedTasksAreStillOnThis")}</p>
        <button
          className="primary-button"
          onClick={() => window.location.reload()}
        >
          {i18n.t("utility.reopenWorkspace")}
        </button>
      </main>
    );
  }
}
