import type { KeyValue } from "@/lib/types";
import { uid } from "@/lib/utils";

/**
 * Format key-value rows as plain text with one `key: value` entry per line.
 * Disabled rows are prefixed with `// `, and form-data file rows render as
 * `key: @file` so they round-trip back to file rows.
 */
export function formatBulkKeyValues(rows: KeyValue[]): string {
  const lines: string[] = [];
  for (const row of rows) {
    if (!row.key && !row.value && row.type !== "file") continue;
    const prefix = row.enabled ? "" : "// ";
    const value = row.type === "file" ? "@file" : row.value;
    lines.push(`${prefix}${row.key}: ${value}`);
  }
  return lines.join("\n");
}

/**
 * Parse bulk `key: value` text back into rows while preserving IDs,
 * descriptions, and form-data file attachments from matching previous rows.
 */
export function parseBulkKeyValues(
  text: string,
  previous: KeyValue[],
  options?: { files?: boolean },
): KeyValue[] {
  const filesEnabled = options?.files ?? false;
  const textByKey = new Map<string, KeyValue[]>();
  const filesByKey = new Map<string, KeyValue[]>();

  for (const row of previous) {
    const bucket = row.type === "file" ? filesByKey : textByKey;
    const list = bucket.get(row.key);
    if (list) list.push(row);
    else bucket.set(row.key, [row]);
  }

  const take = (map: Map<string, KeyValue[]>, key: string) => {
    const list = map.get(key);
    return list && list.length > 0 ? list.shift() : undefined;
  };

  const colonKeys = [...new Set(previous.map((r) => r.key))]
    .filter((k) => k.includes(":"))
    .sort((a, b) => b.length - a.length);

  const splitLine = (content: string): { key: string; value: string } => {
    for (const k of colonKeys) {
      if (content === k) return { key: k, value: "" };
      if (content.startsWith(`${k}:`)) {
        return { key: k, value: content.slice(k.length + 1).trim() };
      }
    }
    const colon = content.indexOf(":");
    return {
      key: (colon === -1 ? content : content.slice(0, colon)).trim(),
      value: colon === -1 ? "" : content.slice(colon + 1).trim(),
    };
  };

  const result: KeyValue[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    let enabled = true;
    let content = trimmed;
    if (content.startsWith("//")) {
      enabled = false;
      content = content.slice(2).trimStart();
      if (!content) continue;
    }

    const { key, value } = splitLine(content);
    if (!key && !value) continue;

    if (filesEnabled && value === "@file") {
      const prev = take(filesByKey, key) ?? take(textByKey, key);
      result.push({
        ...(prev?.description !== undefined
          ? { description: prev.description }
          : {}),
        ...(prev?.type === "file" && prev.file !== undefined
          ? { file: prev.file }
          : {}),
        id: prev?.id ?? uid(),
        key,
        value: "",
        enabled,
        type: "file",
      });
      continue;
    }

    const prev = take(textByKey, key);
    result.push({
      ...(prev?.description !== undefined
        ? { description: prev.description }
        : {}),
      ...(prev?.secret !== undefined ? { secret: prev.secret } : {}),
      id: prev?.id ?? uid(),
      key,
      value,
      enabled,
      ...(filesEnabled ? { type: "text" as const } : {}),
    });
  }

  return result;
}
