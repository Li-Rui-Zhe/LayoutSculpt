[LayoutSculpt](../README.md) / [Documentation](README.en.md) · [简体中文](ai-connections.md)

# AI settings

Open [AI settings](http://127.0.0.1:8000/#ai) below **Library**. Both providers use the same structured design tools. The local workspace saves jobs, handles assets and builds 3D models even when DeepSeek handles inference. Photorealistic panoramas require a separate image generation capability.

If the workspace is disconnected, start the local service and recheck the connection. On Windows you can double-click **启动工作台.cmd**. The check preserves edits, leaves the provider selection in place and runs independently of Codex. A saved provider and a reachable local workspace are two different checks.

![Example connection with a saved model and a masked key](images/ai-connections-poster.webp)

## Connect and choose a model

1. For **DeepSeek API**, paste a key from the official console and choose **Connect and use DeepSeek API**. The workspace checks the connection, selects a model and saves a successful configuration in one step.
2. For **Codex**, connect an installed CLI or prepare a project-managed environment and sign in on the official page. Selecting the card lets you inspect the options before saving.
3. Check the provider, default model and masked key indicator at the top. Choose a different model and select **Save and use** to change the default for new jobs. You can override provider, model and reasoning effort on individual forms.

New installations show DeepSeek first. Returning users see the saved provider. Direct API connections use `https://api.deepseek.com`. Saving validates the model and updates settings atomically. A failed check preserves the last working settings. If another window changed the configuration or the network dropped during a save, reload the saved state before retrying. **Refresh models** only reads the catalog.

The workspace reads model IDs, image support, reasoning levels and output limits from the provider's model catalog. An unavailable saved model stays visible for review. If the default only accepts text, the floor plan form looks for a vision model from that provider. Undeclared image support is treated as unavailable. Checking the catalog does not spend a generation request or establish the account's available balance.

## Which jobs need vision?

| Task | Model capability |
| --- | --- |
| Floor plan recognition, structure review and local review in the editor | Image input |
| Furniture DIY | Text for descriptions, image input for reference photos |
| Wall and floor finishes | Text for the material recipe. The workspace bakes and validates textures locally. |

Detailed recognition with DeepSeek uses local segmentation and the original image to estimate horizontal and vertical solid wall centerlines and opening boxes. The app adjusts confident matches along with connected endpoints, outlines and room edges. It retains the previous geometry where evidence conflicts or an adjustment breaks access. Independent review reads the image separately. If the local model or reliable wall evidence is unavailable, the job continues with AI recognition. Inspect slanted walls, recesses and openings in the overlay. [Set up LayoutLens](getting-started.en.md#local-wall-door-and-window-recognition)

Stored IDs use `deepseek::model-id` for direct API jobs. Older unprefixed jobs continue with Codex. Both routes use the same Pydantic checks, geometry validation, structure confirmation, versions and GLB builder. The app consumes structured data from models and never executes generated code.

## Credentials and data

Connection records live in `ai/connections.json` under the data directory. Windows uses the current user's DPAPI. Other platforms use Fernet with a local master key file restricted to mode `0600`. A different Windows account needs its own key entry. Keep the data directory and credential files private.

The settings response disables caching and returns the provider, model and masked key status. Short keys are fully hidden. The browser clears the password box after saving and keeps keys out of browser storage, URLs and drafts. Leave it empty to keep an existing key. A replacement must pass validation. Removing the key in key management switches the default to Codex. Requests already in progress use the connection captured at startup. Subsequent DeepSeek jobs need a new connection.

DeepSeek receives the design instructions, required structure and necessary images. The local Codex CLI uses its configured inference service, which may also send data off the machine.

## Codex environments

**Use an existing CLI.** Initial discovery checks for the executable. Connecting checks the app-server protocol and model catalog. Shared mode uses the local login and configuration. Older managed installations using shared settings retain that choice.

**Use a separate installation.** The managed package is stored in `data/runtime/packages/codex/`. The project sets `CODEX_HOME` to `data/runtime/codex-home/` only for its child process. It clears inherited Codex and OpenAI authentication and configuration overrides while retaining system and proxy settings. The standalone CLI uses file credentials under a Windows user ACL or a directory with mode `0700` on other platforms. Sign in separately the first time. The environment isolates configuration and still runs under the current OS account.

**Sign in.** The CLI starts `account/login/start`. Finish authorization in the official browser window. The workspace matches the completion event, checks the connection and saves it. Login links stay in memory and expire after ten minutes of waiting. You can cancel earlier.

### Update and recover

Open the environment and recovery section to check versions, reconnect, install a private copy, roll back or restore the local CLI.

- An explicit update downloads the official npm platform package, checks its digest and extracts it within size limits. The installer skips remote install scripts.
- Existing jobs can finish while the candidate is validated with temporary settings. Cancel during download or while waiting for idle. Switching briefly blocks new Codex jobs. The setup budget is 15 minutes.
- A failed switch restores the previous CLI choice. Rollback restores its configuration mode and preserves current login tokens. Complete active Codex jobs before switching accounts or environments.
- Closing the page leaves setup or login running. Reopen to see progress. After a service restart, retry interrupted installs or restart login. A newly installed CLI may still require sign-in.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| Invalid or expired key | Enter a valid key and connect again. |
| Insufficient credit or rate limit | Check the account or retry later. The workspace stays with the selected provider. |
| No image model | Use a vision-capable model for plans or reference photos. Text-only DIY still works. |
| Timeout | Check the network and local proxy, then resume from completed stages. |
| Settings changed elsewhere | Reload settings before saving. |
| Unreadable local connection | Re-enter the key or use Codex. |

Explicit process proxy settings take priority. On Windows, the direct API can inherit the system manual HTTPS proxy. The workspace leaves system proxy and global CLI settings under your control.

## Verification

[Connection tests](../backend/tests/test_ai_connections.py) use controlled HTTP responses to check requests, encryption, save conflicts, provider isolation, capabilities, cancellation and design flows. [Installer tests](../backend/tests/test_codex_installer.py) cover package selection, verification, extraction, cancellation, active jobs, rollback and restarts. Windows and macOS x64 and ARM64 packages are supported by the installer. Verify actual account access, network and credits in **AI settings**.

[Model catalog](https://api-docs.deepseek.com/api/list-models/) · [Vision](https://api-docs.deepseek.com/guides/vision/) · [JSON output](https://api-docs.deepseek.com/guides/json_mode/) · [Reasoning](https://api-docs.deepseek.com/guides/thinking_mode/)
