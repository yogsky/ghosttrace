import type { Frame, Step } from "@/algorithm/types";

/** Variables worth showing at the end of the line being executed, e.g. `k = 2 → 3`. Pure functions, no DOM. */

export interface InlineItem {
  name: string;
  text: string;
}

const MAX_ITEMS = 6;
const MAX_CHILDREN = 20;
const MAX_DEPTH = 3;

function isTagged(v: unknown, kind: string): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && (v as { __kind?: unknown }).__kind === kind;
}

function isPrimitive(v: unknown): boolean {
  return v === null || v === undefined || typeof v !== "object";
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text;
}

/** Compact one-line rendering of a traced value. */
export function formatValue(value: unknown, maxLength: number, depth = 0): string {
  return cut(fmt(value, depth), maxLength);
}

function fmt(value: unknown, depth: number): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value !== "object") return String(value);
  if (depth >= MAX_DEPTH) return "…";

  const list = (items: unknown[], render: (item: unknown) => string): string => {
    const shown = items.slice(0, MAX_CHILDREN).map(render);
    if (items.length > MAX_CHILDREN) shown.push("…");
    return shown.join(", ");
  };

  if (isTagged(value, "function")) return `ƒ ${String(value.funcName ?? "")}`.trim();
  if (isTagged(value, "map") && Array.isArray(value.entries)) {
    const entries = value.entries as [unknown, unknown][];
    return `Map(${entries.length}) {${list(entries, (e) => `${fmt((e as [unknown, unknown])[0], depth + 1)} → ${fmt((e as [unknown, unknown])[1], depth + 1)}`)}}`;
  }
  if (isTagged(value, "set") && Array.isArray(value.items)) {
    const items = value.items as unknown[];
    return `Set(${items.length}) {${list(items, (i) => fmt(i, depth + 1))}}`;
  }
  if (Array.isArray(value)) return `[${list(value, (i) => fmt(i, depth + 1))}]`;

  const entries = Object.entries(value as Record<string, unknown>);
  return `{${list(entries, (e) => `${(e as [string, unknown])[0]}: ${fmt((e as [string, unknown])[1], depth + 1)}`)}}`;
}

/** Identifiers that appear in code on this line (ignores strings, comments and `.property` names), in order, unique. */
export function identifiersOnLine(line: string): string[] {
  const code = line
    .replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""') // string literals
    .replace(/\/\/.*$/, ""); // line comment
  const seen = new Set<string>();
  for (const m of code.matchAll(/(?<![\w$.])[A-Za-z_$][\w$]*/g)) seen.add(m[0]);
  return [...seen];
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

/**
 * Items for the current line: every variable the line mentions that exists in the call stack.
 * The innermost frame wins (so closures resolve to the nearest scope). Primitives that just changed show `old → new`.
 */
export function inlineItems(
  step: Step,
  prevStep: Step | undefined,
  sourceLine: string | undefined,
  maxLength: number,
): InlineItem[] {
  if (!sourceLine) return [];
  const items: InlineItem[] = [];

  for (const name of identifiersOnLine(sourceLine)) {
    let found: { frame: Frame; depth: number } | undefined;
    for (let depth = step.frames.length - 1; depth >= 0; depth--) {
      const frame = step.frames[depth];
      if (Object.prototype.hasOwnProperty.call(frame.variables, name)) {
        found = { frame, depth };
        break;
      }
    }
    if (!found) continue;

    const value = found.frame.variables[name];
    if (isTagged(value, "function")) continue; // function values add noise, the panel shows them

    const prevFrame = prevStep?.frames[found.depth];
    const hadBefore = prevFrame?.funcName === found.frame.funcName && Object.prototype.hasOwnProperty.call(prevFrame.variables, name);
    const prevValue = hadBefore ? prevFrame!.variables[name] : undefined;

    let text = formatValue(value, maxLength);
    if (hadBefore && !sameValue(prevValue, value) && isPrimitive(prevValue) && isPrimitive(value)) {
      text = `${formatValue(prevValue, 20)} → ${text}`;
    }
    items.push({ name, text: cut(`${name} = ${text}`, maxLength + name.length + 3) });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}
