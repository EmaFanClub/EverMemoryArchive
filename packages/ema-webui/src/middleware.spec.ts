import { afterEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";

import { isFrozenG2LiteBackendPath, middleware } from "./middleware";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("RB2 Safety/Lite backend boundary", () => {
  test.each([
    "/api/v1beta1/actors/actor-1/g2-lite",
    "/api/v1beta1/actors/actor-1/g2-lite/",
  ])("keeps frozen backend %s unreachable", (pathname) => {
    expect(isFrozenG2LiteBackendPath(pathname)).toBe(true);
  });

  test.each([
    "/s1-sandbox",
    "/s1-sandbox/case-1",
    "/dashboard",
    "/api/v1beta1/actors/actor-1",
    "/api/v1beta1/actors/actor-1/g2-lite/extra",
  ])("does not misclassify %s as the frozen backend", (pathname) => {
    expect(isFrozenG2LiteBackendPath(pathname)).toBe(false);
  });

  test("rejects g2-lite before owner or authentication lookup", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await middleware(
      new NextRequest("http://ema.test/api/v1beta1/actors/actor-1/g2-lite"),
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { code: "RB2_SAFETY_LITE_DISABLED" },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("S1 synthetic sandbox authentication", () => {
  test("continues only after owner-ready and authenticated checks", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ needsInitialization: false }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await middleware(
      new NextRequest("http://ema.test/s1-sandbox?allowlisted=1", {
        headers: { cookie: "ema-session=synthetic-test" },
      }),
    );

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname),
    ).toEqual(["/api/v1beta1/initialization", "/api/v1beta1/auth/session"]);
  });

  test("redirects an unauthenticated sandbox request to login", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ needsInitialization: false }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await middleware(
      new NextRequest("http://ema.test/s1-sandbox?allowlisted=1"),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://ema.test/login");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("S2 synthetic light-world authentication", () => {
  test("continues only after owner-ready and authenticated checks", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ needsInitialization: false }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await middleware(
      new NextRequest("http://ema.test/s2-world?experimental=1", {
        headers: { cookie: "ema-session=synthetic-test" },
      }),
    );

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(
      fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname),
    ).toEqual(["/api/v1beta1/initialization", "/api/v1beta1/auth/session"]);
  });

  test("fails closed to setup before authentication when the owner is not ready", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ needsInitialization: true }), {
        status: 200,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const response = await middleware(
      new NextRequest("http://ema.test/s2-world?experimental=1"),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://ema.test/setup");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("S3 synthetic journey authentication", () => {
  test("requires owner-ready authentication", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ needsInitialization: false }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await middleware(
      new NextRequest("http://ema.test/s3-journey?experimental=1", {
        headers: { cookie: "ema-session=synthetic-test" },
      }),
    );
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  test("redirects unauthenticated access", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ needsInitialization: false }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await middleware(
      new NextRequest("http://ema.test/s3-journey?experimental=1"),
    );
    expect(response.headers.get("location")).toBe("http://ema.test/login");
  });
});
