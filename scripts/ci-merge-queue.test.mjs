import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseWorkflowYaml } from "./lib/parse-workflow-yaml.mjs";

const workflow = parseWorkflowYaml(fs.readFileSync(".github/workflows/ci.yml", "utf8"));
const { verify, pr, ci } = workflow.jobs;
const changes = verify.steps.find((step) => step.id === "changes");

test("CI runs on main PRs and isolated merge groups without queue writes", () => {
  assert.deepEqual(workflow.on, {
    pull_request: { branches: ["main"] },
    merge_group: { types: ["checks_requested"], branches: ["main"] },
  });
  assert.match(workflow.concurrency.group, /merge_group.*github.run_id/);
  assert.match(workflow.concurrency["cancel-in-progress"], /github.event_name == 'pull_request'/);
  assert.deepEqual(workflow.permissions, { contents: "read" });
  assert.equal(verify.permissions, undefined);
  assert.equal(verify.steps[0].with["persist-credentials"], false);
  assert.equal(pr.if, "!cancelled() && github.event_name == 'pull_request'");
  assert.equal(ci.name, "CI");
  assert.equal(ci.if, "always()");
  assert.deepEqual(ci.needs, ["verify", "pr"]);
  const review = verify.steps.find((step) =>
    step.uses?.startsWith("actions/dependency-review-action"),
  );
  assert.equal(review.with["base-ref"], changes.env.GROUP_BASE);
  assert.equal(review.with["head-ref"], changes.env.GROUP_HEAD);
  assert.equal(review.with["comment-summary-in-pr"], undefined);
});

test("scope detection uses the group range even when origin/main has advanced", (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "ci-range-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const commit = () => {
    git("add", ".");
    git("-c", "user.name=CI", "-c", "user.email=ci@example.invalid", "commit", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  };
  git("init", "-q");
  fs.writeFileSync(path.join(cwd, "package.json"), "{}");
  const base = commit();
  git("mv", "package.json", "notes.md");
  fs.mkdirSync(path.join(cwd, "db"));
  fs.writeFileSync(path.join(cwd, "db/schema.sql"), "");
  git("update-ref", "refs/remotes/origin/main", commit());
  fs.mkdirSync(path.join(cwd, ".github/workflows"), { recursive: true });
  fs.writeFileSync(path.join(cwd, ".github/workflows/ci.yml"), "");
  const head = commit();

  const output = path.join(cwd, "output");
  function detect(event, from, to) {
    fs.writeFileSync(output, "");
    return spawnSync("bash", ["-e", "-c", changes.run], {
      cwd,
      env: {
        PATH: process.env.PATH,
        RUNNER_TEMP: cwd,
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: path.join(cwd, "summary"),
        GITHUB_EVENT_NAME: event,
        GITHUB_BASE_REF: event === "pull_request" ? "main" : "",
        SAME_REPO_PR: String(event === "pull_request"),
        GROUP_BASE: from,
        GROUP_HEAD: to,
      },
    }).status;
  }
  assert.equal(detect("merge_group", base, head), 0);
  const group = fs.readFileSync(output, "utf8");
  for (const key of ["db", "deps", "actions", "needs_node", "eas_update_check"]) {
    assert.ok(group.includes(`${key}=true\n`), key);
  }
  assert.match(group, /native_check=false/);
  assert.equal(detect("pull_request", "", ""), 0);
  const pull = fs.readFileSync(output, "utf8");
  assert.match(pull, /actions=true/);
  assert.match(pull, /db=false/);
  assert.match(pull, /needs_node=false/);
  assert.notEqual(detect("merge_group", "", head), 0);
  assert.notEqual(detect("merge_group", base, git("rev-parse", "origin/main")), 0);
  assert.notEqual(detect("merge_group", "a".repeat(40), head), 0);
});

test("CI rejects failures, cancellations and unexpected skips", () => {
  for (const event of ["merge_group", "pull_request"]) {
    const expected = event === "merge_group" ? "skipped" : "success";
    for (const result of ["success", "failure", "cancelled", "skipped"]) {
      const run = (verifyResult, prResult) =>
        spawnSync("bash", ["-e", "-c", ci.steps[0].run], {
          env: { GITHUB_EVENT_NAME: event, VERIFY_RESULT: verifyResult, PR_RESULT: prResult },
        }).status;
      assert.equal(run(result, expected) === 0, result === "success");
      assert.equal(run("success", result) === 0, result === expected);
    }
  }
});
