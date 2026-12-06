import type { AnalysisResult } from "@/engine/types";

/** Extension host -> webview */
export interface RunRequest {
  type: "run";
  /** Bundled tracing worker (dist/worker.js) as text; the webview starts it from a Blob. */
  workerSource: string;
  transformedCode: string;
  analysis: AnalysisResult;
  args: unknown[];
  /** e.g. "characterReplacement(s, k)" */
  title: string;
  /** Pretty-printed arguments, e.g. `"ABBA", 2` */
  argsText: string;
  /** One entry per parameter, for the header pills. */
  argPills: { name: string; text: string }[];
  /** The visualized source, so the panel can show the line being executed. */
  sourceLines: string[];
  /** True when the function has parameters, so the panel can offer "Edit arguments". */
  canEditArgs: boolean;
  originalLineCount: number;
  limits: {
    timeoutMs: number;
    maxCalls: number;
    maxLoopIterations: number;
    maxSteps: number;
  };
}

export interface SetupParam {
  name: string;
  value: string;
  /** Type label inferred from annotations/defaults/names, e.g. "number[]". */
  typeHint?: string;
  /** A literal worth trying, offered as placeholder and "use example". */
  example?: string;
}

/** Ask the user for the function's arguments inside the panel. */
export interface SetupRequest {
  type: "setup";
  title: string;
  /** `value` is the raw text last used for this parameter (may be empty). */
  params: SetupParam[];
}

/** Validation result for a submitted form: one entry per parameter, null = fine. */
export interface ArgErrors {
  type: "argErrors";
  errors: (string | null)[];
}

export interface StaleNotice {
  type: "stale";
}

/** User settings the webview needs; sent when it becomes ready and whenever a setting changes. */
export interface SettingsMessage {
  type: "settings";
  inlineValues: "off" | "currentLine";
  inlineMaxLength: number;
  icon: "full" | "gutterOnly" | "off";
  animations: "auto" | "off";
  speed: number;
}

/** Jump to the next step that executes this 1-based line of the visualized code. */
export interface RunToLine {
  type: "runToLine";
  line: number;
}

export type HostToWebview = RunRequest | SetupRequest | ArgErrors | StaleNotice | SettingsMessage | RunToLine;

/** Webview -> extension host */
export type WebviewToHost =
  | { type: "ready" }
  /** Raw text of every parameter field, in parameter order. */
  | { type: "submit"; values: string[] }
  /** Trace the same function again against the current file text, with the same arguments. */
  | { type: "rerun" }
  /** 1-based line inside the visualized code (selection or whole file), or null to clear.
   *  `inline` is the text to show faded at the end of that line (already truncated), if any. */
  | { type: "line"; line: number | null; inline?: string };
