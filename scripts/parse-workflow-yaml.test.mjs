import assert from "node:assert/strict";
import test from "node:test";
import { parseWorkflowYaml } from "./lib/parse-workflow-yaml.mjs";

test("parses inline comments, quotes, flow collections, and block scalars", () => {
  const parsed = parseWorkflowYaml(`
name: Don't fail # comment: with colon
on:
  push:
    branches: [main]
    paths-ignore:
      - "docs/**" # ignore: docs
      - 'a''b'
  workflow_dispatch:
permissions: {}
jobs:
  build:
    steps:
      - # step comment
        run: |
          echo "a # b"
          echo ok
      - run: |-
          line1
          line2
      - name: >
          hello

          world
`);
  assert.deepEqual(parsed, {
    name: "Don't fail",
    on: {
      push: {
        branches: ["main"],
        "paths-ignore": ["docs/**", "a'b"],
      },
      workflow_dispatch: null,
    },
    permissions: {},
    jobs: {
      build: {
        steps: [
          { run: 'echo "a # b"\necho ok\n' },
          { run: "line1\nline2" },
          { name: "hello\nworld\n" },
        ],
      },
    },
  });
});

test("rejects malformed YAML instead of failing open", () => {
  assert.throws(() => parseWorkflowYaml("a:\n\tb: 1\n"), /Tab indentation/);
  assert.throws(() => parseWorkflowYaml("a: 1\na: 2\n"), /Duplicate YAML key/);
  assert.throws(() => parseWorkflowYaml("run: |\n    echo 1\n  env: x\n"), /block scalar/);
  assert.throws(() => parseWorkflowYaml('k: "unterminated\n'), /Unterminated double-quoted/);
  assert.throws(() => parseWorkflowYaml("k: 'a' == 'b'\n"), /Unexpected trailing/);
  assert.throws(() => parseWorkflowYaml("k: [a, b\n"), /Unclosed flow/);
  assert.throws(() => parseWorkflowYaml("k: [a] [b]\n"), /Malformed flow/);
  assert.throws(() => parseWorkflowYaml("a: 1\nnot a key # note: colon\n"), /Unexpected YAML/);
  assert.throws(() => parseWorkflowYaml("a: 1\n...\nb: 2\n"), /Unexpected trailing/);
  assert.throws(() => parseWorkflowYaml("a:\n  - - 1\n"), /Compact nested sequences/);
});

test("handles brackets, commas, quotes inside plain scalars and empty documents", () => {
  const parsed = parseWorkflowYaml(`
jobs:
  check:
    if: \${{ a == '[[' }} # comment
    steps:
      - run: echo {}
      - run: echo []
      - run: echo "a, 'b"
      - run: echo "a, [b" # comment
      - run: |
          \techo tabbed
`);
  assert.deepEqual(parsed, {
    jobs: {
      check: {
        if: `\${{ a == '[[' }}`,
        steps: [
          { run: "echo {}" },
          { run: "echo []" },
          { run: `echo "a, 'b"` },
          { run: 'echo "a, [b"' },
          { run: "\techo tabbed\n" },
        ],
      },
    },
  });
  assert.equal(parseWorkflowYaml("---\n...\n"), null);
});

test("rejects unquoted YAML anchors, aliases, and merge keys while allowing quoted literals", () => {
  assert.throws(() => parseWorkflowYaml("a: &anchor value\n"), /Unsupported YAML anchor or alias/);
  assert.throws(() => parseWorkflowYaml("a: *alias\n"), /Unsupported YAML anchor or alias/);
  assert.throws(() => parseWorkflowYaml("a: [*alias]\n"), /Unsupported YAML anchor or alias/);
  assert.throws(() => parseWorkflowYaml("<<: { a: 1 }\n"), /Unsupported YAML merge key/);
  assert.throws(() => parseWorkflowYaml("<<: *defaults\n"), /Unsupported YAML merge key/);
  assert.deepEqual(
    parseWorkflowYaml(`
star: "*literal"
amp: '&literal'
"<<": "kept"
glob: "**/*.md"
`),
    { star: "*literal", amp: "&literal", "<<": "kept", glob: "**/*.md" },
  );
});

test("folds block scalars preserving newlines around tab-indented lines and blank lines after indented lines", () => {
  assert.equal(parseWorkflowYaml("k: >\n  a\n  \tb\n  c\n").k, "a\n\tb\nc\n");
  assert.equal(parseWorkflowYaml("k: >\n  a\n   b\n\n  c\n").k, "a\n b\n\nc\n");
  assert.equal(parseWorkflowYaml("k: >\n  a\n  \tb\n\n  c\n").k, "a\n\tb\n\nc\n");
  assert.equal(parseWorkflowYaml("k: >\n  a\n\n   b\n\n  c\n").k, "a\n\n b\n\nc\n");
  assert.equal(parseWorkflowYaml("k: >\n\n  a\n  b\n").k, "\na b\n");
});

test("keeps __proto__ as an own property without mutating Object.prototype", () => {
  const parsed = parseWorkflowYaml("__proto__:\n  polluted: true\n");
  assert.equal({}.polluted, undefined);
  assert.equal(Object.hasOwn(parsed, "__proto__"), true);
});
