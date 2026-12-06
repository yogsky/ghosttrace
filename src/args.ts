import * as acorn from "acorn";

export type ParseResult = { ok: true; value: unknown } | { ok: false; error: string };

/**
 * Parses a user-typed argument. Accepts JSON, and also plain JS literals such as
 * 'ABBA' (single quotes), [1, 2, 3,], or { a: 1 }. Never evaluates code: only
 * literal nodes are interpreted.
 */
export function parseArgument(text: string): ParseResult {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, error: "Enter a value" };

  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch {
    // fall through to the literal parser
  }

  try {
    const node = acorn.parseExpressionAt(trimmed, 0, { ecmaVersion: 2022, preserveParens: true });
    // parseExpressionAt stops at the end of the first expression; make sure nothing trails.
    if (node.end !== trimmed.length) return { ok: false, error: "Unexpected trailing characters" };
    return { ok: true, value: evalLiteral(node as unknown as AnyNode) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Invalid value" };
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyNode = any;

function evalLiteral(node: AnyNode): unknown {
  switch (node.type) {
    case "ParenthesizedExpression":
      return evalLiteral(node.expression);
    case "Literal":
      if (node.regex || typeof node.value === "bigint") throw new Error("Unsupported literal");
      return node.value;
    case "ArrayExpression":
      return node.elements.map((el: AnyNode) => {
        if (el === null) throw new Error("Sparse arrays are not supported");
        if (el.type === "SpreadElement") throw new Error("Spread is not supported");
        return evalLiteral(el);
      });
    case "ObjectExpression": {
      const out: Record<string, unknown> = {};
      for (const prop of node.properties) {
        if (prop.type !== "Property" || prop.computed || prop.kind !== "init" || prop.method) {
          throw new Error("Only plain key: value properties are supported");
        }
        const key =
          prop.key.type === "Identifier" ? prop.key.name : String(evalLiteral(prop.key));
        out[key] = evalLiteral(prop.value);
      }
      return out;
    }
    case "UnaryExpression": {
      const v = evalLiteral(node.argument);
      if (typeof v !== "number") throw new Error("Unary operators only work on numbers");
      if (node.operator === "-") return -v;
      if (node.operator === "+") return v;
      throw new Error(`Unsupported operator ${node.operator}`);
    }
    case "TemplateLiteral":
      if (node.expressions.length > 0) throw new Error("Template expressions are not supported");
      return node.quasis[0].value.cooked;
    default:
      throw new Error("Only literal values are supported (strings, numbers, arrays, objects…)");
  }
}

export function formatArg(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

export function formatArgs(args: unknown[]): string {
  return args.map(formatArg).join(", ");
}
