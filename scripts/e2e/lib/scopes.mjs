// A source file's lines, named by the function they're in: for e2e coverage (lib/coverage-record.mjs records which
// lines and functions a suite runs; lib/coverage-pick.mjs maps a diff's lines to them). Parsed with oxc (rolldown's).
//
// A scope's name is its place in the file, as a reader would say it: `Economy.work` (a method), `carAlong` (a
// function), `hud.onTap` (a function assigned there), `boot.on(resize)` (a callback passed to `on` with "resize",
// inside boot), `Economy` (the class itself: its constructor and fields), `<module>` (the file's top level). A
// function with no such name (an IIFE, one returned) is part of the scope around it. Names outlive line numbers: a
// recording keeps working as the file is edited, for the functions not renamed.
import { parseSync, transformSync } from "rolldown/utils";
import { decodeMappings, firstCode, lineStarts } from "./sourcemap.mjs";

export const MODULE = "<module>";

const FUNCTION = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const CLASS = new Set(["ClassDeclaration", "ClassExpression"]);
const clip = (s) => s.replace(/\s+/g, "").slice(0, 48);

function keyName(key, computed, text) {
  if (!key) return null;
  if (computed) return `[${clip(text.slice(key.start, key.end))}]`;
  if (key.type === "Identifier") return key.name;
  if (key.type === "PrivateIdentifier") return `#${key.name}`;
  if (key.type === "Literal") return String(key.value);
  return clip(text.slice(key.start, key.end));
}

function calleeName(callee) {
  if (!callee) return "call";
  if (callee.type === "Identifier") return callee.name;
  if (callee.type === "MemberExpression" && !callee.computed) return callee.property.name ?? "call";
  return "call";
}

/** A statement's own range, with an `export` around it. */
const statementOf = (node, parent) => (parent && (parent.type === "ExportNamedDeclaration" || parent.type === "ExportDefaultDeclaration") ? parent : node);

/**
 * The scopes of a file: [{ name, start, end }] (offsets), nested, in start order. Each function or class with a name
 * a reader would use (see above) is one; a constructor, a field's initializer and a static block are the class's own.
 */
export function scopesOf(path, text) {
  const { program } = parseSync(path, text, { lang: /\.tsx$/.test(path) ? "tsx" : /\.ts$/.test(path) ? "ts" : "js" });
  const scopes = [];
  const visit = (node, parent, grand, scope) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const n of node) visit(n, parent, grand, scope);
      return;
    }
    if (!node.type) return;
    let label = null;
    let range = node;
    if (FUNCTION.has(node.type) || CLASS.has(node.type)) {
      const p = parent;
      if (p?.type === "MethodDefinition" || p?.type === "TSAbstractMethodDefinition") {
        // (A constructor is the class's own scope.)
        if (p.kind !== "constructor") ((label = keyName(p.key, p.computed, text)), (range = p));
      } else if (p?.type === "PropertyDefinition" || p?.type === "Property") {
        label = keyName(p.key, p.computed, text);
        range = p;
      } else if (p?.type === "VariableDeclarator" && p.init === node && p.id?.type === "Identifier") {
        label = p.id.name;
        // (`export const f = () => …`: from `export`, when it's the declaration's only one.)
        range = grand?.declarations?.length === 1 ? { start: grand.start, end: grand.end } : p;
      } else if (p?.type === "AssignmentExpression" && p.right === node) {
        label = clip(text.slice(p.left.start, p.left.end));
        range = p;
      } else if ((p?.type === "CallExpression" || p?.type === "NewExpression") && p.arguments.includes(node)) {
        const str = p.arguments.find((a) => a.type === "Literal" && typeof a.value === "string");
        label = `${calleeName(p.callee)}(${str ? clip(str.value) : ""})`;
      } else if (node.id?.name) {
        label = node.id.name;
      } else if (p?.type === "ExportDefaultDeclaration") {
        label = "default";
      }
      if (label && (node.type === "FunctionDeclaration" || CLASS.has(node.type)) && range === node) {
        const s = statementOf(node, parent);
        range = { start: s.start, end: s.end };
      }
      // (A declared function, an overload: no body, no code.)
      if (FUNCTION.has(node.type) && !node.body) label = null;
    }
    let inner = scope;
    if (label) {
      inner = { name: scope ? `${scope.name}.${label}` : label, start: range.start, end: range.end };
      scopes.push(inner);
    }
    for (const [k, v] of Object.entries(node)) if (k !== "type" && v && typeof v === "object") visit(v, node, parent, inner);
  };
  visit(program, null, null, null);
  // (A scope starts where its line's words do: `export const f = …`, `export default class …`, `private async m(…`.)
  const starts = lineStarts(text);
  for (const s of scopes) {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= s.start) lo = mid;
      else hi = mid - 1;
    }
    const lead = text.slice(starts[lo], s.start);
    if (/^\s*(?:(?:export|default|declare|const|let|var|async|static|public|private|protected|readonly|abstract|override)\s+)*$/.test(lead)) s.start = starts[lo] + lead.search(/\S|$/);
  }
  return scopes.sort((a, b) => a.start - b.start || b.end - a.end);
}

/** Lines (1-based) that are no code of their own: imports that bind names, `export { … }` lists, types. */
export function quietLines(path, text) {
  const { program } = parseSync(path, text, { lang: /\.tsx$/.test(path) ? "tsx" : /\.ts$/.test(path) ? "ts" : "js" });
  const starts = lineStarts(text);
  const lineOf = (off) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= off) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const out = new Set();
  const mark = (n) => {
    for (let l = lineOf(n.start); l <= lineOf(Math.max(n.start, n.end - 1)); l++) out.add(l);
  };
  const TYPES = new Set(["TSInterfaceDeclaration", "TSTypeAliasDeclaration", "TSDeclareFunction", "TSModuleDeclaration"]);
  for (const n of program.body) {
    if (n.type === "ImportDeclaration" && (n.importKind === "type" || n.specifiers.length)) mark(n);
    else if (n.type === "ExportNamedDeclaration" && !n.declaration) mark(n);
    else if (n.type === "ExportNamedDeclaration" && TYPES.has(n.declaration?.type)) mark(n);
    else if (TYPES.has(n.type)) mark(n);
  }
  return out;
}

/** Lines (1-based) with code that runs: those the TypeScript-stripped output maps back to. Null if it won't compile. */
export function runtimeLines(path, text) {
  try {
    const r = transformSync(path, text, { sourcemap: true, lang: /\.tsx$/.test(path) ? "tsx" : /\.ts$/.test(path) ? "ts" : "js" });
    if (r.errors?.length || !r.map) return null;
    const out = new Set();
    for (const [, , si, sl] of decodeMappings(r.map.mappings)) if (si === 0) out.add(sl + 1);
    return out;
  } catch {
    return null;
  }
}

/** Each line's scope name (1-based: index 0 unused), by where its first non-blank character is. */
export function lineScopes(path, text, scopes = scopesOf(path, text)) {
  const lines = text.split("\n");
  const starts = lineStarts(text);
  const out = new Array(lines.length + 1).fill(MODULE);
  const stack = [];
  let next = 0;
  for (let L = 1; L <= lines.length; L++) {
    const col = firstCode(lines[L - 1]);
    const pos = starts[L - 1] + Math.max(0, col);
    while (next < scopes.length && scopes[next].start <= pos) {
      const s = scopes[next++];
      while (stack.length && stack.at(-1).end <= s.start) stack.pop();
      stack.push(s);
    }
    while (stack.length && stack.at(-1).end <= pos) stack.pop();
    out[L] = stack.length ? stack.at(-1).name : MODULE;
  }
  return out;
}
