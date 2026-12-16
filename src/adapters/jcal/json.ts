import { check, readNumber } from "./values.js";

// JSON.parse alone discards duplicate object keys and rounds numbers. Scan tokens before either can happen.
export function readJson(input: string, depth: number, maxStringLength: number): unknown {
  const stack: (Set<string> | null)[] = [];
  for (let i = 0; i < input.length; i++) {
    const c = input[i]!;
    if (c === "{" || c === "[") {
      stack.push(c === "{" ? new Set() : null);
      check(stack.length <= 2 * depth + 5, "Excessive JSON nesting.", "JCAL_DEPTH_LIMIT");
    } else if (c === "}" || c === "]") {
      stack.pop();
    } else if (c === '"') {
      const start = i;
      while (++i < input.length && input[i] !== '"') {
        if (input[i] === "\\") i++;
      }
      let next = i + 1;
      while (next < input.length && /\s/.test(input[next]!)) next++;
      const keys = stack.at(-1);
      if ((keys && input[next] === ":") || i - start - 1 > maxStringLength) {
        const token: string = JSON.parse(input.slice(start, i + 1));
        check(token.length <= maxStringLength, "String exceeds length limit.", "RESOURCE_LIMIT");
        if (keys && input[next] === ":") {
          check(!keys.has(token), "Duplicate JSON member.", "JCAL_DUPLICATE_KEY");
          keys.add(token);
        }
      }
    } else if (/[0-9-]/.test(c)) {
      const start = i;
      while (i + 1 < input.length && /[0-9.eE+-]/.test(input[i + 1]!)) i++;
      readNumber(input.slice(start, i + 1));
    }
  }
  return JSON.parse(input);
}
