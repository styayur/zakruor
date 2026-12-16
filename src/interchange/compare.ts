import type { RawComponent, RawDocument, RawProperty } from "../document/raw.js";
import { propertyToJcal, type JCalComponent, type JCalProperty } from "../adapters/jcal/jcal.js";

export interface Difference {
  path: string;
  kind: "component" | "property" | "order";
  message: string;
  originalValue?: string;
  transformedValue?: string;
}

export interface DocumentComparison {
  identicalBytes: boolean;
  equivalentStructure: boolean;
  differences: Difference[];
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, item]) => [key, canonical(item)]));
}

function propertyKey([name, params, type, ...values]: JCalProperty): string {
  const normalized = Object.fromEntries(Object.entries(params).map(([key, value]) =>
    [key, Array.isArray(value) && value.length === 1 ? value[0] : value]));
  if (type === "binary" && String(normalized.encoding).toUpperCase() === "BASE64") delete normalized.encoding;
  if (type === "recur" && values[0] && typeof values[0] === "object") {
    const parts = Object.entries(values[0]).map(([key, value]) =>
      [key, key.startsWith("by") ? (Array.isArray(value) ? [...value] : [value]).sort() : value]);
    return JSON.stringify(canonical([name, normalized, type, Object.fromEntries(parts)]));
  }
  const items = values.map(value => JSON.stringify(canonical(value)));
  if (["rdate", "exdate", "categories", "resources", "freebusy"].includes(name)) items.sort();
  return JSON.stringify([name, canonical(normalized), type, items]);
}

function rawKey(property: RawProperty): string {
  try {
    return propertyKey(propertyToJcal(property));
  } catch {
    return JSON.stringify(["raw", property.raw]);
  }
}

// Sort complete component subtrees. Repeated identical entries retain their multiplicity.
function treeKey(name: string, properties: string[], children: string[]): string {
  return JSON.stringify([name, properties.sort()]) + "{" + children.sort().join("") + "}";
}

function rawTree(component: RawComponent): string {
  return treeKey(component.name.toLowerCase(), component.properties.map(rawKey), component.components.map(rawTree));
}

function jcalTree([name, properties, children]: JCalComponent): string {
  return treeKey(name, properties.map(propertyKey), children.map(jcalTree));
}

export function sameJcal(a: JCalComponent[], b: JCalComponent[]): boolean {
  return JSON.stringify(a.map(jcalTree).sort()) === JSON.stringify(b.map(jcalTree).sort());
}

export function compareDocuments(a: RawDocument, b: RawDocument): DocumentComparison {
  const identicalBytes = a.bytes.length === b.bytes.length && a.bytes.every((byte, i) => byte === b.bytes[i]);
  const differences: Difference[] = [];
  const left = a.components.map(rawTree).sort();
  const right = b.components.map(rawTree).sort();
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    if (left[i] !== right[i]) differences.push({
      kind: "component", path: "VCALENDAR[" + i + "]",
      message: "Typed property values, parameter sets, multiplicity or nested components differ.",
    });
  }
  return { identicalBytes, equivalentStructure: differences.length === 0, differences };
}
