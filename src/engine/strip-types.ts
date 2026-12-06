import { transform } from "sucrase";

export function stripTypeScript(code: string): string {
  try {
    const js = transform(code, { transforms: ["typescript"], disableESTransforms: true }).code;
    // The engine parses a plain script, where `export` is a syntax error. Dropping the keyword keeps columns/lines intact.
    return js.replace(/^([ \t]*)export\s+(?:default\s+)?(?=(?:async\s+)?(?:function|class|const|let|var)\b)/gm, "$1");
  } catch {
    return code;
  }
}
