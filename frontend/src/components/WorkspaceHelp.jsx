import { useTranslation } from "react-i18next";
import { useState } from "react";
import DataManagement from "../settings/DataManagement.jsx";

export default function WorkspaceHelp() {
  const { t } = useTranslation();
  const shortcuts = [
    [t("help.wheel"), t("help.zoom")],
    [t("help.drag"), t("help.pan")],
    [t("help.arrows"), t("help.nudge")],
    [t("help.rotate"), t("help.snap")],
    ["Ctrl / ⌘＋Z", t("help.undo")],
    ["Ctrl / ⌘＋Shift＋Z", t("help.redo")],
    ["0", t("help.fit")],
  ];

  const [dataOpen, setDataOpen] = useState(false);
  return (
    <section className="settings-page help-page" aria-label={t("help.content")}>
      <header className="settings-heading">
        <h1>{t("help.title")}</h1>
      </header>
      <div className="settings-layout help-layout">
        <div className="help-guide">
          <section>
            <h2>{t("help.intro")}</h2>
            <ol>
              <li>{t("help.upload")}</li>
              <li>{t("help.review")}</li>
              <li>{t("help.edit")}</li>
              <li>{t("help.resume")}</li>
            </ol>
          </section>
          <section>
            <h2>{t("help.detail")}</h2>
            <dl>
              <dt>{t("help.floors")}</dt>
              <dd>{t("help.tiling")}</dd>
              <dt>{t("help.lighting")}</dt>
              <dd>{t("help.lightGroup")}</dd>
              <dt>{t("help.diy")}</dt>
              <dd>{t("help.group")}</dd>
              <dt>{t("help.ai")}</dt>
              <dd>{t("help.suggestions")}</dd>
              <dt>{t("help.preview")}</dt>
              <dd>{t("help.isolate")}</dd>
            </dl>
          </section>
          <section>
            <h2>{t("help.sync")}</h2>
            <p>{t("help.auto")}</p>
            <p>{t("help.update")}</p>
            <p>{t("help.conflict")}</p>
          </section>
        </div>
        <aside>
          <section>
            <h2>{t("help.keys")}</h2>
            <table>
              <tbody>
                {shortcuts.map(([key, action]) => (
                  <tr key={key}>
                    <th scope="row">{action}</th>
                    <td>
                      <kbd>{key}</kbd>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <details onToggle={(e) => setDataOpen(e.currentTarget.open)}>
            <summary>{t("help.backup")}</summary>
            <p>{t("help.transfer")}</p>
            {dataOpen && <DataManagement />}
          </details>
        </aside>
      </div>
    </section>
  );
}
