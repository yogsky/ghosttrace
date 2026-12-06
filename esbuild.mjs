// Bundles three separate targets:
//   dist/extension.js  – extension host (Node, CommonJS, `vscode` external)
//   dist/webview.js    – the UI that runs inside the webview (browser, IIFE)
//   dist/worker.js     – the tracing Web Worker; the host reads this file as text and
//                        the webview starts it from a Blob (webviews cannot load
//                        workers from vscode-resource URLs directly).
import { build, context } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";

const watch = process.argv.includes("--watch");
mkdirSync("dist", { recursive: true });

const common = { bundle: true, sourcemap: true, logLevel: "info", target: "es2022" };

const targets = [
  {
    ...common,
    entryPoints: ["src/extension.ts"],
    outfile: "dist/extension.js",
    platform: "node",
    format: "cjs",
    external: ["vscode"],
  },
  {
    ...common,
    entryPoints: ["src/webview/main.ts"],
    outfile: "dist/webview.js",
    platform: "browser",
    format: "iife",
  },
  {
    ...common,
    entryPoints: ["src/engine/javascript/worker.ts"],
    outfile: "dist/worker.js",
    platform: "browser",
    format: "iife",
    sourcemap: false, // the file is shipped to the webview as a string
  },
];

const copyStatic = () => copyFileSync("src/webview/styles.css", "dist/webview.css");

if (watch) {
  for (const t of targets) await (await context(t)).watch();
  copyStatic();
  console.log("watching…");
} else {
  await Promise.all(targets.map((t) => build(t)));
  copyStatic();
}
