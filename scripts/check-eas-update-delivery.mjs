import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseWorkflowYaml as parseYaml } from "./lib/parse-workflow-yaml.mjs";

const DEFAULT_WORKFLOW = ".github/workflows/eas-update-preview.yml";
const UPDATE_COMMAND =
  "eas update --channel preview --environment preview --auto --non-interactive";

function buildEnv(overrides = {}) {
  const env = { ...process.env, EXPO_NO_DOTENV: "1" };
  delete env.EXPO_UPDATE_RUNTIME_POLICY;
  for (const [k, v] of Object.entries(overrides)) {
    if (v !== undefined) env[k] = String(v);
  }
  return env;
}

function runJson(rootDir, args, envOverrides) {
  const out = execFileSync(process.execPath, args, {
    cwd: rootDir,
    env: buildEnv(envOverrides),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(out.trim());
}

function toList(value) {
  if (Array.isArray(value)) return value.map(String);
  return typeof value === "string" && value.trim() ? [value.trim()] : [];
}

function hasDependency(jobs, fromId, targetId, seen = new Set()) {
  if (seen.has(fromId)) return false;
  seen.add(fromId);
  for (const dep of toList(jobs[fromId]?.needs)) {
    if (dep === targetId || hasDependency(jobs, dep, targetId, seen)) return true;
  }
  return false;
}

function extractJobEntries(jobId, job, workflowEnv) {
  if (!job || typeof job !== "object" || job.if !== undefined) return [];
  const jobEnv = { ...workflowEnv, ...(job.env ?? {}) };
  const steps = Array.isArray(job.steps) ? job.steps : [];
  return steps.flatMap((step) => {
    if (
      step?.if !== undefined ||
      typeof step?.run !== "string" ||
      step.run.trim() !== UPDATE_COMMAND
    ) {
      return [];
    }
    return [{ jobId, env: { ...jobEnv, ...(step.env ?? {}) } }];
  });
}

function extractActiveUpdateJobs(workflow) {
  const workflowEnv = workflow.env ?? {};
  return Object.entries(workflow.jobs ?? {}).flatMap(([jobId, job]) =>
    extractJobEntries(jobId, job, workflowEnv),
  );
}

function resolveRuntime(rootDir, platform, env) {
  const cli = path.join(rootDir, "node_modules/expo-updates/bin/cli.js");
  return runJson(
    rootDir,
    [cli, "runtimeversion:resolve", "--platform", platform, "--workflow", "managed"],
    env,
  );
}

function assertFailClosed(rootDir) {
  const expoCli = path.join(rootDir, "node_modules/expo/bin/cli");
  try {
    execFileSync(process.execPath, [expoCli, "config", "--type", "public", "--json"], {
      cwd: rootDir,
      env: buildEnv({ EXPO_UPDATE_RUNTIME_POLICY: "invalid-policy" }),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (err) {
    const text = `${err.stdout ?? ""}\n${err.stderr ?? ""}`;
    if (text.includes("Unsupported EXPO_UPDATE_RUNTIME_POLICY")) return;
    throw new Error(`Unexpected error for invalid policy: ${text.trim()}`);
  }
  throw new Error("Expected invalid EXPO_UPDATE_RUNTIME_POLICY to fail closed.");
}

function evaluateEntry(rootDir, entry, baseline, expectedSdkRuntime) {
  const expoCli = path.join(rootDir, "node_modules/expo/bin/cli");
  const config = runJson(rootDir, [expoCli, "config", "--type", "public", "--json"], entry.env);
  const policy = config.runtimeVersion?.policy;
  const android = resolveRuntime(rootDir, "android", entry.env);
  const ios = resolveRuntime(rootDir, "ios", entry.env);

  if (policy === "fingerprint") {
    const ok =
      android.runtimeVersion === baseline.android &&
      ios.runtimeVersion === baseline.ios &&
      Array.isArray(android.fingerprintSources) &&
      Array.isArray(ios.fingerprintSources);
    if (!ok) {
      throw new Error(
        `Job "${entry.jobId}" fingerprint mismatch (${android.runtimeVersion}/${ios.runtimeVersion}).`,
      );
    }
    return {
      kind: "dedicated",
      jobId: entry.jobId,
      android: android.runtimeVersion,
      ios: ios.runtimeVersion,
    };
  }
  if (policy === "sdkVersion") {
    const ok =
      android.runtimeVersion === expectedSdkRuntime &&
      ios.runtimeVersion === expectedSdkRuntime &&
      android.fingerprintSources === null &&
      ios.fingerprintSources === null;
    if (!ok) {
      throw new Error(
        `Job "${entry.jobId}" sdkVersion mismatch (${android.runtimeVersion}/${ios.runtimeVersion}, expected ${expectedSdkRuntime}).`,
      );
    }
    return {
      kind: "expo-go",
      jobId: entry.jobId,
      android: android.runtimeVersion,
      ios: ios.runtimeVersion,
    };
  }
  throw new Error(`Job "${entry.jobId}" resolved unsupported policy "${policy}".`);
}

function parseWorkflowArg(argv) {
  const idx = argv.indexOf("--workflow");
  if (idx !== -1 && argv[idx + 1]) return argv[idx + 1];
  const eq = argv.find((arg) => arg.startsWith("--workflow="));
  return eq ? eq.slice("--workflow=".length) : DEFAULT_WORKFLOW;
}

function assertIndependentDelivery(workflow, evaluated) {
  const dedicated = evaluated.find((e) => e.kind === "dedicated");
  const expoGo = evaluated.find((e) => e.kind === "expo-go");
  if (!dedicated) throw new Error("Missing active dedicated-app (fingerprint) eas update job.");
  if (!expoGo) throw new Error("Missing active Expo Go (sdkVersion) eas update job.");
  if (dedicated.jobId === expoGo.jobId) {
    throw new Error("Dedicated-app and Expo Go updates must run in separate jobs.");
  }
  const jobs = workflow.jobs ?? {};
  if (toList(jobs[expoGo.jobId]?.needs).length > 0) {
    throw new Error(`Job "${expoGo.jobId}" must not declare needs.`);
  }
  if (
    hasDependency(jobs, dedicated.jobId, expoGo.jobId) ||
    hasDependency(jobs, expoGo.jobId, dedicated.jobId)
  ) {
    throw new Error(
      `Jobs "${dedicated.jobId}" and "${expoGo.jobId}" must not depend on each other.`,
    );
  }
  if (expoGo.android === dedicated.android || expoGo.ios === dedicated.ios) {
    throw new Error("Expo Go and dedicated-app runtimeVersions must not collide.");
  }
  return { dedicated, expoGo };
}

function main() {
  const rootDir = process.cwd();
  const workflowPath = path.resolve(rootDir, parseWorkflowArg(process.argv.slice(2)));
  const appJson = JSON.parse(fs.readFileSync(path.join(rootDir, "app.json"), "utf8"));
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));

  if (appJson.expo?.runtimeVersion?.policy !== "fingerprint") {
    throw new Error('app.json expo.runtimeVersion.policy must remain "fingerprint".');
  }
  const sdkMajor = String(pkg.dependencies?.expo ?? "").match(/(\d+)/)?.[1];
  if (!sdkMajor) throw new Error("Unable to read Expo SDK major version from package.json.");
  const expectedSdkRuntime = `exposdk:${sdkMajor}.0.0`;

  const workflow = parseYaml(fs.readFileSync(workflowPath, "utf8")) ?? {};
  const branches = toList(workflow.on?.push?.branches);
  if (!branches.includes("main") || !Object.hasOwn(workflow.on ?? {}, "workflow_dispatch")) {
    throw new Error("Workflow must trigger on push to main and support workflow_dispatch.");
  }

  const baseline = runJson(rootDir, [
    "-e",
    'const fp = require("@expo/fingerprint"); Promise.all([fp.createFingerprintAsync(process.cwd(), { platforms: ["android"], ignorePaths: ["android/**/*", "ios/**/*"] }), fp.createFingerprintAsync(process.cwd(), { platforms: ["ios"], ignorePaths: ["android/**/*", "ios/**/*"] })]).then(([a, i]) => console.log(JSON.stringify({ android: a.hash, ios: i.hash })));',
  ]);
  const evaluated = extractActiveUpdateJobs(workflow).map((entry) =>
    evaluateEntry(rootDir, entry, baseline, expectedSdkRuntime),
  );
  const { dedicated, expoGo } = assertIndependentDelivery(workflow, evaluated);

  assertFailClosed(rootDir);
  console.log(
    `PASS: ${dedicated.jobId} (android=${dedicated.android}, ios=${dedicated.ios}) & ${expoGo.jobId} (${expoGo.android}) verified.`,
  );
}

try {
  main();
} catch (error) {
  console.error(`FAIL: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
