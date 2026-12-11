import type { RawComponent, RawDocument } from "../document/raw.js";

export interface Difference {
  path: string;
  kind: "component" | "property" | "order";
  message: string;
  originalValue?: string;
  transformedValue?: string;
}

function propertyKey(property: RawComponent["properties"][number]): string {
  const params = property.params
    .map((param) => `${param.name}=${param.values.map((value) => value.value).join(",")}`)
    .sort()
    .join(";");
  return `${property.name};${params}:${property.value}`;
}

function compareComponent(a: RawComponent, b: RawComponent, path: string, differences: Difference[]): void {
  if (a.name !== b.name) {
    differences.push({
      path,
      kind: "component",
      message: "Component names differ.",
      originalValue: a.name,
      transformedValue: b.name,
    });
    return;
  }
  const countA = new Map<string, number>();
  const countB = new Map<string, number>();
  for (const property of a.properties) {
    const key = propertyKey(property);
    countA.set(key, (countA.get(key) ?? 0) + 1);
  }
  for (const property of b.properties) {
    const key = propertyKey(property);
    countB.set(key, (countB.get(key) ?? 0) + 1);
  }
  for (const [key, count] of countA) {
    const other = countB.get(key) ?? 0;
    if (other < count) {
      const [head] = key.split(";");
      differences.push({
        path: `${path}/${head}`,
        kind: "property",
        message: `Property present ${count} time(s) in the original but ${other} time(s) after conversion.`,
        originalValue: key,
      });
    }
  }
  for (const [key, count] of countB) {
    const other = countA.get(key) ?? 0;
    if (other < count) {
      const [head] = key.split(";");
      differences.push({
        path: `${path}/${head}`,
        kind: "property",
        message: `Property present ${count} time(s) after conversion but ${other} time(s) in the original.`,
        transformedValue: key,
      });
    }
  }
  const maxChildren = Math.max(a.components.length, b.components.length);
  for (let i = 0; i < maxChildren; i += 1) {
    const childA = a.components[i];
    const childB = b.components[i];
    if (!childA || !childB) {
      differences.push({
        path: `${path}[${i}]`,
        kind: "order",
        message: "Component count differs after conversion.",
        originalValue: childA?.name,
        transformedValue: childB?.name,
      });
      continue;
    }
    compareComponent(childA, childB, `${path}/${childA.name}[${i}]`, differences);
  }
}

export interface DocumentComparison {
  identicalBytes: boolean;
  equivalentStructure: boolean;
  differences: Difference[];
}

export function compareDocuments(a: RawDocument, b: RawDocument): DocumentComparison {
  const differences: Difference[] = [];
  const maxRoots = Math.max(a.components.length, b.components.length);
  for (let i = 0; i < maxRoots; i += 1) {
    const rootA = a.components[i];
    const rootB = b.components[i];
    if (!rootA || !rootB) {
      differences.push({
        path: `[${i}]`,
        kind: "order",
        message: "Root component count differs.",
        originalValue: rootA?.name,
        transformedValue: rootB?.name,
      });
      continue;
    }
    compareComponent(rootA, rootB, `${rootA.name}[${i}]`, differences);
  }
  return {
    identicalBytes: a.sha256 === b.sha256,
    equivalentStructure: differences.length === 0,
    differences,
  };
}
