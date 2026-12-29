import { describe, expect, it } from "vitest";
import { formatBulkKeyValues, parseBulkKeyValues } from "./keyValueBulk";
import type { KeyValue } from "./types";

describe("formatBulkKeyValues", () => {
  it("formats enabled, disabled, and file rows one per line", () => {
    const rows: KeyValue[] = [
      { id: "1", key: "Accept", value: "application/json", enabled: true },
      {
        id: "2",
        key: "Authorization",
        value: "Bearer {{token}}",
        enabled: false,
      },
      { id: "3", key: "avatar", value: "", enabled: true, type: "file" },
      { id: "4", key: "", value: "", enabled: true },
    ];
    expect(formatBulkKeyValues(rows)).toBe(
      [
        "Accept: application/json",
        "// Authorization: Bearer {{token}}",
        "avatar: @file",
      ].join("\n"),
    );
  });
});

describe("parseBulkKeyValues", () => {
  it("ignores blank lines, preserves colons in values, variables, and disabled state", () => {
    const text = [
      "",
      "  Authorization: Bearer {{token}}  ",
      "Referer: https://example.com:8443/path",
      "// X-Debug: 1",
      "//",
      "flag",
      "",
    ].join("\n");

    const rows = parseBulkKeyValues(text, [
      {
        id: "auth-1",
        key: "Authorization",
        value: "old",
        enabled: true,
        description: "API token",
      },
    ]);

    expect(rows).toMatchObject([
      {
        id: "auth-1",
        key: "Authorization",
        value: "Bearer {{token}}",
        enabled: true,
        description: "API token",
      },
      {
        key: "Referer",
        value: "https://example.com:8443/path",
        enabled: true,
      },
      { key: "X-Debug", value: "1", enabled: false },
      { key: "flag", value: "", enabled: true },
    ]);
  });

  it("round-trips form-data @file rows and preserves file attachments by key", () => {
    const file = {
      id: "file-1",
      name: "photo.png",
      size: 12,
      type: "image/png",
    };
    const previous: KeyValue[] = [
      { id: "f1", key: "avatar", value: "", enabled: true, type: "file", file },
      { id: "t1", key: "name", value: "Hy", enabled: true, type: "text" },
    ];

    const text = formatBulkKeyValues(previous);
    expect(text).toBe("avatar: @file\nname: Hy");

    const parsed = parseBulkKeyValues(text, previous, { files: true });
    expect(parsed).toEqual(previous);
  });

  it("drops stale file attachment when a @file row is edited to plain text", () => {
    const previous: KeyValue[] = [
      {
        id: "f1",
        key: "avatar",
        value: "",
        enabled: true,
        type: "file",
        file: { id: "file-2", name: "a.png", size: 1, type: "image/png" },
      },
    ];

    const parsed = parseBulkKeyValues("avatar: hello", previous, {
      files: true,
    });
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      key: "avatar",
      value: "hello",
      enabled: true,
      type: "text",
    });
    expect(parsed[0].file).toBeUndefined();
  });

  it("treats @file literally when files mode is off", () => {
    const parsed = parseBulkKeyValues("note: @file", []);
    expect(parsed).toMatchObject([
      { key: "note", value: "@file", enabled: true },
    ]);
    expect(parsed[0].type).toBeUndefined();
  });

  it("preserves existing keys that contain colons when editing bulk text", () => {
    const previous: KeyValue[] = [
      { id: "c1", key: "filter:name", value: "x", enabled: true },
      { id: "c2", key: "a:b:c", value: "1", enabled: true },
    ];
    const edited = "filter:name: updated\n// a:b:c: 1\nextra: 2";
    expect(parseBulkKeyValues(edited, previous)).toMatchObject([
      { id: "c1", key: "filter:name", value: "updated", enabled: true },
      { id: "c2", key: "a:b:c", value: "1", enabled: false },
      { key: "extra", value: "2", enabled: true },
    ]);
  });
});
