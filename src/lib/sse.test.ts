// @vitest-environment node
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execute } from "./execute";
import { responseBytes } from "./responseFile";
import { parseSse, readLiveResponse, SseParser } from "./sse";
import type { ProxyResponse, ProxyResult } from "./types";

describe("SseParser", () => {
  it("reads events however the text is cut", () => {
    const text =
      ': ping\r\nevent: add\r\nid: 7\r\ndata: {"a":1}\r\ndata:2\r\n\r\ndata: x\n\ndata: unfinished';
    const want = [
      { event: "add", id: "7", data: '{"a":1}\n2' },
      { event: "message", id: "7", data: "x" },
    ];
    expect(parseSse(text)).toEqual(want);
    const parser = new SseParser();
    expect([...text].flatMap((c) => parser.push(c))).toEqual(want);
  });

  it("dispatches intentional empty data fields", () => {
    for (const text of ["data:\n\n", "data: \n\n", "data\n\n"]) {
      expect(parseSse(text)).toEqual([{ event: "message", id: "", data: "" }]);
    }
    expect(parseSse("data:\ndata:\n\n")).toEqual([
      { event: "message", id: "", data: "\n" },
    ]);
    expect(parseSse("event: ping\ndata:\n\ndata: real\n\n")).toEqual([
      { event: "ping", id: "", data: "" },
      { event: "message", id: "", data: "real" },
    ]);
    const parser = new SseParser();
    expect(
      [..."event: ping\r\nid: 3\r\ndata:\r\n\r\n"].flatMap((c) =>
        parser.push(c),
      ),
    ).toEqual([{ event: "ping", id: "3", data: "" }]);
  });

  it("does not dispatch blocks without a data field", () => {
    expect(parseSse(": comment\n\nevent: ignored\n\nid: 7\n\n")).toEqual([]);
    expect(
      parseSse(": comment\n\nevent: ignored\n\nid: 7\n\ndata: next\n\n"),
    ).toEqual([{ event: "message", id: "7", data: "next" }]);
  });

  it("strips only the leading BOM, even when it is its own chunk", () => {
    expect(parseSse("\uFEFFdata: hello\n\n")).toEqual([
      { event: "message", id: "", data: "hello" },
    ]);
    const parser = new SseParser();
    expect(parser.push("")).toEqual([]);
    expect(parser.push("\uFEFF")).toEqual([]);
    expect(parser.push("data: split\n\n")).toEqual([
      { event: "message", id: "", data: "split" },
    ]);
    expect(parser.push("data: \uFEFFnot-leading\n\n")).toEqual([
      { event: "message", id: "", data: "\uFEFFnot-leading" },
    ]);
  });
});

describe("event streams", () => {
  let server: http.Server;
  let url: string;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      // Headers late, so a short timeout shows what it covers.
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (req.url === "/empty") {
        res.end(": comment\n\nid: 7\n\nevent: ping\ndata:\n\ndata: next\n\n");
        return;
      }
      res.write("data: one\n\n");
      setTimeout(() => {
        res.write("data: two\n\n");
        if (req.url !== "/forever") res.end();
      }, 300);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  const ok = (result: ProxyResult): ProxyResponse => {
    if (!result.ok) throw new Error(result.error);
    return result;
  };
  const request = (path: string, patch = {}) => ({
    method: "GET" as const,
    url: url + path,
    headers: [],
    timeoutMs: 150,
    ...patch,
  });

  it("collects to the end, the timeout covering only the first byte", async () => {
    const result = ok((await execute(request("/"))).result);
    expect(result.body).toBe("data: one\n\ndata: two\n\n");
    expect(result.stream).toMatchObject({ ended: "closed" });
    expect(result.stream!.times).toHaveLength(2);
  });

  it("stops at the stream limit and keeps what came", async () => {
    const result = ok(
      (await execute(request("/forever", { streamLimitMs: 600 }))).result,
    );
    expect(result.stream!.ended).toBe("limit");
    expect(parseSse(result.body).map((e) => e.data)).toEqual(["one", "two"]);
  });

  it("passes a live one on as it arrives", async () => {
    const { live } = await execute(request("/", { live: true }));
    const seen: number[] = [];
    const result = ok(
      await readLiveResponse(new Response(live), (partial) =>
        seen.push(partial.stream!.times.length),
      ),
    );
    expect(result.stream!.ended).toBe("closed");
    expect(result.sizeBytes).toBe(22);
    expect(seen).toContain(1);
    // Parsed as they came, so the event log needn't parse the body (#109).
    expect(result.stream!.events!.map((e) => e.data)).toEqual(["one", "two"]);
  });

  it("keeps empty events and their timestamps in collected and live responses", async () => {
    const expected = [
      { event: "ping", id: "7", data: "" },
      { event: "message", id: "7", data: "next" },
    ];
    const collected = ok((await execute(request("/empty"))).result);
    expect(parseSse(collected.body)).toEqual(expected);
    expect(collected.stream!.times).toHaveLength(2);
    const { live } = await execute(request("/empty", { live: true }));
    const result = ok(await readLiveResponse(new Response(live), () => {}));
    expect(result.stream!.events).toEqual(expected);
    expect(result.stream!.times).toHaveLength(2);
  });

  it("keeps the events when a live one is cancelled", async () => {
    const cancel = new AbortController();
    const { live } = await execute(
      request("/forever", { live: true }),
      cancel.signal,
    );
    setTimeout(() => cancel.abort(), 500);
    const result = ok(
      await readLiveResponse(new Response(live), () => {}, cancel.signal),
    );
    expect(result.stream!.ended).toBe("cancelled");
    expect(parseSse(result.body)).toHaveLength(2);
  });
});

describe("text charsets (#105)", () => {
  let server: http.Server;
  let url: string;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const type =
        req.url === "/latin1"
          ? "text/plain; charset=ISO-8859-1"
          : req.url === "/bogus"
            ? "text/plain; charset=nope"
            : "text/plain";
      res.writeHead(200, { "Content-Type": type });
      // "café" in Latin-1 for /latin1, in UTF-8 otherwise.
      res.end(
        req.url === "/latin1"
          ? Buffer.from([0x63, 0x61, 0x66, 0xe9])
          : Buffer.from("café"),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  const get = async (path: string) => {
    const { result } = await execute({
      method: "GET",
      url: url + path,
      headers: [],
    });
    if (!result.ok) throw new Error(result.error);
    return result;
  };

  it("decodes the body with the charset the server named", async () => {
    const latin1 = await get("/latin1");
    expect(latin1.body).toBe("café");
    // Saved as the server sent it, not re-encoded as UTF-8.
    expect([...responseBytes(latin1)]).toEqual([0x63, 0x61, 0x66, 0xe9]);
  });

  it("uses UTF-8 without a charset or with an unknown one", async () => {
    for (const path of ["/", "/bogus"]) {
      const r = await get(path);
      expect(r.body).toBe("café");
      expect(r.rawBody).toBeUndefined();
    }
  });
});
