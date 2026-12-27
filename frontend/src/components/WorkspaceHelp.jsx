import { useState } from "react";
import DataManagement from "../settings/DataManagement.jsx";

const shortcuts = [
  ["滚轮", "缩放画布"],
  ["空格＋拖动", "平移平面图"],
  ["方向键", "微移选中对象"],
  ["Shift＋旋转", "按 15° 吸附"],
  ["Ctrl / ⌘＋Z", "撤销编辑"],
  ["Ctrl / ⌘＋Shift＋Z", "重做"],
  ["0", "适配平面图"],
];

export default function WorkspaceHelp() {
  const [dataOpen, setDataOpen] = useState(false);
  return (
    <section className="settings-page help-page" aria-label="操作指南内容">
      <header className="settings-heading">
        <h1>帮助</h1>
      </header>
      <div className="settings-layout help-layout">
        <div className="help-guide">
          <section>
            <h2>从户型图到设计成果</h2>
            <ol>
              <li>
                在「新建方案」中选择「自主 3D 模型」或「真实漫游」，上传户型图。
              </li>
              <li>
                要先检查墙体、房间和门窗，选择「先核对平面图」，再点击「开始识别户型」。
              </li>
              <li>
                在「3D
                设计」中调整布局、家具和材质，或在「真实漫游」中切换房间、查看白模和生成全景。
              </li>
              <li>下次打开「我的方案」即可继续编辑。</li>
            </ol>
          </section>
          <section>
            <h2>精细设计与复核</h2>
            <dl>
              <dt>地板</dt>
              <dd>
                选中房间地板，在「块材规格与拼缝」中设置砖板宽深、拼缝和美缝色。
              </dd>
              <dt>灯光</dt>
              <dd>
                选中灯具，在「灯光分组与批量设置」中控制同组、同房间或全部灯具。夜晚模式仅供预览，照度与施工尺寸请结合实际设计核对。
              </dd>
              <dt>家具 DIY</dt>
              <dd>在分组路径中用「/」建立层级，即可整体移动、旋转和缩放。</dd>
              <dt>AI 局部复核</dt>
              <dd>
                选中墙体或房间，查看依据与疑点后再应用建议。草稿改动后，旧建议无法覆盖新修改。
              </dd>
              <dt>三维预览</dt>
              <dd>选中房间后点击「只看此房间」，退出后恢复全屋及阴影。</dd>
            </dl>
          </section>
          <section>
            <h2>保存与同步</h2>
            <p>
              修改会自动保存到当前浏览器并同步到本机服务。外观试配需点击「保存墙面与地板到设计版本」写入模型。
            </p>
            <p>
              点击「生成最新三维效果」更新完整预览与导出成果。没有修改时可直接「查看三维效果」。
            </p>
            <p>
              多个页面修改不同字段时，系统会尝试合并并重置撤销基线。同一字段发生冲突时会暂停同步，请先备份草稿，再读取最新版本。
            </p>
          </section>
        </div>
        <aside>
          <section>
            <h2>画布快捷操作</h2>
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
            <summary>本机数据与备份</summary>
            <p>跨设备迁移时，请在原设备导出成果 ZIP，再在新设备导入。</p>
            {dataOpen && <DataManagement />}
          </details>
        </aside>
      </div>
    </section>
  );
}
