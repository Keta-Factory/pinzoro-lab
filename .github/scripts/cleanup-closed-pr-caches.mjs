import { appendFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const PR_MERGE_REF_PATTERN = /^refs\/pull\/([1-9]\d*)\/merge$/;
const REPOSITORY_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const CACHE_LIST_PATH_PATTERN = /^\/(?:repos\/[^/]+\/[^/]+|repositories\/\d+)\/actions\/caches$/;
const LINK_ENTRY_PATTERN = /<([^>]+)>((?:\s*;\s*[^,;]+)*)/g;

const DEFAULT_API_BASE_URL = "https://api.github.com";
const DEFAULT_PER_PAGE = 100;
const DEFAULT_MAX_PAGES = 100;
const DEFAULT_TIMEOUT_MS = 30_000;
const GITHUB_API_VERSION = "2022-11-28";
const USER_AGENT = "pinzoro-lab-cleanup-closed-pr-caches";

function isPositiveSafeInteger(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function formatErrorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function extractCacheSize(cache) {
  const size = cache.size_in_bytes;
  if (typeof size === "number" && Number.isFinite(size) && size >= 0) {
    return size;
  }
  return 0;
}

function hasRelNext(paramsPart) {
  const params = paramsPart.split(";");
  for (const rawParam of params) {
    const trimmed = rawParam.trim();
    if (!trimmed) {
      continue;
    }
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = trimmed.slice(0, eqIndex).trim().toLowerCase();
    if (key !== "rel") {
      continue;
    }
    const rawValue = trimmed.slice(eqIndex + 1).trim();
    const unquoted =
      rawValue.startsWith('"') && rawValue.endsWith('"') && rawValue.length >= 2
        ? rawValue.slice(1, -1)
        : rawValue;
    const relTokens = unquoted.split(/\s+/).map((token) => token.toLowerCase());
    if (relTokens.includes("next")) {
      return true;
    }
  }
  return false;
}

export function parsePullRequestMergeRef(ref) {
  if (typeof ref !== "string") {
    return null;
  }
  const match = PR_MERGE_REF_PATTERN.exec(ref);
  if (!match) {
    return null;
  }
  const prNumber = Number(match[1]);
  return isPositiveSafeInteger(prNumber) ? prNumber : null;
}

function isAllowedCacheListPath(relativePathname, encodedRepoPath) {
  if (!CACHE_LIST_PATH_PATTERN.test(relativePathname)) {
    return false;
  }
  if (encodedRepoPath && relativePathname.startsWith("/repos/")) {
    return relativePathname === `/repos/${encodedRepoPath}/actions/caches`;
  }
  return true;
}

function validateNextLinkTarget(rawTarget, baseUrl, basePath, resolutionBase, encodedRepoPath) {
  let nextUrl;
  try {
    nextUrl = new URL(rawTarget, resolutionBase);
  } catch {
    throw new Error(`Invalid rel="next" URL in Link header: ${rawTarget}`);
  }

  if (nextUrl.origin !== baseUrl.origin) {
    throw new Error(
      `Rejected cross-origin rel="next" URL: expected ${baseUrl.origin}, got ${nextUrl.origin}`,
    );
  }

  if (basePath && !nextUrl.pathname.startsWith(`${basePath}/`)) {
    throw new Error(`Rejected unexpected rel="next" path: ${nextUrl.pathname}`);
  }

  const relativePathname = basePath ? nextUrl.pathname.slice(basePath.length) : nextUrl.pathname;
  if (!isAllowedCacheListPath(relativePathname, encodedRepoPath)) {
    throw new Error(`Rejected unexpected rel="next" path: ${nextUrl.pathname}`);
  }

  return nextUrl.toString();
}

export function parseNextLinkUrl(
  linkHeader,
  apiBaseUrl = DEFAULT_API_BASE_URL,
  encodedRepoPath = "",
) {
  if (typeof linkHeader !== "string" || linkHeader.trim() === "") {
    return null;
  }

  const baseUrl = new URL(apiBaseUrl);
  const basePath = baseUrl.pathname.replace(/\/+$/, "");
  const resolutionBase = new URL(`${basePath}/`, baseUrl.origin);
  const matcher = new RegExp(LINK_ENTRY_PATTERN.source, "g");

  for (const match of linkHeader.matchAll(matcher)) {
    if (!hasRelNext(match[2] ?? "")) {
      continue;
    }
    return validateNextLinkTarget(
      match[1].trim(),
      baseUrl,
      basePath,
      resolutionBase,
      encodedRepoPath,
    );
  }

  return null;
}

async function cancelResponseBody(response) {
  await response.body?.cancel().catch(() => undefined);
}

async function readResponseDetail(response) {
  try {
    const text = await response.text();
    return text.replace(/\s+/g, " ").trim().slice(0, 300);
  } catch {
    return "";
  }
}

function appendDeduplicatedCaches(items, seenIds, target) {
  for (const item of items) {
    if (item && typeof item === "object" && isPositiveSafeInteger(item.id)) {
      if (seenIds.has(item.id)) {
        continue;
      }
      seenIds.add(item.id);
    }
    target.push(item);
  }
}

function isValidRepository(repository) {
  if (typeof repository !== "string" || !REPOSITORY_PATTERN.test(repository)) {
    return false;
  }
  const [owner, repo] = repository.split("/");
  return owner !== "." && owner !== ".." && repo !== "." && repo !== "..";
}

function validateClientOptions({ repository, token, apiBaseUrl, perPage, maxPages, timeoutMs }) {
  if (!isValidRepository(repository)) {
    throw new Error(`Invalid repository format: ${String(repository)}`);
  }
  if (typeof token !== "string" || token.trim() === "") {
    throw new Error("Missing GitHub API token");
  }
  if (!isPositiveSafeInteger(perPage)) {
    throw new Error(`Invalid perPage: ${String(perPage)}`);
  }
  if (!isPositiveSafeInteger(maxPages)) {
    throw new Error(`Invalid maxPages: ${String(maxPages)}`);
  }
  if (!isPositiveSafeInteger(timeoutMs)) {
    throw new Error(`Invalid timeoutMs: ${String(timeoutMs)}`);
  }
  const parsedBaseUrl = new URL(apiBaseUrl);
  if (parsedBaseUrl.protocol !== "https:" && parsedBaseUrl.protocol !== "http:") {
    throw new Error(`Unsupported API URL protocol: ${parsedBaseUrl.protocol}`);
  }
  if (parsedBaseUrl.search !== "" || parsedBaseUrl.hash !== "") {
    throw new Error(`Invalid API base URL: ${apiBaseUrl}`);
  }
  return parsedBaseUrl.toString().replace(/\/+$/, "");
}

function parsePullRequestPayload(data, prNumber) {
  if (!data || typeof data !== "object" || data.number !== prNumber) {
    return {
      kind: "unknown",
      reason: "invalid_response",
      status: 200,
      detail: `Pull request number mismatch for PR #${prNumber}`,
    };
  }
  if (data.state === "closed") {
    return { kind: "closed" };
  }
  if (data.state === "open") {
    return { kind: "open" };
  }
  return {
    kind: "unknown",
    reason: "invalid_response",
    status: 200,
    detail: `Unexpected PR state for PR #${prNumber}: ${String(data.state)}`,
  };
}

export function createGitHubApiClient({
  repository,
  token,
  apiBaseUrl = DEFAULT_API_BASE_URL,
  fetchImpl = fetch,
  perPage = DEFAULT_PER_PAGE,
  maxPages = DEFAULT_MAX_PAGES,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const normalizedBaseUrl = validateClientOptions({
    repository,
    token,
    apiBaseUrl,
    perPage,
    maxPages,
    timeoutMs,
  });

  const [owner, repo] = repository.split("/");
  const encodedRepoPath = `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  function buildHeaders() {
    return {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": GITHUB_API_VERSION,
      "User-Agent": USER_AGENT,
      Authorization: `Bearer ${token}`,
    };
  }

  function buildCacheListUrl(page) {
    return `${normalizedBaseUrl}/repos/${encodedRepoPath}/actions/caches?per_page=${perPage}&page=${page}`;
  }

  async function fetchCachesPage(url) {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: buildHeaders(),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status !== 200) {
      const detail = await readResponseDetail(response);
      throw new Error(`Failed to list caches (HTTP ${response.status}): ${detail}`);
    }

    let data;
    try {
      data = await response.json();
    } catch (error) {
      throw new Error(`Invalid JSON while listing caches: ${formatErrorMessage(error)}`);
    }

    if (!data || typeof data !== "object" || !Array.isArray(data.actions_caches)) {
      throw new Error("Unexpected cache list response: missing actions_caches array");
    }

    const linkHeader = response.headers?.get?.("link") ?? null;
    return {
      items: data.actions_caches,
      totalCount: data.total_count,
      linkHeader,
    };
  }

  function resolveNextCachePageUrl(pageResult, pagesFetched, fetchedRawCount) {
    if (typeof pageResult.linkHeader === "string" && pageResult.linkHeader.trim() !== "") {
      return parseNextLinkUrl(pageResult.linkHeader, normalizedBaseUrl, encodedRepoPath);
    }
    const hasMoreByCount =
      pageResult.items.length === perPage &&
      typeof pageResult.totalCount === "number" &&
      fetchedRawCount < pageResult.totalCount;
    return hasMoreByCount ? buildCacheListUrl(pagesFetched + 1) : null;
  }

  async function listAllCaches() {
    const caches = [];
    const seenIds = new Set();
    const visitedUrls = new Set();
    let pagesFetched = 0;
    let fetchedRawCount = 0;
    let nextUrl = buildCacheListUrl(1);

    while (nextUrl !== null) {
      if (visitedUrls.has(nextUrl)) {
        throw new Error(`Detected pagination loop while listing caches: ${nextUrl}`);
      }
      if (pagesFetched >= maxPages) {
        throw new Error(`Exceeded maxPages (${maxPages}) while listing caches`);
      }

      visitedUrls.add(nextUrl);
      const pageResult = await fetchCachesPage(nextUrl);
      pagesFetched += 1;
      fetchedRawCount += pageResult.items.length;
      appendDeduplicatedCaches(pageResult.items, seenIds, caches);
      nextUrl = resolveNextCachePageUrl(pageResult, pagesFetched, fetchedRawCount);
    }

    return { caches, pagesFetched };
  }

  async function getPullRequestStatus(prNumber) {
    if (!isPositiveSafeInteger(prNumber)) {
      return {
        kind: "unknown",
        reason: "invalid_response",
        detail: `Invalid PR number: ${String(prNumber)}`,
      };
    }

    const url = `${normalizedBaseUrl}/repos/${encodedRepoPath}/pulls/${prNumber}`;
    let response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: buildHeaders(),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      return {
        kind: "unknown",
        reason: "network_error",
        detail: formatErrorMessage(error),
      };
    }

    if (response.status === 404) {
      await cancelResponseBody(response);
      return {
        kind: "unknown",
        reason: "not_found",
        status: 404,
        detail: `Pull request #${prNumber} not found`,
      };
    }

    if (response.status !== 200) {
      const detail = await readResponseDetail(response);
      return {
        kind: "unknown",
        reason: "http_error",
        status: response.status,
        detail: detail || `HTTP ${response.status}`,
      };
    }

    let data;
    try {
      data = await response.json();
    } catch (error) {
      return {
        kind: "unknown",
        reason: "invalid_response",
        status: 200,
        detail: `Invalid JSON for PR #${prNumber}: ${formatErrorMessage(error)}`,
      };
    }

    return parsePullRequestPayload(data, prNumber);
  }

  async function deleteCacheById(cacheId) {
    if (!isPositiveSafeInteger(cacheId)) {
      return {
        kind: "failed",
        detail: `Invalid cache ID: ${String(cacheId)}`,
      };
    }

    const url = `${normalizedBaseUrl}/repos/${encodedRepoPath}/actions/caches/${cacheId}`;
    let response;
    try {
      response = await fetchImpl(url, {
        method: "DELETE",
        headers: buildHeaders(),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      return {
        kind: "failed",
        detail: formatErrorMessage(error),
      };
    }

    if (response.status === 200 || response.status === 204) {
      await cancelResponseBody(response);
      return { kind: "deleted" };
    }

    if (response.status === 404) {
      await cancelResponseBody(response);
      return { kind: "already_deleted" };
    }

    const detail = await readResponseDetail(response);
    return {
      kind: "failed",
      status: response.status,
      detail: detail || `HTTP ${response.status}`,
    };
  }

  return {
    listAllCaches,
    getPullRequestStatus,
    deleteCacheById,
  };
}

async function lookupPrStatusCached(client, prStatusCache, prNumber) {
  if (prStatusCache.has(prNumber)) {
    return prStatusCache.get(prNumber);
  }
  const status = await client.getPullRequestStatus(prNumber);
  prStatusCache.set(prNumber, status);
  return status;
}

function buildCacheCandidate(cache, prNumber) {
  return {
    id: cache.id,
    key: typeof cache.key === "string" ? cache.key : "",
    ref: cache.ref,
    prNumber,
    sizeInBytes: extractCacheSize(cache),
  };
}

function recordUnknownPrStatus(state, prNumber, status) {
  state.excludedUnknownPr += 1;
  if (status.reason === "not_found" || state.recordedPrFailures.has(prNumber)) {
    return;
  }
  state.recordedPrFailures.add(prNumber);
  state.failures.push({
    stage: "pr_lookup",
    prNumber,
    reason: status.reason,
    status: status.status,
    detail: status.detail,
  });
}

async function classifyCaches(client, caches) {
  const state = {
    excludedNonPrMerge: 0,
    excludedInvalidCache: 0,
    excludedOpenPr: 0,
    excludedUnknownPr: 0,
    candidateCaches: [],
    candidateBytes: 0,
    failures: [],
    recordedPrFailures: new Set(),
  };
  const prStatusCache = new Map();

  for (const cache of caches) {
    if (!cache || typeof cache !== "object" || !isPositiveSafeInteger(cache.id)) {
      state.excludedInvalidCache += 1;
      continue;
    }

    const prNumber = parsePullRequestMergeRef(cache.ref);
    if (prNumber === null) {
      state.excludedNonPrMerge += 1;
      continue;
    }

    const status = await lookupPrStatusCached(client, prStatusCache, prNumber);
    if (status.kind === "closed") {
      const candidate = buildCacheCandidate(cache, prNumber);
      state.candidateCaches.push(candidate);
      state.candidateBytes += candidate.sizeInBytes;
    } else if (status.kind === "open") {
      state.excludedOpenPr += 1;
    } else {
      recordUnknownPrStatus(state, prNumber, status);
    }
  }

  return state;
}

async function deleteCandidatesSequentially(client, candidateCaches, failures) {
  const deletedCaches = [];
  const alreadyDeletedCaches = [];
  let freedBytes = 0;

  for (const candidate of candidateCaches) {
    const result = await client.deleteCacheById(candidate.id);
    if (result.kind === "deleted") {
      deletedCaches.push(candidate);
      freedBytes += candidate.sizeInBytes;
    } else if (result.kind === "already_deleted") {
      alreadyDeletedCaches.push(candidate);
    } else {
      failures.push({
        stage: "cache_delete",
        cacheId: candidate.id,
        prNumber: candidate.prNumber,
        status: result.status,
        detail: result.detail,
      });
    }
  }

  return { deletedCaches, alreadyDeletedCaches, freedBytes };
}

export async function cleanupClosedPrCaches(client, { dryRun = false } = {}) {
  const { caches, pagesFetched } = await client.listAllCaches();
  const classified = await classifyCaches(client, caches);

  let deletedCaches = [];
  let alreadyDeletedCaches = [];
  let freedBytes = 0;

  if (!dryRun) {
    const deletionResult = await deleteCandidatesSequentially(
      client,
      classified.candidateCaches,
      classified.failures,
    );
    deletedCaches = deletionResult.deletedCaches;
    alreadyDeletedCaches = deletionResult.alreadyDeletedCaches;
    freedBytes = deletionResult.freedBytes;
  }

  return {
    dryRun: Boolean(dryRun),
    pagesFetched,
    totalCaches: caches.length,
    excludedNonPrMerge: classified.excludedNonPrMerge,
    excludedInvalidCache: classified.excludedInvalidCache,
    excludedOpenPr: classified.excludedOpenPr,
    excludedUnknownPr: classified.excludedUnknownPr,
    candidateCaches: classified.candidateCaches,
    deletedCaches,
    alreadyDeletedCaches,
    failures: classified.failures,
    candidateBytes: classified.candidateBytes,
    freedBytes,
  };
}

function formatBytes(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let unitIndex = -1;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(2)} ${units[unitIndex]}`;
}

function formatFailureLine(failure) {
  if (failure.stage === "pr_lookup") {
    const statusText = failure.status ? ` (HTTP ${failure.status})` : "";
    return `- [pr_lookup] PR #${failure.prNumber}${statusText}: ${failure.detail}`;
  }
  const statusText = failure.status ? ` (HTTP ${failure.status})` : "";
  return `- [cache_delete] cache #${failure.cacheId} (PR #${failure.prNumber})${statusText}: ${failure.detail}`;
}

export function formatSummaryMarkdown(summary) {
  const modeLabel = summary.dryRun ? "dry-run" : "execute";
  const lines = [
    "## Closed PR Cache Cleanup Summary",
    "",
    "| 項目 | 件数 / 値 |",
    "| --- | --- |",
    `| 実行モード | \`${modeLabel}\` |`,
    `| 取得ページ数 | ${summary.pagesFetched} |`,
    `| 総キャッシュ数 | ${summary.totalCaches} |`,
    `| 削除対象（終了済みPR） | ${summary.candidateCaches.length} (${formatBytes(summary.candidateBytes)}) |`,
    `| 削除完了 | ${summary.deletedCaches.length} (${formatBytes(summary.freedBytes)}) |`,
    `| 削除済み競合 (404) | ${summary.alreadyDeletedCaches.length} |`,
    `| 除外: PR merge以外 | ${summary.excludedNonPrMerge} |`,
    `| 除外: Open PR | ${summary.excludedOpenPr} |`,
    `| 除外: 状態不明PR | ${summary.excludedUnknownPr} |`,
    `| 除外: 不正キャッシュ | ${summary.excludedInvalidCache} |`,
    `| エラー件数 | ${summary.failures.length} |`,
  ];

  if (summary.failures.length > 0) {
    lines.push("", "### Failures", "");
    for (const failure of summary.failures) {
      lines.push(formatFailureLine(failure));
    }
  }

  return lines.join("\n");
}

function formatStdoutReport(summary) {
  const modeLabel = summary.dryRun ? "dry-run" : "execute";
  const lines = [
    `[cleanup-closed-pr-caches] mode=${modeLabel} pages=${summary.pagesFetched} total=${summary.totalCaches}`,
    `candidates=${summary.candidateCaches.length} (${formatBytes(summary.candidateBytes)}) deleted=${summary.deletedCaches.length} (${formatBytes(summary.freedBytes)}) already_deleted=${summary.alreadyDeletedCaches.length}`,
    `excluded: non_pr_merge=${summary.excludedNonPrMerge} open_pr=${summary.excludedOpenPr} unknown_pr=${summary.excludedUnknownPr} invalid=${summary.excludedInvalidCache} failures=${summary.failures.length}`,
  ];
  for (const failure of summary.failures) {
    lines.push(formatFailureLine(failure));
  }
  return `${lines.join("\n")}\n`;
}

function appendStepSummary(summaryPath, markdown, writeStderr) {
  if (!summaryPath) {
    return;
  }
  try {
    appendFileSync(summaryPath, `${markdown}\n`, "utf8");
  } catch (error) {
    writeStderr(`[cleanup-closed-pr-caches] summary write error: ${formatErrorMessage(error)}\n`);
  }
}

export async function runCli({
  argv = process.argv.slice(2),
  env = process.env,
  fetchImpl = fetch,
  writeStdout = (text) => process.stdout.write(text),
  writeStderr = (text) => process.stderr.write(text),
} = {}) {
  const dryRun = argv.includes("--dry-run") || env.DRY_RUN === "true";
  const token = env.GITHUB_TOKEN || env.GH_TOKEN || "";
  const repository = env.GITHUB_REPOSITORY || "";
  const apiBaseUrl = env.GITHUB_API_URL || DEFAULT_API_BASE_URL;

  try {
    const client = createGitHubApiClient({ repository, token, apiBaseUrl, fetchImpl });
    const summary = await cleanupClosedPrCaches(client, { dryRun });
    writeStdout(formatStdoutReport(summary));
    appendStepSummary(env.GITHUB_STEP_SUMMARY, formatSummaryMarkdown(summary), writeStderr);
    return summary.failures.length === 0 ? 0 : 1;
  } catch (error) {
    const message = formatErrorMessage(error);
    writeStderr(`[cleanup-closed-pr-caches] fatal error: ${message}\n`);
    appendStepSummary(
      env.GITHUB_STEP_SUMMARY,
      `## Closed PR Cache Cleanup Summary\n\n- fatal error: ${message}`,
      writeStderr,
    );
    return 1;
  }
}

function isDirectExecution() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isDirectExecution()) {
  const exitCode = await runCli();
  process.exitCode = exitCode;
}
