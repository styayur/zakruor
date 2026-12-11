#!/usr/bin/env node
import { build } from "esbuild";
import { mkdirSync, chmodSync } from "node:fs";

mkdirSync("apps/cli/dist-bin", { recursive: true });
await build({
  entryPoints: ["apps/cli/src/cli.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: "apps/cli/dist-bin/zakruor.js",
  banner: { js: "#!/usr/bin/env node" },
  sourcemap: false,
  logLevel: "info",
});
try {
  chmodSync("apps/cli/dist-bin/zakruor.js", 0o755);
} catch {
  // Windows does not need a chmod bit.
}
