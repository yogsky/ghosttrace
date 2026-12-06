/**
 * Best-effort hints for the argument form: what kind of value a parameter expects and an example to try.
 * Pure text analysis, no code is executed. Sources, strongest first:
 * TypeScript annotation, JSDoc `@param {type}`, default value, then parameter-name conventions.
 */

export interface ParamHint {
  /** Short type label shown next to the name, e.g. "number[]". */
  typeHint?: string;
  /** A literal that works as an argument, e.g. `[1, 2, 3]`. */
  example?: string;
}

interface RawParam {
  name: string;
  type?: string;
  defaultValue?: string;
}

const NAME_RULES: Array<[RegExp, string, string]> = [
  [/^(grid|matrix|board|image|mat|dp|maze)$/i, "number[][]", "[[1, 2], [3, 4]]"],
  [/^(words|strs|strings|names|tokens|chars|letters|wordlist|dictionary)$/i, "string[]", '["a", "b", "c"]'],
  [/^(nums\d*|numbers|arr\d*|array|list|items|values|prices|heights|stones|candidates|intervals|temperatures|coins|weights|piles|stocks|tasks|cost|costs)$/i, "number[]", "[1, 2, 3]"],
  [/^(s\d?|str\d*|text|word\d?|name|t|p|pattern|key|path|input|string|sentence|haystack|needle|prefix|suffix)$/i, "string", '"hello"'],
  [/^(is|has|should|can|flag|visited)[A-Z_]?/i, "boolean", "true"],
  [/^(n|k|m|x|y|i|j|num|target|limit|count|size|len|length|amount|capacity|sum|val|value|idx|index|start|end|left|right|lo|hi|depth|steps|days|rows|cols|budget|total|low|high)\d?$/i, "number", "5"],
  [/^(obj|options|opts|config|map|memo|cache|counts|freq)$/i, "object", '{ "a": 1 }'],
];

function exampleForType(raw: string): string | undefined {
  const type = raw.trim().replace(/^readonly\s+/, "");
  if (!type) return undefined;

  // unions: pick the first useful member (null | undefined are skipped)
  const members = splitTopLevel(type, "|").map((m) => m.trim()).filter((m) => m && m !== "null" && m !== "undefined");
  if (members.length > 1) {
    for (const m of members) {
      const ex = exampleForType(m);
      if (ex) return ex;
    }
    return undefined;
  }
  const t = members[0] ?? type;

  if (/^(["'`]).*\1$/.test(t)) return t; // string literal type
  if (/^-?\d+(\.\d+)?$/.test(t)) return t; // number literal type
  if (t === "true" || t === "false") return t;
  if (t === "string") return '"hello"';
  if (t === "number" || t === "bigint") return "5";
  if (t === "boolean") return "true";

  const arrayOf = /^(.*)\[\]$/.exec(t) ?? /^(?:Readonly)?Array<(.*)>$/.exec(t);
  if (arrayOf) {
    const inner = arrayOf[1];
    if (/\[\]$|^(Readonly)?Array</.test(inner.trim())) {
      const row = exampleForType(inner);
      return row ? `[${row}, ${row}]`.replace(/\[1, 2, 3\]/g, "[1, 2]") : undefined;
    }
    const el = inner.trim();
    if (el === "string") return '["a", "b", "c"]';
    if (el === "number") return "[1, 2, 3]";
    if (el === "boolean") return "[true, false]";
    return undefined;
  }

  // tuples: [number, string]
  if (t.startsWith("[") && t.endsWith("]")) {
    const parts = splitTopLevel(t.slice(1, -1), ",").map((p) => exampleForType(p.trim()));
    return parts.every(Boolean) ? `[${parts.join(", ")}]` : undefined;
  }

  if (/^Record<\s*string\s*,/.test(t) || /^\{\s*\[\w+:\s*string\]/.test(t)) {
    const valueType = /,\s*(.*)>$/.exec(t)?.[1] ?? /\]\s*:\s*(.*?)\s*\}$/.exec(t)?.[1] ?? "number";
    return `{ "a": ${exampleForType(valueType) ?? "1"} }`;
  }
  if (t === "object" || t === "Object") return '{ "a": 1 }';
  return undefined; // custom classes, Map, Set, ... can't be written as a literal
}

function splitTopLevel(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let cur = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      cur += c;
      if (c === "\\") cur += text[++i] ?? "";
      else if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { quote = c; cur += c; continue; }
    if ("([{<".includes(c)) depth++;
    else if (")]}>".includes(c) && !(c === ">" && text[i - 1] === "=")) depth = Math.max(0, depth - 1);
    if (c === sep && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}

/** Locate `function name(...)`, `const name = (...) =>`, `const name = function (...)`, return the text inside the parens. */
function findParamText(code: string, funcName: string): { text: string; index: number } | undefined {
  const esc = funcName.replace(/[$]/g, "\\$");
  const patterns = [
    new RegExp(`function\\s*\\*?\\s*${esc}\\s*(?:<[^>(]*>)?\\s*\\(`),
    new RegExp(`(?:const|let|var)\\s+${esc}\\s*(?::[^=]+)?=\\s*(?:async\\s*)?(?:function\\s*\\*?\\s*\\w*\\s*)?(?:<[^>(]*>)?\\s*\\(`),
  ];
  for (const re of patterns) {
    const m = re.exec(code);
    if (!m) continue;
    const start = m.index + m[0].length;
    let depth = 1;
    let quote = "";
    for (let i = start; i < code.length; i++) {
      const c = code[i];
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = "";
        continue;
      }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "(") depth++;
      else if (c === ")" && --depth === 0) return { text: code.slice(start, i), index: m.index };
    }
  }
  // `const f = x => ...` (single param, no parens)
  const bare = new RegExp(`(?:const|let|var)\\s+${esc}\\s*=\\s*(?:async\\s+)?(\\w+)\\s*=>`).exec(code);
  if (bare) return { text: bare[1], index: bare.index };
  return undefined;
}

function parseParams(paramText: string): RawParam[] {
  return splitTopLevel(paramText, ",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const text = p.replace(/^\.\.\./, "");
      const parts = splitTopLevel(text, "=");
      const left = parts[0];
      const defaultValue = parts.length > 1 ? parts.slice(1).join("=").trim() : undefined;
      const colon = splitTopLevel(left, ":");
      const name = colon[0].replace(/\?$/, "").trim();
      const type = colon.length > 1 ? colon.slice(1).join(":").trim() : undefined;
      return { name, type, defaultValue };
    });
}

function jsDocTypes(code: string, defIndex: number): Map<string, string> {
  const before = code.slice(0, defIndex);
  const end = before.lastIndexOf("*/");
  const out = new Map<string, string>();
  // only a doc comment directly above the function counts (only whitespace/keywords between)
  if (end < 0 || !/^[\s\w]*$/.test(before.slice(end + 2))) return out;
  const start = before.lastIndexOf("/**", end);
  if (start < 0) return out;
  const re = /@param\s+\{([^}]+)\}\s+\[?(\w+)/g;
  const block = before.slice(start, end);
  for (let m = re.exec(block); m; m = re.exec(block)) out.set(m[2], m[1]);
  return out;
}

function inferFromDefault(def: string): ParamHint | undefined {
  const d = def.trim();
  if (/^-?\d+(\.\d+)?$/.test(d)) return { typeHint: "number", example: d };
  if (/^(["'`]).*\1$/.test(d)) return { typeHint: "string", example: d };
  if (d === "true" || d === "false") return { typeHint: "boolean", example: d };
  if (/^\[\s*\]$/.test(d)) return { typeHint: "array", example: "[1, 2, 3]" };
  if (/^\{\s*\}$/.test(d)) return { typeHint: "object", example: '{ "a": 1 }' };
  return undefined;
}

export function inferParamHints(code: string, funcName: string, paramNames: string[]): ParamHint[] {
  const found = findParamText(code, funcName);
  const raw = found ? parseParams(found.text) : [];
  const docTypes = found ? jsDocTypes(code, found.index) : new Map<string, string>();

  return paramNames.map((name, i): ParamHint => {
    const p = raw.find((r) => r.name === name) ?? (raw.length === paramNames.length ? raw[i] : undefined);
    const type = p?.type ?? docTypes.get(name);
    if (type) {
      const example = exampleForType(type);
      if (example || !p?.defaultValue) return { typeHint: type.replace(/\s+/g, " "), example };
    }
    if (p?.defaultValue) {
      const fromDefault = inferFromDefault(p.defaultValue);
      if (fromDefault) return fromDefault;
    }
    for (const [re, typeHint, example] of NAME_RULES) {
      if (re.test(name)) return { typeHint: `${typeHint} (guess)`, example };
    }
    return {};
  });
}
