import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const createServer = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("ema", () => ({
  Server: { create: createServer },
}));

import { ensureEmaServer } from "./ema-server";

type EmaServerGlobal = typeof globalThis & {
  __emaWebuiEmaServerPromise?: Promise<unknown>;
};

const emaServerGlobal = globalThis as EmaServerGlobal;

beforeEach(() => {
  delete emaServerGlobal.__emaWebuiEmaServerPromise;
  createServer.mockReset();
});

afterEach(() => {
  delete emaServerGlobal.__emaWebuiEmaServerPromise;
});

describe("ensureEmaServer", () => {
  test("shares one Server.create promise across concurrent initialization", async () => {
    const pending = deferred<object>();
    createServer.mockReturnValueOnce(pending.promise);

    const first = ensureEmaServer();
    const second = ensureEmaServer();
    const third = ensureEmaServer();

    expect(createServer).toHaveBeenCalledTimes(1);
    expect(emaServerGlobal.__emaWebuiEmaServerPromise).toBe(pending.promise);

    const server = {};
    pending.resolve(server);
    await expect(Promise.all([first, second, third])).resolves.toEqual([
      server,
      server,
      server,
    ]);
  });

  test("replaces an initially rejected promise on the next call", async () => {
    const startupError = new Error("startup failed");
    const server = {};
    createServer
      .mockRejectedValueOnce(startupError)
      .mockResolvedValueOnce(server);

    await expect(ensureEmaServer()).rejects.toBe(startupError);
    await expect(ensureEmaServer()).resolves.toBe(server);

    expect(createServer).toHaveBeenCalledTimes(2);
  });

  test("creates only one fresh server when concurrent callers observe the same rejection", async () => {
    const startupError = new Error("startup failed");
    const retry = deferred<object>();
    createServer
      .mockRejectedValueOnce(startupError)
      .mockReturnValueOnce(retry.promise);

    await expect(ensureEmaServer()).rejects.toBe(startupError);

    const firstRetry = ensureEmaServer();
    const secondRetry = ensureEmaServer();
    const thirdRetry = ensureEmaServer();

    await vi.waitFor(() => expect(createServer).toHaveBeenCalledTimes(2));
    expect(emaServerGlobal.__emaWebuiEmaServerPromise).toBe(retry.promise);

    const server = {};
    retry.resolve(server);
    await expect(
      Promise.all([firstRetry, secondRetry, thirdRetry]),
    ).resolves.toEqual([server, server, server]);
    expect(createServer).toHaveBeenCalledTimes(2);
  });

  test("does not start a retry writer until failed startup cleanup completes", async () => {
    const cleanupGate = deferred<void>();
    let activeWriters = 0;
    let maxActiveWriters = 0;
    createServer
      .mockImplementationOnce(async () => {
        activeWriters += 1;
        maxActiveWriters = Math.max(maxActiveWriters, activeWriters);
        await cleanupGate.promise;
        activeWriters -= 1;
        throw new Error("boot failed");
      })
      .mockImplementationOnce(async () => {
        activeWriters += 1;
        maxActiveWriters = Math.max(maxActiveWriters, activeWriters);
        return {};
      });

    const startup = ensureEmaServer();
    await vi.waitFor(() => expect(activeWriters).toBe(1));
    expect(createServer).toHaveBeenCalledTimes(1);

    cleanupGate.resolve();
    await expect(startup).rejects.toThrow("boot failed");
    expect(activeWriters).toBe(0);

    await expect(ensureEmaServer()).resolves.toEqual({});
    expect(createServer).toHaveBeenCalledTimes(2);
    expect(maxActiveWriters).toBe(1);
  });

  test("keeps a successful singleton without rebuilding it", async () => {
    const server = {};
    createServer.mockResolvedValueOnce(server);

    await expect(ensureEmaServer()).resolves.toBe(server);
    await expect(ensureEmaServer()).resolves.toBe(server);
    await expect(ensureEmaServer()).resolves.toBe(server);

    expect(createServer).toHaveBeenCalledTimes(1);
  });
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}
