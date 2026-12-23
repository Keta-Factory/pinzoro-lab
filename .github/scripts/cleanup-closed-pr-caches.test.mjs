import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  cleanupClosedPrCaches,
  createGitHubApiClient,
  formatSummaryMarkdown,
  parseNextLinkUrl,
  parsePullRequestMergeRef,
  runCli,
} from "./cleanup-closed-pr-caches.mjs";

const execFileAsync = promisify(execFile);

function makeJsonResponse(body, { status = 200, headers = {} } = {}) {
  const responseHeaders = new Headers({
    "content-type": "application/json",
    ...headers,
  });
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

function makeTextResponse(text, { status = 500, headers = {} } = {}) {
  return new Response(text, { status, headers: new Headers(headers) });
}

function createBufferWriter() {
  const chunks = [];
  return {
    write: (text) => {
      chunks.push(text);
    },
    read: () => chunks.join(""),
  };
}

function startLocalServer(handler) {
  return new Promise((resolve, reject) => {
    const server = createServer(handler);
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${address.port}`,
      });
    });
  });
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

test("parsePullRequestMergeRef accepts valid positive integer PR merge refs only", () => {
  assert.equal(parsePullRequestMergeRef("refs/pull/1/merge"), 1);
  assert.equal(parsePullRequestMergeRef("refs/pull/42/merge"), 42);
  assert.equal(parsePullRequestMergeRef("refs/pull/9007199254740991/merge"), 9007199254740991);

  const invalidRefs = [
    "refs/heads/main",
    "main",
    "refs/pull/0/merge",
    "refs/pull/01/merge",
    "refs/pull/-1/merge",
    "refs/pull/12/head",
    "refs/pull/12/merge/extra",
    " refs/pull/12/merge",
    "refs/pull/12/merge ",
    "refs/pull/12/merge\n",
    "refs/heads/refs/pull/1/merge",
    "refs/pull/9007199254740992/merge",
    "refs/pull/99999999999999999999/merge",
    "",
    null,
    undefined,
    123,
    {},
  ];

  for (const invalidRef of invalidRefs) {
    assert.equal(
      parsePullRequestMergeRef(invalidRef),
      null,
      `Expected null for ${String(invalidRef)}`,
    );
  }
});

test("parseNextLinkUrl parses GitHub repositories Link headers and rejects invalid targets", () => {
  const apiBaseUrl = "https://api.github.com";

  assert.equal(
    parseNextLinkUrl(
      '<https://api.github.com/repositories/12345/actions/caches?per_page=100&page=2>; rel="next", <https://api.github.com/repositories/12345/actions/caches?per_page=100&page=4>; rel="last"',
      apiBaseUrl,
    ),
    "https://api.github.com/repositories/12345/actions/caches?per_page=100&page=2",
  );

  assert.equal(
    parseNextLinkUrl(
      "<https://api.github.com/repos/Keita-0025/pinzoro-lab/actions/caches?page=3>; rel=next",
      apiBaseUrl,
    ),
    "https://api.github.com/repos/Keita-0025/pinzoro-lab/actions/caches?page=3",
  );

  assert.equal(
    parseNextLinkUrl(
      '<https://api.github.com/repositories/12345/actions/caches?page=1>; rel="prev"',
      apiBaseUrl,
    ),
    null,
  );

  assert.equal(parseNextLinkUrl(null, apiBaseUrl), null);
  assert.equal(parseNextLinkUrl("", apiBaseUrl), null);

  assert.throws(
    () =>
      parseNextLinkUrl(
        '<https://evil.example.com/repositories/12345/actions/caches?page=2>; rel="next"',
        apiBaseUrl,
      ),
    /cross-origin/i,
  );

  assert.throws(
    () =>
      parseNextLinkUrl(
        '<https://api.github.com/repos/Keita-0025/pinzoro-lab/issues?page=2>; rel="next"',
        apiBaseUrl,
      ),
    /unexpected rel="next" path/i,
  );
});

test("listAllCaches paginates via Link headers and deduplicates cache IDs preserving first-seen order", async () => {
  const requestedUrls = [];
  const fetchImpl = async (url) => {
    requestedUrls.push(url);
    if (requestedUrls.length === 1) {
      return makeJsonResponse(
        {
          total_count: 3,
          actions_caches: [
            { id: 101, key: "k-101-first", ref: "refs/pull/10/merge", size_in_bytes: 100 },
            { id: 102, key: "k-102", ref: "refs/heads/main", size_in_bytes: 200 },
          ],
        },
        {
          headers: {
            link: '<https://api.github.com/repositories/999/actions/caches?per_page=2&page=2>; rel="next"',
          },
        },
      );
    }
    return makeJsonResponse(
      {
        total_count: 3,
        actions_caches: [
          { id: 101, key: "k-101-duplicate", ref: "refs/pull/10/merge", size_in_bytes: 999 },
          { id: 103, key: "k-103", ref: "refs/pull/11/merge", size_in_bytes: 300 },
        ],
      },
      {
        headers: {
          link: '<https://api.github.com/repositories/999/actions/caches?per_page=2&page=1>; rel="prev"',
        },
      },
    );
  };

  const client = createGitHubApiClient({
    repository: "Keita-0025/pinzoro-lab",
    token: "test-token",
    fetchImpl,
    perPage: 2,
  });

  const result = await client.listAllCaches();
  assert.equal(result.pagesFetched, 2);
  assert.equal(result.caches.length, 3);
  assert.deepEqual(
    result.caches.map((item) => ({ id: item.id, key: item.key })),
    [
      { id: 101, key: "k-101-first" },
      { id: 102, key: "k-102" },
      { id: 103, key: "k-103" },
    ],
  );
  assert.equal(
    requestedUrls[1],
    "https://api.github.com/repositories/999/actions/caches?per_page=2&page=2",
  );
});

test("listAllCaches falls back to total_count pagination when Link header is absent", async () => {
  const requestedUrls = [];
  const fetchImpl = async (url) => {
    requestedUrls.push(url);
    if (requestedUrls.length === 1) {
      return makeJsonResponse({
        total_count: 3,
        actions_caches: [
          { id: 1, key: "a", ref: "refs/pull/1/merge", size_in_bytes: 10 },
          { id: 2, key: "b", ref: "refs/pull/2/merge", size_in_bytes: 20 },
        ],
      });
    }
    return makeJsonResponse({
      total_count: 3,
      actions_caches: [{ id: 3, key: "c", ref: "refs/pull/3/merge", size_in_bytes: 30 }],
    });
  };

  const client = createGitHubApiClient({
    repository: "Keita-0025/pinzoro-lab",
    token: "test-token",
    fetchImpl,
    perPage: 2,
  });

  const result = await client.listAllCaches();
  assert.equal(result.pagesFetched, 2);
  assert.deepEqual(
    result.caches.map((item) => item.id),
    [1, 2, 3],
  );
  assert.match(requestedUrls[1], /per_page=2&page=2$/);
});

test("listAllCaches throws when maxPages is exceeded while another page remains", async () => {
  const fetchImpl = async () =>
    makeJsonResponse(
      {
        total_count: 10,
        actions_caches: [{ id: 1, key: "a", ref: "refs/pull/1/merge", size_in_bytes: 10 }],
      },
      {
        headers: {
          link: '<https://api.github.com/repositories/55/actions/caches?per_page=1&page=2>; rel="next"',
        },
      },
    );

  const client = createGitHubApiClient({
    repository: "Keita-0025/pinzoro-lab",
    token: "test-token",
    fetchImpl,
    perPage: 1,
    maxPages: 1,
  });

  await assert.rejects(() => client.listAllCaches(), /Exceeded maxPages \(1\)/);
});

test("cleanupClosedPrCaches deletes only closed PR caches by ID and protects all other refs and invalid entries", async () => {
  const sharedKey = "pnpm-linux-shared-lockfile-hash";
  const prLookupCounts = new Map();
  const deletedUrls = [];

  const prResponses = new Map([
    [10, () => makeJsonResponse({ number: 10, state: "closed" })],
    [20, () => makeJsonResponse({ number: 20, state: "open" })],
    [30, () => makeJsonResponse({ message: "Not Found" }, { status: 404 })],
    [40, () => makeJsonResponse({ number: 40, state: "merged" })],
    [50, () => makeJsonResponse({ number: 50, state: null })],
    [60, () => makeJsonResponse({ number: 999, state: "closed" })],
    [70, () => makeTextResponse("Internal Server Error", { status: 500 })],
    [80, () => Promise.reject(new Error("socket hang up"))],
  ]);

  const caches = [
    { id: 1, key: sharedKey, ref: "refs/heads/main", size_in_bytes: 5000 },
    { id: 2, key: sharedKey, ref: "refs/pull/10/merge", size_in_bytes: 1000 },
    { id: 3, key: "pnpm-extra", ref: "refs/pull/10/merge", size_in_bytes: 2000 },
    { id: 4, key: "open-pr", ref: "refs/pull/20/merge", size_in_bytes: 3000 },
    { id: 5, key: "open-pr-2", ref: "refs/pull/20/merge", size_in_bytes: 3000 },
    { id: 6, key: "not-found-pr", ref: "refs/pull/30/merge", size_in_bytes: 4000 },
    { id: 7, key: "unexpected-merged", ref: "refs/pull/40/merge", size_in_bytes: 4000 },
    { id: 8, key: "unexpected-null", ref: "refs/pull/50/merge", size_in_bytes: 4000 },
    { id: 9, key: "number-mismatch", ref: "refs/pull/60/merge", size_in_bytes: 4000 },
    { id: 10, key: "server-error-1", ref: "refs/pull/70/merge", size_in_bytes: 4000 },
    { id: 11, key: "server-error-2", ref: "refs/pull/70/merge", size_in_bytes: 4000 },
    { id: 12, key: "network-error", ref: "refs/pull/80/merge", size_in_bytes: 4000 },
    { id: 0, key: "invalid-zero", ref: "refs/pull/10/merge", size_in_bytes: 100 },
    { id: -5, key: "invalid-neg", ref: "refs/pull/10/merge", size_in_bytes: 100 },
    { id: "15", key: "invalid-str", ref: "refs/pull/10/merge", size_in_bytes: 100 },
    { id: null, key: "invalid-null", ref: "refs/pull/10/merge", size_in_bytes: 100 },
    { id: 16, key: "pr-head-ref", ref: "refs/pull/10/head", size_in_bytes: 100 },
  ];

  const fetchImpl = async (url, init) => {
    const method = init.method;
    if (method === "GET" && url.includes("/actions/caches")) {
      return makeJsonResponse({ total_count: caches.length, actions_caches: caches });
    }
    if (method === "GET" && url.includes("/pulls/")) {
      const prNumber = Number(url.split("/pulls/")[1]);
      prLookupCounts.set(prNumber, (prLookupCounts.get(prNumber) ?? 0) + 1);
      return prResponses.get(prNumber)();
    }
    if (method === "DELETE") {
      deletedUrls.push(url);
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  const client = createGitHubApiClient({
    repository: "Keita-0025/pinzoro-lab",
    token: "test-token",
    fetchImpl,
  });

  const summary = await cleanupClosedPrCaches(client);

  assert.deepEqual(deletedUrls, [
    "https://api.github.com/repos/Keita-0025/pinzoro-lab/actions/caches/2",
    "https://api.github.com/repos/Keita-0025/pinzoro-lab/actions/caches/3",
  ]);
  assert.equal(prLookupCounts.get(10), 1);
  assert.equal(prLookupCounts.get(20), 1);
  assert.equal(prLookupCounts.get(70), 1);
  assert.equal(summary.totalCaches, caches.length);
  assert.equal(summary.excludedInvalidCache, 4);
  assert.equal(summary.excludedNonPrMerge, 2);
  assert.equal(summary.excludedOpenPr, 2);
  assert.equal(summary.excludedUnknownPr, 7);
  assert.deepEqual(
    summary.candidateCaches.map((item) => item.id),
    [2, 3],
  );
  assert.deepEqual(
    summary.deletedCaches.map((item) => item.id),
    [2, 3],
  );
  assert.equal(summary.candidateBytes, 3000);
  assert.equal(summary.freedBytes, 3000);
  assert.deepEqual(
    summary.failures.map((item) => ({ stage: item.stage, prNumber: item.prNumber })),
    [
      { stage: "pr_lookup", prNumber: 40 },
      { stage: "pr_lookup", prNumber: 50 },
      { stage: "pr_lookup", prNumber: 60 },
      { stage: "pr_lookup", prNumber: 70 },
      { stage: "pr_lookup", prNumber: 80 },
    ],
  );
});

test("deleteCacheById rejects invalid IDs without calling fetch", async () => {
  let fetchCalled = false;
  const client = createGitHubApiClient({
    repository: "Keita-0025/pinzoro-lab",
    token: "test-token",
    fetchImpl: async () => {
      fetchCalled = true;
      return new Response(null, { status: 204 });
    },
  });

  const invalidIds = [0, -1, 1.5, "10", null, Number.MAX_SAFE_INTEGER + 1];
  for (const invalidId of invalidIds) {
    const result = await client.deleteCacheById(invalidId);
    assert.equal(result.kind, "failed");
  }
  assert.equal(fetchCalled, false);
});

test("zero caches and zero closed-PR caches complete cleanly with zero DELETE calls", async () => {
  for (const scenarioCaches of [
    [],
    [
      { id: 1, key: "main-only", ref: "refs/heads/main", size_in_bytes: 100 },
      { id: 2, key: "open-pr", ref: "refs/pull/5/merge", size_in_bytes: 200 },
    ],
  ]) {
    let deleteCount = 0;
    const fetchImpl = async (url, init) => {
      if (init.method === "DELETE") {
        deleteCount += 1;
        return new Response(null, { status: 204 });
      }
      if (url.includes("/actions/caches")) {
        return makeJsonResponse({
          total_count: scenarioCaches.length,
          actions_caches: scenarioCaches,
        });
      }
      return makeJsonResponse({ number: 5, state: "open" });
    };

    const stdout = createBufferWriter();
    const stderr = createBufferWriter();
    const exitCode = await runCli({
      argv: [],
      env: {
        GITHUB_TOKEN: "test-token",
        GITHUB_REPOSITORY: "Keita-0025/pinzoro-lab",
      },
      fetchImpl,
      writeStdout: stdout.write,
      writeStderr: stderr.write,
    });

    assert.equal(exitCode, 0);
    assert.equal(deleteCount, 0);
    assert.equal(stderr.read(), "");
  }
});

test("404 on DELETE is treated as already_deleted idempotently and remaining deletes continue", async () => {
  const deletedIds = [];
  const fetchImpl = async (url, init) => {
    if (init.method === "GET" && url.includes("/actions/caches")) {
      return makeJsonResponse({
        total_count: 3,
        actions_caches: [
          { id: 11, key: "c1", ref: "refs/pull/1/merge", size_in_bytes: 1000 },
          { id: 12, key: "c2", ref: "refs/pull/1/merge", size_in_bytes: 2000 },
          { id: 13, key: "c3", ref: "refs/pull/1/merge", size_in_bytes: 3000 },
        ],
      });
    }
    if (init.method === "GET" && url.includes("/pulls/1")) {
      return makeJsonResponse({ number: 1, state: "closed" });
    }
    if (init.method === "DELETE") {
      const id = Number(url.split("/").pop());
      deletedIds.push(id);
      if (id === 12) {
        return makeJsonResponse({ message: "Not Found" }, { status: 404 });
      }
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request: ${init.method} ${url}`);
  };

  const client = createGitHubApiClient({
    repository: "Keita-0025/pinzoro-lab",
    token: "test-token",
    fetchImpl,
  });
  const summary = await cleanupClosedPrCaches(client);

  assert.deepEqual(deletedIds, [11, 12, 13]);
  assert.deepEqual(
    summary.deletedCaches.map((item) => item.id),
    [11, 13],
  );
  assert.deepEqual(
    summary.alreadyDeletedCaches.map((item) => item.id),
    [12],
  );
  assert.equal(summary.failures.length, 0);
  assert.equal(summary.candidateBytes, 6000);
  assert.equal(summary.freedBytes, 4000);

  const stdout = createBufferWriter();
  const exitCode = await runCli({
    argv: [],
    env: {
      GITHUB_TOKEN: "test-token",
      GITHUB_REPOSITORY: "Keita-0025/pinzoro-lab",
    },
    fetchImpl,
    writeStdout: stdout.write,
    writeStderr: createBufferWriter().write,
  });
  assert.equal(exitCode, 0);
});

test("list failure aborts before any delete and returns exit code 1", async () => {
  let deleteAttempted = false;
  const fetchImpl = async (_url, init) => {
    if (init.method === "DELETE") {
      deleteAttempted = true;
    }
    return makeTextResponse("Service Unavailable", { status: 503 });
  };

  const stdout = createBufferWriter();
  const stderr = createBufferWriter();
  const exitCode = await runCli({
    argv: [],
    env: {
      GITHUB_TOKEN: "test-token",
      GITHUB_REPOSITORY: "Keita-0025/pinzoro-lab",
    },
    fetchImpl,
    writeStdout: stdout.write,
    writeStderr: stderr.write,
  });

  assert.equal(exitCode, 1);
  assert.equal(deleteAttempted, false);
  assert.match(stderr.read(), /HTTP 503/);
});

test("partial DELETE failures (500 and 403) continue remaining deletes and return exit code 1", async () => {
  const attemptedDeletes = [];
  const fetchImpl = async (url, init) => {
    if (init.method === "GET" && url.includes("/actions/caches")) {
      return makeJsonResponse({
        total_count: 3,
        actions_caches: [
          { id: 21, key: "k1", ref: "refs/pull/2/merge", size_in_bytes: 512 },
          { id: 22, key: "k2", ref: "refs/pull/2/merge", size_in_bytes: 1024 },
          { id: 23, key: "k3", ref: "refs/pull/2/merge", size_in_bytes: 2048 },
        ],
      });
    }
    if (init.method === "GET" && url.includes("/pulls/2")) {
      return makeJsonResponse({ number: 2, state: "closed" });
    }
    if (init.method === "DELETE") {
      const id = Number(url.split("/").pop());
      attemptedDeletes.push(id);
      if (id === 21) {
        return makeTextResponse("Server Error", { status: 500 });
      }
      if (id === 22) {
        return makeTextResponse("Forbidden", { status: 403 });
      }
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request: ${init.method} ${url}`);
  };

  const client = createGitHubApiClient({
    repository: "Keita-0025/pinzoro-lab",
    token: "test-token",
    fetchImpl,
  });
  const summary = await cleanupClosedPrCaches(client);

  assert.deepEqual(attemptedDeletes, [21, 22, 23]);
  assert.deepEqual(
    summary.deletedCaches.map((item) => item.id),
    [23],
  );
  assert.equal(summary.freedBytes, 2048);
  assert.deepEqual(
    summary.failures.map((item) => ({
      stage: item.stage,
      cacheId: item.cacheId,
      status: item.status,
    })),
    [
      { stage: "cache_delete", cacheId: 21, status: 500 },
      { stage: "cache_delete", cacheId: 22, status: 403 },
    ],
  );

  const stdout = createBufferWriter();
  const exitCode = await runCli({
    argv: [],
    env: {
      GITHUB_TOKEN: "test-token",
      GITHUB_REPOSITORY: "Keita-0025/pinzoro-lab",
    },
    fetchImpl,
    writeStdout: stdout.write,
    writeStderr: createBufferWriter().write,
  });
  assert.equal(exitCode, 1);
  assert.match(stdout.read(), /failures=2/);
});

test("dry-run mode performs zero DELETE calls and reports exact candidates and bytes", async () => {
  let deleteCount = 0;
  const fetchImpl = async (url, init) => {
    if (init.method === "DELETE") {
      deleteCount += 1;
      return new Response(null, { status: 204 });
    }
    if (url.includes("/actions/caches")) {
      return makeJsonResponse({
        total_count: 2,
        actions_caches: [
          { id: 31, key: "closed-a", ref: "refs/pull/7/merge", size_in_bytes: 1500 },
          { id: 32, key: "closed-b", ref: "refs/pull/7/merge", size_in_bytes: 2500 },
        ],
      });
    }
    return makeJsonResponse({ number: 7, state: "closed" });
  };

  const client = createGitHubApiClient({
    repository: "Keita-0025/pinzoro-lab",
    token: "test-token",
    fetchImpl,
  });
  const summary = await cleanupClosedPrCaches(client, { dryRun: true });

  assert.equal(deleteCount, 0);
  assert.equal(summary.dryRun, true);
  assert.equal(summary.candidateCaches.length, 2);
  assert.equal(summary.candidateBytes, 4000);
  assert.equal(summary.deletedCaches.length, 0);
  assert.equal(summary.freedBytes, 0);

  const markdown = formatSummaryMarkdown(summary);
  assert.match(markdown, /`dry-run`/);
  assert.match(markdown, /2 \(3\.91 KiB\)/);

  const stdoutFromFlag = createBufferWriter();
  const codeFlag = await runCli({
    argv: ["--dry-run"],
    env: {
      GITHUB_TOKEN: "test-token",
      GITHUB_REPOSITORY: "Keita-0025/pinzoro-lab",
    },
    fetchImpl,
    writeStdout: stdoutFromFlag.write,
    writeStderr: createBufferWriter().write,
  });

  const stdoutFromEnv = createBufferWriter();
  const codeEnv = await runCli({
    argv: [],
    env: {
      GH_TOKEN: "fallback-token",
      GITHUB_REPOSITORY: "Keita-0025/pinzoro-lab",
      DRY_RUN: "true",
    },
    fetchImpl,
    writeStdout: stdoutFromEnv.write,
    writeStderr: createBufferWriter().write,
  });

  assert.equal(codeFlag, 0);
  assert.equal(codeEnv, 0);
  assert.equal(deleteCount, 0);
  assert.match(stdoutFromFlag.read(), /mode=dry-run/);
  assert.match(stdoutFromEnv.read(), /mode=dry-run/);
});

test("runCli end-to-end against local HTTP server verifies headers, pagination, deletion, and summary file", async () => {
  const recordedRequests = [];
  const tempDir = mkdtempSync(join(tmpdir(), "pinzoro-cache-cleanup-"));
  const summaryPath = join(tempDir, "step-summary.md");

  const { server, baseUrl } = await startLocalServer((req, res) => {
    recordedRequests.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
    });

    const parsedUrl = new URL(req.url, "http://127.0.0.1");
    const pathname = parsedUrl.pathname;
    const page = parsedUrl.searchParams.get("page");

    if (req.method === "GET" && pathname === "/repos/Keita-0025/pinzoro-lab/actions/caches") {
      res.writeHead(200, {
        "content-type": "application/json",
        link: `<${baseUrl}/repositories/77777/actions/caches?per_page=100&page=2>; rel="next"`,
      });
      res.end(
        JSON.stringify({
          total_count: 3,
          actions_caches: [
            { id: 501, key: "same-key", ref: "refs/heads/main", size_in_bytes: 1024 * 1024 },
            {
              id: 502,
              key: "same-key",
              ref: "refs/pull/100/merge",
              size_in_bytes: 2 * 1024 * 1024,
            },
          ],
        }),
      );
      return;
    }

    if (req.method === "GET" && pathname === "/repositories/77777/actions/caches" && page === "2") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          total_count: 3,
          actions_caches: [
            { id: 503, key: "pr-101", ref: "refs/pull/101/merge", size_in_bytes: 1024 },
          ],
        }),
      );
      return;
    }

    if (req.method === "GET" && pathname === "/repos/Keita-0025/pinzoro-lab/pulls/100") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ number: 100, state: "closed" }));
      return;
    }

    if (req.method === "GET" && pathname === "/repos/Keita-0025/pinzoro-lab/pulls/101") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ number: 101, state: "open" }));
      return;
    }

    if (
      req.method === "DELETE" &&
      pathname === "/repos/Keita-0025/pinzoro-lab/actions/caches/502"
    ) {
      res.writeHead(204);
      res.end();
      return;
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ message: "Not Found" }));
  });

  try {
    const stdout = createBufferWriter();
    const stderr = createBufferWriter();
    const exitCode = await runCli({
      argv: [],
      env: {
        GITHUB_TOKEN: "secret-e2e-token",
        GITHUB_REPOSITORY: "Keita-0025/pinzoro-lab",
        GITHUB_API_URL: baseUrl,
        GITHUB_STEP_SUMMARY: summaryPath,
      },
      writeStdout: stdout.write,
      writeStderr: stderr.write,
    });

    assert.equal(exitCode, 0);
    assert.equal(stderr.read(), "");
    assert.match(stdout.read(), /pages=2 total=3/);
    assert.match(stdout.read(), /deleted=1 \(2\.00 MiB\)/);

    for (const recorded of recordedRequests) {
      assert.equal(recorded.headers.authorization, "Bearer secret-e2e-token");
      assert.equal(recorded.headers.accept, "application/vnd.github+json");
      assert.equal(recorded.headers["x-github-api-version"], "2022-11-28");
      assert.equal(recorded.headers["user-agent"], "pinzoro-lab-cleanup-closed-pr-caches");
    }

    const deleteRequests = recordedRequests.filter((item) => item.method === "DELETE");
    assert.deepEqual(
      deleteRequests.map((item) => item.url),
      ["/repos/Keita-0025/pinzoro-lab/actions/caches/502"],
    );

    const summaryContent = readFileSync(summaryPath, "utf8");
    assert.match(summaryContent, /## Closed PR Cache Cleanup Summary/);
    assert.match(summaryContent, /`execute`/);
    assert.match(summaryContent, /\| 取得ページ数 \| 2 \|/);
    assert.match(summaryContent, /\| 削除完了 \| 1 \(2\.00 MiB\) \|/);
  } finally {
    await closeServer(server);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("runCli end-to-end returns exit code 1 and writes Failures section when PR lookup fails with 500", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "pinzoro-cache-cleanup-err-"));
  const summaryPath = join(tempDir, "step-summary.md");
  const deletedUrls = [];

  const { server, baseUrl } = await startLocalServer((req, res) => {
    const pathname = new URL(req.url, "http://127.0.0.1").pathname;

    if (req.method === "GET" && pathname === "/repos/Keita-0025/pinzoro-lab/actions/caches") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          total_count: 2,
          actions_caches: [
            { id: 601, key: "closed-ok", ref: "refs/pull/200/merge", size_in_bytes: 500 },
            { id: 602, key: "lookup-500", ref: "refs/pull/201/merge", size_in_bytes: 700 },
          ],
        }),
      );
      return;
    }

    if (req.method === "GET" && pathname === "/repos/Keita-0025/pinzoro-lab/pulls/200") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ number: 200, state: "closed" }));
      return;
    }

    if (req.method === "GET" && pathname === "/repos/Keita-0025/pinzoro-lab/pulls/201") {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("upstream error");
      return;
    }

    if (req.method === "DELETE") {
      deletedUrls.push(pathname);
      res.writeHead(204);
      res.end();
      return;
    }

    res.writeHead(404);
    res.end();
  });

  try {
    const stdout = createBufferWriter();
    const stderr = createBufferWriter();
    const exitCode = await runCli({
      argv: [],
      env: {
        GITHUB_TOKEN: "secret-e2e-token",
        GITHUB_REPOSITORY: "Keita-0025/pinzoro-lab",
        GITHUB_API_URL: baseUrl,
        GITHUB_STEP_SUMMARY: summaryPath,
      },
      writeStdout: stdout.write,
      writeStderr: stderr.write,
    });

    assert.equal(exitCode, 1);
    assert.deepEqual(deletedUrls, ["/repos/Keita-0025/pinzoro-lab/actions/caches/601"]);
    const summaryContent = readFileSync(summaryPath, "utf8");
    assert.match(summaryContent, /### Failures/);
    assert.match(summaryContent, /\[pr_lookup\] PR #201 \(HTTP 500\)/);
  } finally {
    await closeServer(server);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("parseNextLinkUrl supports path-prefixed apiBaseUrl, relative links, and rejects malformed or other-repo paths", () => {
  const gheBase = "https://ghe.example.com/api/v3";

  assert.equal(
    parseNextLinkUrl(
      '<https://ghe.example.com/api/v3/repositories/42/actions/caches?per_page=100&page=2>; rel="next"',
      gheBase,
      "Keita-0025/pinzoro-lab",
    ),
    "https://ghe.example.com/api/v3/repositories/42/actions/caches?per_page=100&page=2",
  );

  assert.equal(
    parseNextLinkUrl(
      '<repositories/42/actions/caches?per_page=100&page=2>; rel="next"',
      gheBase,
      "Keita-0025/pinzoro-lab",
    ),
    "https://ghe.example.com/api/v3/repositories/42/actions/caches?per_page=100&page=2",
  );

  assert.throws(
    () => parseNextLinkUrl('<http://[invalid>; rel="next"', gheBase),
    /Invalid rel="next" URL/,
  );

  assert.throws(
    () =>
      parseNextLinkUrl(
        '<https://ghe.example.com/repositories/42/actions/caches?page=2>; rel="next"',
        gheBase,
      ),
    /unexpected rel="next" path/i,
  );

  assert.throws(
    () =>
      parseNextLinkUrl(
        '<https://api.github.com/repos/other/repo/actions/caches?page=2>; rel="next"',
        "https://api.github.com",
        "Keita-0025/pinzoro-lab",
      ),
    /unexpected rel="next" path/i,
  );
});

test("listAllCaches handles maxPages boundary, cyclic Link headers, and page-2 failures without deleting", async () => {
  const exactClient = createGitHubApiClient({
    repository: "Keita-0025/pinzoro-lab",
    token: "test-token",
    maxPages: 1,
    fetchImpl: async () =>
      makeJsonResponse({
        total_count: 1,
        actions_caches: [{ id: 1, key: "k1", ref: "refs/heads/main", size_in_bytes: 10 }],
      }),
  });
  const exactResult = await exactClient.listAllCaches();
  assert.equal(exactResult.pagesFetched, 1);

  const cyclicClient = createGitHubApiClient({
    repository: "Keita-0025/pinzoro-lab",
    token: "test-token",
    maxPages: 10,
    fetchImpl: async (url) =>
      makeJsonResponse(
        { total_count: 2, actions_caches: [] },
        { headers: { link: `<${url}>; rel="next"` } },
      ),
  });
  await assert.rejects(() => cyclicClient.listAllCaches(), /pagination loop/i);

  for (const makePage2Response of [
    () => makeTextResponse("Bad\nGateway\n502", { status: 502 }),
    () => makeTextResponse("{invalid json", { status: 200 }),
    () => makeJsonResponse({ total_count: 2 }),
  ]) {
    let deleteCount = 0;
    let callIndex = 0;
    const client = createGitHubApiClient({
      repository: "Keita-0025/pinzoro-lab",
      token: "test-token",
      fetchImpl: async (_url, init) => {
        if (init.method === "DELETE") {
          deleteCount += 1;
          return new Response(null, { status: 204 });
        }
        callIndex += 1;
        if (callIndex === 1) {
          return makeJsonResponse(
            {
              total_count: 2,
              actions_caches: [
                { id: 10, key: "closed", ref: "refs/pull/1/merge", size_in_bytes: 100 },
              ],
            },
            {
              headers: {
                link: '<https://api.github.com/repositories/1/actions/caches?page=2>; rel="next"',
              },
            },
          );
        }
        return makePage2Response();
      },
    });
    await assert.rejects(() => cleanupClosedPrCaches(client));
    assert.equal(deleteCount, 0);
  }
});

test("PR lookup 401/403/429/invalid JSON and DELETE network error or HTTP 200 are handled safely", async () => {
  const deletedIds = [];
  const prHandlers = new Map([
    [1, () => makeTextResponse("Unauthorized\nline2", { status: 401 })],
    [2, () => makeTextResponse("Forbidden", { status: 403 })],
    [3, () => makeTextResponse("Rate limited", { status: 429 })],
    [4, () => makeTextResponse("not-json", { status: 200 })],
    [5, () => makeJsonResponse({ number: 5, state: "closed" })],
  ]);

  const fetchImpl = async (url, init) => {
    if (init.method === "GET" && url.includes("/actions/caches")) {
      return makeJsonResponse({
        total_count: 6,
        actions_caches: [
          { id: 1, key: "k1", ref: "refs/pull/1/merge", size_in_bytes: 100 },
          { id: 2, key: "k2", ref: "refs/pull/2/merge", size_in_bytes: 100 },
          { id: 3, key: "k3", ref: "refs/pull/3/merge", size_in_bytes: 100 },
          { id: 4, key: "k4", ref: "refs/pull/4/merge", size_in_bytes: 100 },
          { id: 5, key: "k5", ref: "refs/pull/5/merge", size_in_bytes: 250 },
          { id: 6, key: "k6", ref: "refs/pull/5/merge", size_in_bytes: 350 },
        ],
      });
    }
    if (init.method === "GET" && url.includes("/pulls/")) {
      const prNumber = Number(url.split("/pulls/")[1]);
      return prHandlers.get(prNumber)();
    }
    if (init.method === "DELETE") {
      const id = Number(url.split("/").pop());
      deletedIds.push(id);
      if (id === 5) {
        return makeJsonResponse({ ok: true }, { status: 200 });
      }
      throw new Error("connection reset");
    }
    throw new Error(`Unexpected request: ${init.method} ${url}`);
  };

  const client = createGitHubApiClient({
    repository: "Keita-0025/pinzoro-lab",
    token: "test-token",
    fetchImpl,
  });
  const summary = await cleanupClosedPrCaches(client);

  assert.deepEqual(deletedIds, [5, 6]);
  assert.deepEqual(
    summary.deletedCaches.map((item) => item.id),
    [5],
  );
  assert.equal(summary.freedBytes, 250);
  assert.equal(summary.excludedUnknownPr, 4);
  assert.equal(summary.failures.length, 5);
  assert.equal(summary.failures[0].detail, "Unauthorized line2");
});

test("createGitHubApiClient rejects invalid repository, missing token, and invalid apiBaseUrl", () => {
  assert.throws(
    () => createGitHubApiClient({ repository: "../admin", token: "tok" }),
    /Invalid repository/,
  );
  assert.throws(
    () => createGitHubApiClient({ repository: "owner/..", token: "tok" }),
    /Invalid repository/,
  );
  assert.throws(
    () => createGitHubApiClient({ repository: "Keita-0025/pinzoro-lab", token: "" }),
    /Missing GitHub API token/,
  );
  assert.throws(
    () =>
      createGitHubApiClient({
        repository: "Keita-0025/pinzoro-lab",
        token: "tok",
        apiBaseUrl: "ftp://api.github.com",
      }),
    /Unsupported API URL protocol/,
  );
  assert.throws(
    () =>
      createGitHubApiClient({
        repository: "Keita-0025/pinzoro-lab",
        token: "tok",
        apiBaseUrl: "https://api.github.com?foo=bar",
      }),
    /Invalid API base URL/,
  );
});

test("direct CLI execution works through a symlink and writes fatal step summary on error", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "pinzoro-cache-symlink-"));
  const symlinkPath = join(tempDir, "cleanup-link.mjs");
  const summaryPath = join(tempDir, "step-summary.md");
  const scriptPath = resolve(".github/scripts/cleanup-closed-pr-caches.mjs");
  symlinkSync(scriptPath, symlinkPath);

  const { server, baseUrl } = await startLocalServer((req, res) => {
    const pathname = new URL(req.url, "http://127.0.0.1").pathname;
    if (
      req.method === "GET" &&
      pathname === "/api/v3/repos/Keita-0025/pinzoro-lab/actions/caches"
    ) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ total_count: 0, actions_caches: [] }));
      return;
    }
    res.writeHead(500, { "content-type": "text/plain" });
    res.end("error");
  });

  try {
    const { stdout } = await execFileAsync(process.execPath, [symlinkPath, "--dry-run"], {
      env: {
        ...process.env,
        GITHUB_TOKEN: "test-token",
        GITHUB_REPOSITORY: "Keita-0025/pinzoro-lab",
        GITHUB_API_URL: `${baseUrl}/api/v3`,
        GITHUB_STEP_SUMMARY: summaryPath,
      },
      encoding: "utf8",
    });
    assert.match(stdout, /mode=dry-run pages=1 total=0/);

    const fatalSummaryPath = join(tempDir, "fatal-summary.md");
    const stderr = createBufferWriter();
    const fatalCode = await runCli({
      argv: ["--dry-run"],
      env: {
        GITHUB_TOKEN: "",
        GITHUB_REPOSITORY: "Keita-0025/pinzoro-lab",
        GITHUB_STEP_SUMMARY: fatalSummaryPath,
      },
      writeStdout: createBufferWriter().write,
      writeStderr: stderr.write,
    });
    assert.equal(fatalCode, 1);
    assert.match(readFileSync(fatalSummaryPath, "utf8"), /fatal error: Missing GitHub API token/);
  } finally {
    await closeServer(server);
    rmSync(tempDir, { recursive: true, force: true });
  }
});
