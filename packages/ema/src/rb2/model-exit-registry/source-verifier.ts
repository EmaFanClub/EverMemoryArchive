import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { fileURLToPath } from "node:url";
import { MODEL_EXIT_REGISTRY, type ModelExitKind } from "./registry.js";

export interface SourceCoverageResult {
  observed: { id: string; kind: ModelExitKind }[];
  missingRegistrations: string[];
  unusedRegistrations: string[];
  lowLevelDispatchBypasses: string[];
}

/** Source-derived, bidirectional provider coverage oracle. */
export function verifyModelExitSourceCoverage(
  root: string,
): SourceCoverageResult {
  const files = walk(root).filter(
    (file) =>
      file.endsWith(".ts") &&
      !file.endsWith(".spec.ts") &&
      !file.includes(`${path.sep}rb2${path.sep}model-exit-registry${path.sep}`),
  );
  const observed = new Map<string, ModelExitKind>();
  const dispatches: string[] = [];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const source = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
    );
    const visit = (node: ts.Node) => {
      if (
        ts.isStringLiteral(node) &&
        /^ema\.[a-z0-9_.-]+$/.test(node.text) &&
        isExitIdDeclaration(node)
      ) {
        const entry = MODEL_EXIT_REGISTRY.find((item) => item.id === node.text);
        // Unknown IDs are deliberately retained: coverage discovers declared
        // provider exits without filtering through the registry under audit.
        observed.set(node.text, entry?.kind ?? inferKind(node));
      }
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        PROVIDER_DISPATCH_METHODS.has(node.expression.name.text)
      )
        dispatches.push(path.relative(root, file));
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  const registered = new Set<string>(
    MODEL_EXIT_REGISTRY.map((entry) => entry.id),
  );
  const allowedDispatch = new Set([
    "llm/agenthub_client.ts",
    "memory/embedding_client.ts",
  ]);
  return {
    observed: [...observed].map(([id, kind]) => ({ id, kind })),
    missingRegistrations: [...observed.keys()].filter(
      (id) => !registered.has(id),
    ),
    unusedRegistrations: [...registered].filter((id) => !observed.has(id)),
    lowLevelDispatchBypasses: dispatches.filter(
      (file) => !allowedDispatch.has(file),
    ),
  };
}

function isExitIdDeclaration(node: ts.StringLiteral): boolean {
  const parent = node.parent;
  if (
    ts.isPropertyAssignment(parent) &&
    ((ts.isIdentifier(parent.name) && parent.name.text === "exitId") ||
      (ts.isStringLiteral(parent.name) && parent.name.text === "exitId"))
  )
    return true;
  if (
    ts.isVariableDeclaration(parent) &&
    ts.isIdentifier(parent.name) &&
    parent.name.text === "exitId"
  )
    return true;
  // Literal members of a providerExitId type union are callsite declarations.
  const parameter = findAncestor(node, ts.isParameter);
  return Boolean(
    parameter &&
    ts.isIdentifier(parameter.name) &&
    parameter.name.text === "providerExitId",
  );
}

const PROVIDER_DISPATCH_METHODS = new Set([
  "streamingResponse",
  "embedContent",
  "generateContent",
  "generateContentStream",
  "chatCompletions",
  "responses",
]);

function inferKind(node: ts.StringLiteral): ModelExitKind {
  const object = findAncestor(node, ts.isObjectLiteralExpression);
  if (object) {
    const kind = object.properties.find(
      (property): property is ts.PropertyAssignment =>
        ts.isPropertyAssignment(property) &&
        ts.isIdentifier(property.name) &&
        property.name.text === "kind" &&
        ts.isStringLiteral(property.initializer),
    );
    if (kind && ts.isStringLiteral(kind.initializer)) {
      const value = kind.initializer.text as ModelExitKind;
      if (ModelExitKinds.has(value)) return value;
    }
  }
  // An unknown ID with an unknown kind must still fail missingRegistrations.
  return "text";
}

const ModelExitKinds = new Set<ModelExitKind>([
  "text",
  "embedding",
  "classifier",
  "evaluator",
  "tool_call",
]);

function findAncestor<T extends ts.Node>(
  node: ts.Node,
  predicate: (node: ts.Node) => node is T,
): T | undefined {
  for (let current = node.parent; current; current = current.parent)
    if (predicate(current)) return current;
  return undefined;
}

function walk(root: string): string[] {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(root, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = verifyModelExitSourceCoverage(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."),
  );
  console.log(JSON.stringify(result, null, 2));
  if (
    result.missingRegistrations.length ||
    result.unusedRegistrations.length ||
    result.lowLevelDispatchBypasses.length
  )
    process.exitCode = 1;
}
