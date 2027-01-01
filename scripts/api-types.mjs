import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@hey-api/openapi-ts";
import { findPython } from "./python.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const temp = await mkdtemp(path.join(tmpdir(), "layoutsculpt-schema-"));
try {
  const schema = spawnSync(
    findPython(root),
    [
      "-c",
      `
import json
from backend.app.main import create_app
print(json.dumps(create_app().openapi(), sort_keys=True))
`,
    ],
    {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, STUDIO_DATA_DIR: temp, PYTHONUTF8: "1" },
    },
  );
  if (schema.status !== 0) throw schema.error ?? new Error(schema.stderr);
  await createClient({
    input: JSON.parse(schema.stdout),
    output: path.join(root, "frontend/src/generated"),
    plugins: ["@hey-api/typescript"],
  });
} finally {
  await rm(temp, { recursive: true, force: true });
}
