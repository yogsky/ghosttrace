import * as vscode from "vscode";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { analyzeCode, listTopLevelFunctions } from "@/engine/analyzer";
import { transformCode } from "@/engine/transformer";
import type { AnalysisResult } from "@/engine/types";
import { formatArg, formatArgs, parseArgument } from "./args";
import { inferParamHints, type ParamHint } from "./infer";
import type { HostToWebview, RunRequest, SettingsMessage, WebviewToHost } from "./messages";

const SUPPORTED_LANGUAGES = new Set([
  "javascript",
  "typescript",
  "javascriptreact",
  "typescriptreact",
]);

interface Prepared {
  funcName: string;
  /** Parameters the user must supply (empty when the function takes none or the file calls it itself). */
  params: string[];
  title: string;
  workerSource: string;
  transformedCode: string;
  analysis: AnalysisResult;
  originalLineCount: number;
  sourceLines: string[];
  hints: ParamHint[];
  limits: RunRequest["limits"];
}

/** The code the open panel is currently showing, so we can map steps back to editor lines. */
interface Target {
  uri: vscode.Uri;
  /** 0-based editor line where the visualized code starts (0 for a whole file). */
  baseLine: number;
}

let panel: vscode.WebviewPanel | undefined;
let webviewReady = false;
let pendingMessage: HostToWebview | undefined;
let target: Target | undefined;
/** The analyzed + instrumented code for the open panel, waiting for (or reused with) arguments. */
let prepared: Prepared | undefined;
/** The last traced function and the argument texts submitted for it; survives edits so "Re-run" works. */
let lastRun: { uri: vscode.Uri; funcName: string; values?: string[] } | undefined;

interface TraceOptions {
  /** Trace this function of this document (CodeLens, re-run) instead of using the active editor's cursor. */
  uri?: vscode.Uri;
  funcName?: string;
  /** Argument texts to run with right away; falls back to the form when they do not parse. */
  values?: string[];
  /** No warning toasts (used by re-run on save). */
  quiet?: boolean;
}

/** Highlights the executing line (and shows the ghost in the gutter, per the `icon` setting). Recreated when settings change. */
let lineDecoration: vscode.TextEditorDecorationType;
/** Faded text at the end of the executing line: the variables it uses. */
let inlineDecoration: vscode.TextEditorDecorationType;

function readSettings(): SettingsMessage {
  const config = vscode.workspace.getConfiguration("ghosttrace");
  return {
    type: "settings",
    inlineValues: config.get<"off" | "currentLine">("inlineValues", "off"),
    inlineMaxLength: config.get<number>("inlineValues.maxLength", 60),
    icon: config.get<"full" | "gutterOnly" | "off">("icon", "full"),
    animations: config.get<"auto" | "off">("animations", "auto"),
    speed: config.get<number>("playback.speed", 1),
  };
}

function createDecorations(context: vscode.ExtensionContext): void {
  lineDecoration?.dispose();
  inlineDecoration?.dispose();
  const showGhost = readSettings().icon !== "off";
  lineDecoration = vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    backgroundColor: new vscode.ThemeColor("editor.findMatchHighlightBackground"),
    overviewRulerColor: new vscode.ThemeColor("editorOverviewRuler.findMatchForeground"),
    overviewRulerLane: vscode.OverviewRulerLane.Center,
    ...(showGhost
      ? { gutterIconPath: vscode.Uri.file(context.asAbsolutePath("media/ghost.svg")), gutterIconSize: "contain" }
      : {}),
  });
  inlineDecoration = vscode.window.createTextEditorDecorationType({
    after: {
      color: new vscode.ThemeColor("editorInlayHint.foreground"),
      backgroundColor: new vscode.ThemeColor("editorInlayHint.background"),
      fontStyle: "italic",
      margin: "0 0 0 2em",
    },
  });
}

export function activate(context: vscode.ExtensionContext): void {
  createDecorations(context);
  context.subscriptions.push(
    { dispose: () => { lineDecoration.dispose(); inlineDecoration.dispose(); } },
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration("ghosttrace")) return;
      createDecorations(context);
      lensProvider.refresh();
      post(readSettings()); // the panel re-reports its line, which redraws the new decorations
    }),
    vscode.commands.registerCommand("ghosttrace.trace", (uri?: unknown, funcName?: unknown) =>
      // CodeLens passes (uri, functionName); the editor context menu passes just a uri, which is ignored.
      visualize(context, uri instanceof vscode.Uri && typeof funcName === "string" ? { uri, funcName } : {}),
    ),
    vscode.commands.registerCommand("ghosttrace.runToCursor", runToCursor),
    vscode.languages.registerCodeLensProvider(
      [...SUPPORTED_LANGUAGES].map((language) => ({ language })),
      lensProvider,
    ),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (!panel || !lastRun || doc.uri.toString() !== lastRun.uri.toString()) return;
      if (!vscode.workspace.getConfiguration("ghosttrace").get<boolean>("rerunOnSave", false)) return;
      void rerun(context, true);
    }),
    // Editing the visualized document shifts lines, so highlights would point at the wrong code.
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (target && e.document.uri.toString() === target.uri.toString() && e.contentChanges.length > 0) {
        clearHighlight();
        target = undefined;
        prepared = undefined;
        post({ type: "stale" });
      }
    }),
  );
}

export function deactivate(): void {
  clearHighlight();
}

async function visualize(context: vscode.ExtensionContext, opts: TraceOptions = {}): Promise<void> {
  const warn = (message: string): void => {
    if (!opts.quiet) void vscode.window.showWarningMessage(message);
  };

  let document: vscode.TextDocument;
  let selection: vscode.Selection | undefined;
  if (opts.uri) {
    document = await vscode.workspace.openTextDocument(opts.uri);
  } else {
    // When the webview has focus there is no activeTextEditor, so fall back to a visible one.
    const editor =
      vscode.window.activeTextEditor ??
      vscode.window.visibleTextEditors.find((e) => SUPPORTED_LANGUAGES.has(e.document.languageId));
    if (!editor) {
      warn("Ghosttrace: open a JavaScript or TypeScript file first (or select a function in one).");
      return;
    }
    document = editor.document;
    selection = editor.selection;
  }

  if (!SUPPORTED_LANGUAGES.has(document.languageId)) {
    warn("Ghosttrace: open a JavaScript or TypeScript file first (or select a function in one).");
    return;
  }

  const { code, baseLine, entryName } = pickTarget(document, selection, opts.funcName);

  let analysis: AnalysisResult;
  let transformedCode: string;
  try {
    const analyzed = analyzeCode(code, entryName);
    analysis = analyzed.analysis;
    transformedCode = transformCode(analyzed.strippedCode, analysis);
  } catch (e) {
    if (!opts.quiet) void vscode.window.showErrorMessage(`Ghosttrace: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }

  const funcName = analysis.userTopLevelFuncName;
  if (!funcName) {
    warn(
      "Ghosttrace: no function found to trace. Put the cursor inside a top-level function, or select the whole function (needed when the file has imports).",
    );
    return;
  }

  // Arguments are entered in the panel itself. Nothing to ask when the function takes no
  // parameters, or when the file already calls it (the engine then just runs the script).
  const params = analysis.entryParamNames.length > 0 && !analysis.hasTopLevelCall ? analysis.entryParamNames : [];

  let workerSource: string;
  try {
    workerSource = readFileSync(vscode.Uri.joinPath(context.extensionUri, "dist", "worker.js").fsPath, "utf8");
  } catch {
    void vscode.window.showErrorMessage("Ghosttrace: dist/worker.js is missing. Run `npm run build` first.");
    return;
  }

  const config = vscode.workspace.getConfiguration("ghosttrace");
  prepared = {
    funcName,
    params,
    title: `${funcName}(${analysis.entryParamNames.join(", ")})`,
    workerSource,
    transformedCode,
    analysis,
    originalLineCount: code.split("\n").length,
    sourceLines: code.split("\n"),
    hints: inferParamHints(code, funcName, params),
    limits: {
      timeoutMs: config.get<number>("timeoutMs", 5000),
      maxCalls: 1000,
      maxLoopIterations: config.get<number>("maxLoopIterations", 100000),
      maxSteps: config.get<number>("maxSteps", 10000),
    },
  };

  target = { uri: document.uri, baseLine };
  lastRun = { uri: document.uri, funcName };
  const created = ensurePanel(context);
  if (panel) panel.title = `Ghosttrace: ${funcName}`;

  // Re-runs reuse the argument texts of the previous run when they still parse.
  const reused = opts.values && opts.values.length === params.length ? parseAll(opts.values) : undefined;
  if (reused) {
    lastRun.values = opts.values;
    await rememberArgs(context, prepared, opts.values!);
  }

  const message: HostToWebview = reused
    ? buildRun(prepared, reused.args)
    : params.length > 0
      ? {
          type: "setup",
          title: prepared.title,
          params: params.map((name, i) => ({
            name,
            value: context.workspaceState.get<string>(memoKey(funcName, name)) ?? "",
            typeHint: prepared!.hints[i]?.typeHint,
            example: prepared!.hints[i]?.example,
          })),
        }
      : buildRun(prepared, []);
  // A freshly created webview must load before it can receive messages; it announces itself with "ready".
  if (created || !webviewReady) pendingMessage = message;
  else post(message);
}

function buildRun(p: Prepared, args: unknown[]): RunRequest {
  return {
    type: "run",
    workerSource: p.workerSource,
    transformedCode: p.transformedCode,
    analysis: p.analysis,
    args,
    title: p.title,
    argsText: formatArgs(args),
    argPills: p.params.map((name, i) => ({ name, text: i < args.length ? formatArg(args[i]) : "" })).filter((a) => a.text !== ""),
    sourceLines: p.sourceLines,
    canEditArgs: p.params.length > 0,
    originalLineCount: p.originalLineCount,
    limits: p.limits,
  };
}

const memoKey = (funcName: string, param: string): string => `ghosttrace.arg:${funcName}:${param}`;

/** Parses every argument text; undefined if any one is invalid. */
function parseAll(values: string[]): { args: unknown[]; errors: (string | null)[] } | undefined {
  const parsed = values.map((v) => parseArgument(v));
  if (parsed.some((r) => !r.ok)) return undefined;
  return { args: parsed.map((r) => (r.ok ? r.value : undefined)), errors: parsed.map(() => null) };
}

async function rememberArgs(context: vscode.ExtensionContext, p: Prepared, values: string[]): Promise<void> {
  await Promise.all(p.params.map((name, i) => context.workspaceState.update(memoKey(p.funcName, name), values[i])));
}

/** The panel's form was submitted: validate every field, then run (or report what is wrong). */
async function handleSubmit(context: vscode.ExtensionContext, values: string[]): Promise<void> {
  const p = prepared;
  if (!p) {
    post({ type: "stale" }); // the code changed since the form was shown
    return;
  }

  const parsed = p.params.map((_, i) => parseArgument(values[i] ?? ""));
  const errors = parsed.map((r) => (r.ok ? null : r.error));
  if (errors.some((e) => e !== null)) {
    post({ type: "argErrors", errors });
    return;
  }

  await rememberArgs(context, p, values);
  if (lastRun) lastRun.values = values;
  post(buildRun(p, parsed.map((r) => (r.ok ? r.value : undefined))));
}

/** Traces the last function again against the current text of its file, with the same arguments. */
async function rerun(context: vscode.ExtensionContext, quiet = false): Promise<void> {
  if (!lastRun) return;
  await visualize(context, { uri: lastRun.uri, funcName: lastRun.funcName, values: lastRun.values, quiet });
}

/** Jumps the open trace to the next step that executes the line under the editor cursor. */
function runToCursor(): void {
  const editor = vscode.window.activeTextEditor;
  if (!panel || !target || !editor || editor.document.uri.toString() !== target.uri.toString()) {
    void vscode.window.showInformationMessage("Ghosttrace: trace a function first, then put the cursor on a line of it.");
    return;
  }
  post({ type: "runToLine", line: editor.selection.active.line - target.baseLine + 1 });
}

/** One "Trace" lens above every top-level function. */
class GhosttraceLensProvider implements vscode.CodeLensProvider {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.changed.event;

  refresh(): void {
    this.changed.fire();
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (!vscode.workspace.getConfiguration("ghosttrace").get<boolean>("codeLens", false)) return [];
    // Parsing a huge file on every keystroke is not worth a lens.
    if (document.getText().length > 400_000) return [];
    return listTopLevelFunctions(document.getText())
      .slice(0, 200)
      .map(
        (fn) =>
          new vscode.CodeLens(new vscode.Range(fn.startLine - 1, 0, fn.startLine - 1, 0), {
            title: "👻 Trace",
            tooltip: `Step through ${fn.name}() with Ghosttrace`,
            command: "ghosttrace.trace",
            arguments: [document.uri, fn.name],
          }),
      );
  }
}
const lensProvider = new GhosttraceLensProvider();

/**
 * Decides what to trace. The whole file is analyzed so helpers and constants stay in scope, and the
 * cursor or selection only chooses which top-level function is the entry point: either a selection
 * that is exactly a function name (e.g. right-clicking the name) or the function the cursor is inside.
 * If the file cannot be analyzed as a whole (for example it has `import`s), a non-empty selection is
 * traced on its own instead.
 */
function pickTarget(
  document: vscode.TextDocument,
  selection: vscode.Selection | undefined,
  entry?: string,
): { code: string; baseLine: number; entryName?: string } {
  const full = document.getText();
  const functions = listTopLevelFunctions(full);
  if (entry) return { code: full, baseLine: 0, entryName: functions.some((f) => f.name === entry) ? entry : undefined };

  const selected = selection ? document.getText(selection).trim() : "";
  if (selection && functions.length === 0 && selected) {
    return { code: document.getText(selection), baseLine: selection.start.line };
  }

  const cursorLine = (selection?.start.line ?? 0) + 1; // analyzer lines are 1-based
  const named = functions.find((f) => f.name === selected);
  const enclosing = functions.find((f) => cursorLine >= f.startLine && cursorLine <= f.endLine);
  return { code: full, baseLine: 0, entryName: (named ?? enclosing)?.name };
}

/** Returns true when a new panel was created. */
function ensurePanel(context: vscode.ExtensionContext): boolean {
  if (panel) {
    panel.reveal(vscode.ViewColumn.Beside, true);
    return false;
  }

  webviewReady = false;
  panel = vscode.window.createWebviewPanel(
    "ghosttrace",
    "Ghosttrace",
    { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "dist")],
    },
  );
  panel.webview.html = renderHtml(panel.webview, context.extensionUri);

  panel.webview.onDidReceiveMessage(
    (msg: WebviewToHost) => {
      switch (msg.type) {
        case "ready":
          webviewReady = true;
          post(readSettings());
          if (pendingMessage) {
            post(pendingMessage);
            pendingMessage = undefined;
          }
          break;
        case "submit":
          void handleSubmit(context, msg.values);
          break;
        case "rerun":
          void rerun(context);
          break;
        case "line":
          highlightLine(msg.line, msg.inline);
          break;
      }
    },
    undefined,
    context.subscriptions,
  );

  panel.onDidDispose(
    () => {
      panel = undefined;
      webviewReady = false;
      pendingMessage = undefined;
      target = undefined;
      prepared = undefined;
      lastRun = undefined;
      clearHighlight();
    },
    undefined,
    context.subscriptions,
  );
  return true;
}

function post(message: HostToWebview): void {
  void panel?.webview.postMessage(message);
}

function highlightLine(line: number | null, inline?: string): void {
  if (!target) return;
  for (const editor of vscode.window.visibleTextEditors) {
    if (editor.document.uri.toString() !== target.uri.toString()) continue;

    const index = line === null ? -1 : target.baseLine + line - 1;
    if (index < 0 || index >= editor.document.lineCount) {
      editor.setDecorations(lineDecoration, []);
      editor.setDecorations(inlineDecoration, []);
      continue;
    }
    const range = editor.document.lineAt(index).range;
    editor.setDecorations(lineDecoration, [range]);
    const end = range.end;
    editor.setDecorations(
      inlineDecoration,
      inline ? [{ range: new vscode.Range(end, end), renderOptions: { after: { contentText: `// ${inline}` } } }] : [],
    );
    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }
}

function clearHighlight(): void {
  for (const editor of vscode.window.visibleTextEditors) {
    editor.setDecorations(lineDecoration, []);
    editor.setDecorations(inlineDecoration, []);
  }
}

function renderHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const nonce = randomBytes(16).toString("base64");
  const script = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, "dist", "webview.js"));
  const style = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, "dist", "webview.css"));
  // 'unsafe-eval' is required because the tracing worker (started from a Blob, so it inherits
  // this policy) runs the instrumented user code with `new Function`. The worker has fetch,
  // XHR, WebSocket and importScripts removed, and the UI below never uses innerHTML.
  const csp = [
    "default-src 'none'",
    `style-src ${webview.cspSource}`,
    `script-src 'nonce-${nonce}' 'unsafe-eval'`,
    "worker-src blob:",
  ].join("; ");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${style}">
  <title>Ghosttrace</title>
</head>
<body>
  <div id="app"></div>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}
