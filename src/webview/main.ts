import type { Frame, Step, TreeNode } from "@/algorithm/types";
import type {
  JsWorkerInboundMessage,
  JsWorkerOutboundMessage,
} from "@/engine/javascript/worker-types";
import type { ArgErrors, HostToWebview, RunRequest, RunToLine, SettingsMessage, SetupParam, SetupRequest, WebviewToHost } from "../messages";
import { ghost, type Mood } from "./ghost";
import { inlineItems } from "./inline";

declare function acquireVsCodeApi(): { postMessage(message: WebviewToHost): void };
const vscode = acquireVsCodeApi();

const ENTRY_FUNC_NAME = "__entry__";
const SPEEDS = [0.5, 1, 2, 4] as const;
const BASE_STEP_DELAY_MS = 600;

// ── tiny DOM helper (always textContent, never innerHTML) ──────────────────

type Child = Node | string | null | undefined | false;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return el;
}

// ── state ──────────────────────────────────────────────────────────────────

interface RunState {
  title: string;
  argsText: string;
  argPills: { name: string; text: string }[];
  sourceLines: string[];
  steps: Step[];
  /** Call tree for recursive functions. */
  tree: TreeNode;
  /** Index of the first step at which each tree node is active or on the call path. */
  firstSeen: Map<string, number>;
  /** Number of nodes shown in the tree view; the Tree tab is offered when there is more than one. */
  treeSize: number;
  finalReturnValue: unknown;
  consoleLogs: Array<{ text: string; stepIdx: number }>;
}

let run: RunState | null = null;
let status: { kind: "idle" | "running" | "error"; message?: string } = { kind: "idle" };
let index = 0;
let playing = false;
let speed: (typeof SPEEDS)[number] = 1;
let timer: number | undefined;
let stale = false;
let view: "frames" | "tree" = "frames";
/** A short message under the header (e.g. "line never runs"); cleared by the next navigation. */
let notice: string | null = null;
let activeWorker: Worker | undefined;
let activeWorkerUrl: string | undefined;

/** Argument form. `form` is non-null while the form is on screen; `lastSetup` survives runs so "Edit arguments" works. */
interface FormState {
  title: string;
  params: SetupParam[];
  errors: (string | null)[];
}
let form: FormState | null = null;
let lastSetup: FormState | null = null;
let focusFirstError = false;

const app = document.getElementById("app") as HTMLElement;

// ── running the worker ─────────────────────────────────────────────────────

let canEditArgs = false;
/** User settings from the extension host (defaults until the first `settings` message arrives). */
let settings: SettingsMessage = { type: "settings", inlineValues: "off", inlineMaxLength: 60, icon: "full", animations: "auto", speed: 1 };
/** Set when the next render follows a user/auto step, so only that render plays transitions. */
let animateNext = false;

function stopWorker(): void {
  activeWorker?.terminate();
  activeWorker = undefined;
  if (activeWorkerUrl) URL.revokeObjectURL(activeWorkerUrl);
  activeWorkerUrl = undefined;
}

function startRun(req: RunRequest): void {
  stopWorker();
  pause();
  stale = false;
  form = null;
  canEditArgs = req.canEditArgs;
  status = { kind: "running" };
  run = null;
  render();

  const url = URL.createObjectURL(new Blob([req.workerSource], { type: "text/javascript" }));
  activeWorkerUrl = url;
  const worker = new Worker(url);
  activeWorker = worker;

  const fail = (message: string): void => {
    stopWorker();
    status = { kind: "error", message };
    render();
  };

  const timeout = window.setTimeout(
    () => fail(`Execution timed out after ${req.limits.timeoutMs / 1000} seconds.`),
    req.limits.timeoutMs,
  );

  worker.onmessage = (e: MessageEvent<JsWorkerOutboundMessage>) => {
    window.clearTimeout(timeout);
    const response = e.data;
    stopWorker();
    if (response.type === "error") {
      status = { kind: "error", message: response.message };
      render();
      return;
    }
    run = {
      title: req.title,
      argsText: req.argsText,
      argPills: req.argPills,
      sourceLines: req.sourceLines,
      steps: response.result.steps,
      ...treeInfo(response.result.steps, response.result.tree),
      finalReturnValue: response.finalReturnValue,
      consoleLogs: response.consoleLogs ?? [],
    };
    status = { kind: "idle" };
    index = 0;
    animateNext = true;
    render();
    reportLine();
  };

  worker.onerror = (e) => {
    window.clearTimeout(timeout);
    fail(e.message || "An unknown execution error occurred.");
  };

  const message: JsWorkerInboundMessage = {
    transformedCode: req.transformedCode,
    entryFuncName: req.analysis.entryFuncName,
    hasRecursion: req.analysis.hasRecursion,
    recursiveFuncName: req.analysis.recursiveFuncName,
    recursiveParamNames: req.analysis.recursiveParamNames,
    args: req.args,
    maxCalls: req.limits.maxCalls,
    maxLoopIterations: req.limits.maxLoopIterations,
    maxSteps: req.limits.maxSteps,
    lineOffset: req.analysis.lineOffset,
    userTopLevelFuncName: req.analysis.userTopLevelFuncName,
    entryOwnVarNames: req.analysis.entryOwnVarNames,
    originalLineCount: req.originalLineCount,
  };
  worker.postMessage(message);
}

// ── player ─────────────────────────────────────────────────────────────────

function lastIndex(): number {
  return run ? Math.max(0, run.steps.length - 1) : 0;
}

function goTo(next: number): void {
  if (!run) return;
  notice = null;
  const before = index;
  index = Math.max(0, Math.min(next, lastIndex()));
  if (index >= lastIndex()) pause();
  animateNext = index !== before;
  render();
  reportLine();
}

/** Step over: continue until execution is back at this call depth (or shallower). */
function stepOver(): void {
  if (!run) return;
  const depth = run.steps[index].frames.length;
  for (let j = index + 1; j < run.steps.length; j++) {
    if (run.steps[j].frames.length <= depth) return goTo(j);
  }
  goTo(lastIndex());
}

/** Step out: continue until the current function has returned to its caller. */
function stepOut(): void {
  if (!run) return;
  const depth = run.steps[index].frames.length;
  for (let j = index + 1; j < run.steps.length; j++) {
    if (run.steps[j].frames.length < depth) return goTo(j);
  }
  goTo(lastIndex());
}

/** Jump to the next step on `line`, wrapping around to the start of the run. */
function runToLine(msg: RunToLine): void {
  if (!run) return;
  pause();
  const n = run.steps.length;
  for (let k = 1; k <= n; k++) {
    const j = (index + k) % n;
    if (run.steps[j].codeLine === msg.line) return goTo(j);
  }
  notice = `Line ${msg.line} never runs with these arguments.`;
  render();
}

function reportLine(): void {
  const step = run?.steps[index];
  if (!run || !step) {
    vscode.postMessage({ type: "line", line: null });
    return;
  }
  let inline: string | undefined;
  if (settings.inlineValues === "currentLine") {
    const items = inlineItems(step, index > 0 ? run.steps[index - 1] : undefined, run.sourceLines[step.codeLine - 1], settings.inlineMaxLength);
    if (items.length > 0) inline = items.map((i) => i.text).join("   ");
  }
  vscode.postMessage({ type: "line", line: step.codeLine, inline });
}

function applySettings(next: SettingsMessage): void {
  settings = next;
  document.body.classList.toggle("no-motion", next.animations === "off");
  if ((SPEEDS as readonly number[]).includes(next.speed)) speed = next.speed as (typeof SPEEDS)[number];
  if (playing) schedule();
  render();
  reportLine();
}

function play(): void {
  if (!run || run.steps.length === 0) return;
  if (index >= lastIndex()) index = 0;
  playing = true;
  schedule();
  render();
  reportLine();
}

function pause(): void {
  playing = false;
  if (timer !== undefined) window.clearTimeout(timer);
  timer = undefined;
}

function schedule(): void {
  if (timer !== undefined) window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (!playing) return;
    goTo(index + 1);
    if (playing) schedule();
  }, BASE_STEP_DELAY_MS / speed);
}

// ── call tree ──────────────────────────────────────────────────────────────

const MAX_TREE_ROWS = 400;

/** The tree to draw: the root is a wrapper for the entry call, so a lone child stands in for it. */
function treeTop(tree: TreeNode): TreeNode {
  return tree.children.length === 1 ? tree.children[0] : tree;
}

function treeInfo(steps: Step[], tree: TreeNode): { tree: TreeNode; firstSeen: Map<string, number>; treeSize: number } {
  const firstSeen = new Map<string, number>();
  steps.forEach((step, i) => {
    for (const id of [step.activeNodeId, ...step.activePath]) if (!firstSeen.has(id)) firstSeen.set(id, i);
  });
  let treeSize = 0;
  const stack = [treeTop(tree)];
  while (stack.length > 0) {
    const node = stack.pop()!;
    treeSize++;
    stack.push(...node.children);
  }
  return { tree, firstSeen, treeSize };
}

/** Outline of the calls made so far. It grows as you step, and the active call is highlighted. */
function treeView(r: RunState, step: Step): HTMLElement {
  const onPath = new Set(step.activePath);
  const top = treeTop(r.tree);
  let drawn = 0;
  let hidden = 0;

  const build = (node: TreeNode): HTMLElement | null => {
    const seen = r.firstSeen.get(node.id);
    if (node !== top && (seen === undefined || seen > index)) return null;
    if (drawn >= MAX_TREE_ROWS) {
      hidden++;
      return null;
    }
    drawn++;
    const state = node.id === step.activeNodeId ? "trow-active" : onPath.has(node.id) ? "trow-path" : "trow-done";
    const children = node.children.map(build).filter((c): c is HTMLElement => c !== null);
    return h(
      "div",
      "tnode",
      h("div", `trow ${state}${seen === index ? " trow-new" : ""}`, h("span", "tdot"), h("span", "tlabel", node.label), h("span", "targs", `(${node.args})`)),
      children.length > 0 ? h("div", "tchildren", ...children) : null,
    );
  };

  const root = build(top);
  return h(
    "div",
    "tree",
    root,
    hidden > 0 ? h("div", "muted tree-note", `…and ${hidden} more calls not drawn (showing the first ${MAX_TREE_ROWS}).`) : null,
  );
}

function viewToggle(): HTMLElement {
  const tab = (id: "frames" | "tree", label: string): HTMLButtonElement => {
    const b = button(label, `Show ${label.toLowerCase()}`, () => { view = id; render(); }, id === view ? "btn-seg active" : "btn-seg");
    b.setAttribute("aria-pressed", String(id === view));
    return b;
  };
  return h("div", "viewtoggle", tab("frames", "Call stack"), tab("tree", "Call tree"));
}

// ── value rendering ────────────────────────────────────────────────────────

function isTagged(v: unknown, kind: string): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) &&
    (v as { __kind?: unknown }).__kind === kind;
}

function didChange(prev: unknown, curr: unknown): boolean {
  if (prev === curr) return false;
  if (typeof prev !== typeof curr) return true;
  if (typeof prev !== "object" || prev === null) return prev !== curr;
  try {
    return JSON.stringify(prev) !== JSON.stringify(curr);
  } catch {
    return true;
  }
}

function itemAt(list: unknown, i: number): unknown {
  return Array.isArray(list) ? list[i] : undefined;
}

function cell(value: unknown, prev: unknown): HTMLElement {
  return h("span", didChange(prev, value) ? "cell cell-changed" : "cell", String(value));
}

function valueEl(value: unknown, prev: unknown, depth = 0): HTMLElement {
  if (depth > 6) return h("span", "val", "…");
  if (value === null) return h("span", "val val-nil", "null");
  if (value === undefined) return h("span", "val val-nil", "undefined");

  if (typeof value === "string") return h("span", "val val-str", `'${value}'`);
  if (typeof value === "boolean") return h("span", value ? "val val-true" : "val val-false", String(value));
  if (typeof value !== "object") return h("span", "val", String(value));

  if (isTagged(value, "function")) {
    const params = Array.isArray(value.params) ? (value.params as string[]).join(", ") : "";
    const closure = (value.closure ?? {}) as Record<string, unknown>;
    const rows = Object.entries(closure).map(([name, v]) =>
      h("div", "row", h("span", "var-name", name), valueEl(v, undefined, depth + 1)),
    );
    return h(
      "div",
      "card card-fn",
      h("div", "card-head", h("span", "tag", "fn"), h("span", "fn-name", String(value.funcName)), h("span", "muted", `(${params})`)),
      rows.length > 0 ? h("div", "card-body", ...rows) : null,
    );
  }

  if (isTagged(value, "map") && Array.isArray(value.entries)) {
    const prevEntries = isTagged(prev, "map") && Array.isArray(prev.entries) ? prev.entries : [];
    const entries = value.entries as [unknown, unknown][];
    const prevByKey = new Map(prevEntries.map(([k, v]: [unknown, unknown]) => [safeKey(k), v]));
    return collection(
      "map",
      entries.length,
      didChange(prev, value),
      entries.map(([k, v]) => {
        const had = prevByKey.has(safeKey(k));
        const rowChanged = isTagged(prev, "map") && (!had || didChange(prevByKey.get(safeKey(k)), v));
        return h(
          "div",
          rowChanged ? (had ? "row row-changed" : "row row-new") : "row",
          valueEl(k, undefined, depth + 1),
          h("span", "arrow", "→"),
          valueEl(v, prevByKey.get(safeKey(k)), depth + 1),
        );
      }),
    );
  }

  if (isTagged(value, "set") && Array.isArray(value.items)) {
    const items = value.items as unknown[];
    return collection(
      "set",
      items.length,
      didChange(prev, value),
      items.map((item) => h("div", "row", valueEl(item, undefined, depth + 1))),
    );
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return h("span", "val", "[ ]");
    if (Array.isArray(value[0])) {
      return h(
        "div",
        "grid grid-2d",
        ...(value as unknown[][]).map((row, r) =>
          h(
            "div",
            "grid-row",
            ...(Array.isArray(row)
              ? row.map((c, col) => cell(c, itemAt(itemAt(prev, r), col)))
              : [h("span", "cell", String(row))]),
          ),
        ),
      );
    }
    return h("div", "grid", ...value.map((c, i) => cell(c, itemAt(prev, i))));
  }

  try {
    return h("span", "val", JSON.stringify(value));
  } catch {
    return h("span", "val", String(value));
  }
}

function safeKey(k: unknown): string {
  try {
    return typeof k + ":" + JSON.stringify(k);
  } catch {
    return typeof k + ":" + String(k);
  }
}

function collection(label: string, size: number, changed: boolean, rows: HTMLElement[]): HTMLElement {
  return h(
    "div",
    changed ? "card card-coll card-changed" : "card card-coll",
    h("div", "card-head", h("span", "tag", label), h("span", "muted", String(size))),
    size > 0 ? h("div", "card-body", ...rows) : null,
  );
}

// ── page rendering ─────────────────────────────────────────────────────────

function isVisibleFrame(frame: Frame): boolean {
  return frame.funcName !== ENTRY_FUNC_NAME || Object.keys(frame.variables).length > 0;
}

function framesView(step: Step, prevStep: Step | undefined): HTMLElement {
  const visible = step.frames.map((frame, depth) => ({ frame, depth })).filter((f) => isVisibleFrame(f.frame));
  const wrap = h("div", "frames");
  const prevVisible = prevStep ? prevStep.frames.filter(isVisibleFrame).length : visible.length;
  const pushed = visible.length > prevVisible;
  const returned = visible.length < prevVisible;
  // Newest (active) frame on top.
  [...visible].reverse().forEach(({ frame, depth }, i) => {
    const label = visible.length - i; // number visible frames from the bottom of the stack
    const prevFrame = prevStep?.frames[depth]?.funcName === frame.funcName ? prevStep.frames[depth] : undefined;
    const rows = Object.entries(frame.variables).map(([name, v]) => {
      const changed = didChange(prevFrame?.variables[name], v);
      return h(
        "div",
        changed ? "var-row var-changed" : "var-row",
        h("span", "var-name", name),
        valueEl(v, prevFrame?.variables[name]),
      );
    });
    wrap.append(
      h(
        "div",
        i === 0 ? `frame frame-active${pushed ? " frame-push" : ""}${returned ? " frame-return" : ""}` : "frame",
        h(
          "div",
          "frame-head",
          h("span", "frame-depth", `#${label}`),
          h("span", "frame-name", frame.funcName === ENTRY_FUNC_NAME ? "global" : frame.funcName),
          i === 0 ? h("span", "badge", "ACTIVE") : null,
        ),
        rows.length > 0 ? h("div", "frame-body", ...rows) : h("div", "frame-body muted", "no variables yet"),
      ),
    );
  });
  return wrap;
}

function button(label: string, aria: string, onClick: () => void, extra = ""): HTMLButtonElement {
  const b = h("button", `btn ${extra}`.trim(), label);
  b.setAttribute("aria-label", aria);
  b.title = aria;
  b.addEventListener("click", onClick);
  return b;
}

function controls(total: number): HTMLElement {
  const slider = h("input", "slider");
  slider.type = "range";
  slider.min = "0";
  slider.max = String(Math.max(0, total - 1));
  slider.value = String(index);
  slider.setAttribute("aria-label", "Step");
  slider.addEventListener("input", () => {
    pause();
    goTo(Number(slider.value));
  });

  const speedButtons = SPEEDS.map((s) => {
    const b = button(`${s}x`, `Speed ${s}x`, () => {
      speed = s;
      if (playing) schedule();
      render();
    }, s === speed ? "btn-speed active" : "btn-speed");
    return b;
  });

  return h(
    "div",
    "controls",
    h("div", "slider-row", h("span", "muted counter", `${index + 1} / ${total}`), slider),
    h(
      "div",
      "button-row",
      button("⏮", "Jump to start", () => { pause(); goTo(0); }),
      button("◀", "Step back", () => { pause(); goTo(index - 1); }),
      button(playing ? "⏸" : "▶", playing ? "Pause" : "Play", () => (playing ? (pause(), render()) : play()), "btn-play"),
      button("▶", "Step forward", () => { pause(); goTo(index + 1); }),
      button("⏭", "Jump to end", () => { pause(); goTo(lastIndex()); }),
    ),
    h(
      "div",
      "button-row",
      button("Step over", "Step over: next step at this depth (o)", stepOver, "btn-speed"),
      button("Step out", "Step out: until this call returns (u)", stepOut, "btn-speed"),
    ),
    h("div", "button-row", ...speedButtons),
  );
}

// ── argument form ──────────────────────────────────────────────────────────

function submitForm(): void {
  if (!form) return;
  vscode.postMessage({ type: "submit", values: form.params.map((p) => p.value) });
}

function formView(f: FormState): HTMLElement {
  const rows = f.params.map((param, i) => {
    const error = f.errors[i];
    const input = h("input", "arg-input");
    input.type = "text";
    input.value = param.value;
    input.id = `arg-${i}`;
    input.spellcheck = false;
    input.placeholder = param.example ? `e.g. ${param.example}` : "a JSON or JavaScript literal";
    input.setAttribute("aria-invalid", error ? "true" : "false");
    input.addEventListener("input", () => {
      param.value = input.value; // no re-render: it would steal focus
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); submitForm(); }
    });
    const label = h("label", "arg-name", param.name);
    label.htmlFor = input.id;
    const example = param.example;
    const useExample = example
      ? button("use example", `Fill ${param.name} with ${example}`, () => {
          param.value = example;
          input.value = example;
          input.focus();
        }, "btn-link btn-tiny")
      : null;
    return h(
      "div",
      "arg-row" + (error ? " arg-row-error" : ""),
      h("div", "arg-label-row", label, param.typeHint ? h("span", "muted type-hint", param.typeHint) : null, useExample),
      input,
      error ? h("div", "arg-error", error) : null,
    );
  });

  const runBtn = button("Run", "Run with these arguments", submitForm, "btn-play");
  const cancel = run ? button("Cancel", "Back to the visualization", () => { form = null; render(); }) : null;

  return h(
    "div",
    "form",
    mascotSays("peek", h("span", undefined, "What should I feed ", h("strong", undefined, f.title), "?")),
    ...rows,
    h("div", "button-row form-buttons", runBtn, cancel),
  );
}

function rerun(): void {
  vscode.postMessage({ type: "rerun" });
}

function openForm(): void {
  if (!lastSetup) return;
  pause();
  form = { ...lastSetup, params: lastSetup.params.map((p) => ({ ...p })), errors: lastSetup.params.map(() => null) };
  render();
  document.getElementById("arg-0")?.focus();
}

function onSetup(msg: SetupRequest): void {
  stopWorker();
  pause();
  stale = false;
  run = null;
  status = { kind: "idle" };
  lastSetup = { title: msg.title, params: msg.params.map((p) => ({ ...p })), errors: msg.params.map(() => null) };
  form = lastSetup;
  render();
  document.getElementById("arg-0")?.focus();
}

function onArgErrors(msg: ArgErrors): void {
  if (!form) return;
  form.errors = msg.errors;
  focusFirstError = true;
  render();
}

/** The ghost with a speech bubble. */
function mascotSays(mood: Mood, ...content: Child[]): HTMLElement {
  if (settings.icon !== "full") return h("div", "mascot-says bubble-only", h("div", "bubble", ...content));
  return h("div", "mascot-says", ghost(mood, 56), h("div", "bubble", ...content));
}

function footer(): HTMLElement {
  return h("div", "footer", "Ghosttrace 👻💜");
}

function render(): void {
  const animate = animateNext;
  animateNext = false;
  app.classList.toggle("animate", animate);
  app.replaceChildren();
  drawPage(animate);
  app.append(footer());
  app.querySelector(".trow-active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function drawPage(animate: boolean): void {
  if (stale) {
    app.append(
      h(
        "div",
        "banner",
        "The code changed since this run. ",
        button("Re-run with the same arguments", "Re-run with the same arguments", rerun, "btn-link"),
      ),
    );
  }

  if (notice) app.append(h("div", "banner", notice));

  if (form) {
    app.append(formView(form));
    if (focusFirstError) {
      focusFirstError = false;
      const bad = form.errors.findIndex((e) => e !== null);
      if (bad >= 0) document.getElementById(`arg-${bad}`)?.focus();
    }
    return;
  }

  if (status.kind === "running") {
    app.append(mascotSays("think", "Chasing your code…"));
    return;
  }
  if (status.kind === "error") {
    app.append(
      mascotSays("dizzy", "Oops, I tripped over something."),
      h("div", "message message-error", h("strong", undefined, "Error: "), status.message ?? "Unknown error"),
    );
    return;
  }
  if (!run) {
    app.append(
      mascotSays(
        "idle",
        "Open a JavaScript or TypeScript file, put the cursor in a function, then run ",
        h("strong", undefined, "Ghosttrace: Trace Function"),
        " from the Command Palette or the editor's right-click menu.",
      ),
    );
    return;
  }
  if (run.steps.length === 0) {
    app.append(mascotSays("idle", "No steps were recorded for this code."));
    return;
  }

  const step = run.steps[index];
  const prevStep = index > 0 ? run.steps[index - 1] : undefined;
  const atEnd = index >= lastIndex();
  const logs = run.consoleLogs.filter((l) => l.stepIdx <= index);

  const srcText = run.sourceLines[step.codeLine - 1];
  const pills = run.argPills.map((a) =>
    h("span", "pill", h("span", "pill-name", a.name), h("span", "pill-eq", "="), h("span", "pill-val", a.text)),
  );
  pills.forEach((pill, i) => { pill.title = `${run!.argPills[i].name} = ${run!.argPills[i].text}`; });

  const parts: Array<Node | null> = [
    h(
      "div",
      "top",
      settings.icon === "full" ? ghost(atEnd ? "happy" : "idle", 44, animate) : null,
      h(
        "div",
        "top-main",
        h(
          "div",
          "top-title",
          h("span", "title", run.title),
          canEditArgs && lastSetup ? button("Edit arguments", "Edit arguments", openForm, "btn-link") : null,
          button("↻ Re-run", "Re-run against the current code (r)", rerun, canEditArgs && lastSetup ? "btn-link btn-nomargin" : "btn-link"),
        ),
        pills.length > 0 ? h("div", "pills", ...pills) : null,
      ),
    ),
    h(
      "div",
      "srcline",
      h("span", "srcno", String(step.codeLine)),
      h("code", "srctext", srcText !== undefined ? srcText.trim() || " " : `line ${step.codeLine}`),
    ),
    step.description && !/^Line \d+$/i.test(step.description) ? h("div", "description", step.description) : null,
    run.treeSize > 1 ? viewToggle() : null,
    view === "tree" && run.treeSize > 1 ? treeView(run, step) : framesView(step, prevStep),
    logs.length > 0
      ? h("div", "console", h("div", "section-label", "Console"), ...logs.map((l) => h("div", "console-line", l.text)))
      : null,
    atEnd
      ? h("div", "result", h("span", "section-label", "Returned"), valueEl(run.finalReturnValue, undefined))
      : null,
    controls(run.steps.length),
  ];
  app.append(...parts.filter((p): p is Node => p !== null));
}

// ── wiring ─────────────────────────────────────────────────────────────────

window.addEventListener("message", (e: MessageEvent<HostToWebview>) => {
  const msg = e.data;
  if (msg.type === "settings") applySettings(msg);
  else if (msg.type === "run") startRun(msg);
  else if (msg.type === "setup") onSetup(msg);
  else if (msg.type === "argErrors") onArgErrors(msg);
  else if (msg.type === "runToLine") runToLine(msg);
  else if (msg.type === "stale") {
    stale = true;
    render();
  }
});

window.addEventListener("keydown", (e) => {
  if (!run || form || e.target instanceof HTMLInputElement) return;
  if (e.key === "ArrowRight") { pause(); goTo(index + 1); e.preventDefault(); }
  else if (e.key === "ArrowLeft") { pause(); goTo(index - 1); e.preventDefault(); }
  else if (e.key === "o" && !e.metaKey && !e.ctrlKey) { pause(); stepOver(); e.preventDefault(); }
  else if (e.key === "u" && !e.metaKey && !e.ctrlKey) { pause(); stepOut(); e.preventDefault(); }
  else if (e.key === "r" && !e.metaKey && !e.ctrlKey) { rerun(); e.preventDefault(); }
  else if (e.key === " " && !(e.target instanceof HTMLInputElement)) {
    if (playing) { pause(); render(); } else play();
    e.preventDefault();
  }
});

render();
vscode.postMessage({ type: "ready" });
