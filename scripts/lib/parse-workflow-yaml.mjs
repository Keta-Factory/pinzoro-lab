const BLOCK_HEADER_RE = /^([|>])(-)?$/;
const NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

function countIndent(line, lineNo) {
  let indent = 0;
  while (indent < line.length && line[indent] === " ") {
    indent += 1;
  }
  if (line[indent] === "\t") {
    throw new Error(`Tab indentation is not allowed at line ${lineNo}`);
  }
  return indent;
}

function isSequenceLine(trimmed) {
  return trimmed === "-" || trimmed.startsWith("- ");
}

function setKey(obj, key, value, lineNo) {
  if (Object.hasOwn(obj, key)) {
    throw new Error(`Duplicate YAML key "${key}" at line ${lineNo}`);
  }
  Object.defineProperty(obj, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function skipIgnoredLines(state, allowDocStart = false) {
  while (state.index < state.lines.length) {
    const line = state.lines[state.index];
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      state.index += 1;
      continue;
    }
    if (allowDocStart && line === "---") {
      state.index += 1;
      continue;
    }
    break;
  }
}

function advanceDoubleQuoted(text, start) {
  for (let i = start + 1; i < text.length; i += 1) {
    if (text[i] === "\\") {
      i += 1;
      continue;
    }
    if (text[i] === '"') return i;
  }
  throw new Error(`Unterminated double-quoted string: ${text}`);
}

function advanceSingleQuoted(text, start) {
  for (let i = start + 1; i < text.length; i += 1) {
    if (text[i] === "'") {
      if (text[i + 1] === "'") {
        i += 1;
        continue;
      }
      return i;
    }
  }
  throw new Error(`Unterminated single-quoted string: ${text}`);
}

function advanceQuote(text, i) {
  return text[i] === '"' ? advanceDoubleQuoted(text, i) : advanceSingleQuoted(text, i);
}

function updateDepth(ch, depth, expectToken, text) {
  if ((ch === "[" || ch === "{") && (depth > 0 || expectToken)) return depth + 1;
  if ((ch === "]" || ch === "}") && depth > 0) return depth - 1;
  if ((ch === "]" || ch === "}") && expectToken) {
    throw new Error(`Unexpected closing bracket "${ch}" in: ${text}`);
  }
  return depth;
}

function isColonBoundary(text, i) {
  if (text[i] !== ":") return false;
  const next = text[i + 1];
  return next === undefined || next === " " || next === "\t";
}

function isTokenBoundary(text, i, inFlow, seenColon) {
  const ch = text[i];
  if (inFlow && (ch === "[" || ch === "{" || ch === ",")) return true;
  if (!inFlow && seenColon) return false;
  return isColonBoundary(text, i);
}

function scanTokens(text, visitor, startInFlow = false) {
  let depth = 0;
  let expectToken = true;
  let seenColon = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if ((ch === '"' || ch === "'") && expectToken) {
      i = advanceQuote(text, i);
      expectToken = false;
      continue;
    }
    const nextDepth = updateDepth(ch, depth, expectToken, text);
    if (visitor(ch, i, depth, nextDepth) === true) return nextDepth;
    depth = nextDepth;
    if (ch !== " " && ch !== "\t") {
      const inFlow = startInFlow || depth > 0;
      expectToken = isTokenBoundary(text, i, inFlow, seenColon);
      if (!inFlow && isColonBoundary(text, i)) seenColon = true;
    }
  }
  return depth;
}

function stripInlineComment(raw) {
  let end = raw.length;
  scanTokens(raw, (ch, i, depth) => {
    if (depth === 0 && ch === "#" && (i === 0 || raw[i - 1] === " " || raw[i - 1] === "\t")) {
      end = i;
      return true;
    }
    return false;
  });
  return raw.slice(0, end).trimEnd();
}

function splitTopLevel(content, delimiter) {
  const parts = [];
  let start = 0;
  const depth = scanTokens(
    content,
    (ch, i, currentDepth) => {
      if (ch === delimiter && currentDepth === 0) {
        parts.push(content.slice(start, i).trim());
        start = i + 1;
      }
      return false;
    },
    true,
  );
  if (depth !== 0) throw new Error(`Unclosed flow collection: ${content}`);
  const tail = content.slice(start).trim();
  if (tail !== "") parts.push(tail);
  return parts;
}

function splitKeyValue(raw, lineNo) {
  const clean = stripInlineComment(raw);
  let colonIndex = -1;
  scanTokens(clean, (ch, i, depth) => {
    if (ch !== ":" || depth !== 0) return false;
    const next = clean[i + 1];
    if (next === undefined || next === " " || next === "\t") {
      colonIndex = i;
      return true;
    }
    return false;
  });
  if (colonIndex === -1) return null;
  const rawKey = clean.slice(0, colonIndex).trim();
  if (rawKey === "") throw new Error(`Empty YAML mapping key at line ${lineNo}`);
  if (rawKey === "<<") throw new Error(`Unsupported YAML merge key "<<" at line ${lineNo}`);
  const key = String(parseScalar(rawKey));
  const rest = clean.slice(colonIndex + 1).trim();
  return { key, rest };
}

function parseQuotedString(raw) {
  const end = advanceQuote(raw, 0);
  if (end !== raw.length - 1) {
    throw new Error(`Unexpected trailing characters after quote: ${raw}`);
  }
  return raw.startsWith('"') ? JSON.parse(raw) : raw.slice(1, -1).replaceAll("''", "'");
}

function validateFlowCollection(raw) {
  const close = raw[0] === "[" ? "]" : "}";
  let closedAt = -1;
  const finalDepth = scanTokens(raw, (ch, i, _depth, nextDepth) => {
    if (nextDepth === 0 && (ch === "]" || ch === "}")) {
      if (ch !== close || i !== raw.length - 1) {
        throw new Error(`Malformed flow collection: ${raw}`);
      }
      closedAt = i;
      return true;
    }
    return false;
  });
  if (finalDepth !== 0 || closedAt !== raw.length - 1) {
    throw new Error(`Unclosed flow collection: ${raw}`);
  }
}

function parseFlowCollection(raw) {
  validateFlowCollection(raw);
  const inner = raw.slice(1, -1).trim();
  if (raw.startsWith("[")) {
    return inner === "" ? [] : splitTopLevel(inner, ",").map((item) => parseScalar(item));
  }
  if (inner === "") return {};
  const result = {};
  for (const entry of splitTopLevel(inner, ",")) {
    const kv = splitKeyValue(entry, 0);
    if (!kv) throw new Error(`Invalid flow mapping entry: ${entry}`);
    setKey(result, kv.key, kv.rest === "" ? null : parseScalar(kv.rest), 0);
  }
  return result;
}

function parseScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "null" || trimmed === "~") return null;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) return parseQuotedString(trimmed);
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) return parseFlowCollection(trimmed);
  if (trimmed.startsWith("&") || trimmed.startsWith("*")) {
    throw new Error(`Unsupported YAML anchor or alias: ${trimmed}`);
  }
  if (NUMBER_RE.test(trimmed)) return Number(trimmed);
  return trimmed;
}

function isIndentedLine(line) {
  return line.startsWith(" ") || line.startsWith("\t");
}

function joinFoldedLine(line, prev, lastNonEmptyIndented) {
  if (line === "") return "\n";
  const indented = isIndentedLine(line);
  if (prev === "") {
    return lastNonEmptyIndented === false && !indented ? line : `\n${line}`;
  }
  return indented || lastNonEmptyIndented ? `\n${line}` : ` ${line}`;
}

function foldBlockLines(lines) {
  const out = [];
  let lastNonEmptyIndented = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    out.push(i === 0 ? line : joinFoldedLine(line, lines[i - 1], lastNonEmptyIndented));
    if (line !== "") {
      lastNonEmptyIndented = isIndentedLine(line);
    }
  }
  return out.join("");
}

function countLeadingSpaces(line) {
  let indent = 0;
  while (indent < line.length && line[indent] === " ") {
    indent += 1;
  }
  return indent;
}

function resolveBlockLineIndent(line, parentIndent, blockIndent, lineNo) {
  const indent = countLeadingSpaces(line);
  if (indent <= parentIndent) {
    if (line[indent] === "\t") {
      throw new Error(`Tab indentation is not allowed at line ${lineNo}`);
    }
    return -1;
  }
  if (blockIndent !== null && indent < blockIndent) {
    throw new Error(`Invalid block scalar indentation at line ${lineNo}`);
  }
  return blockIndent ?? indent;
}

function parseBlockScalar(state, header, parentIndent) {
  const match = BLOCK_HEADER_RE.exec(header);
  const style = match[1];
  const chomp = match[2] ?? "";
  let blockIndent = null;
  const rawLines = [];

  while (state.index < state.lines.length) {
    const line = state.lines[state.index];
    if (line.trim() === "") {
      rawLines.push("");
      state.index += 1;
      continue;
    }
    const nextIndent = resolveBlockLineIndent(line, parentIndent, blockIndent, state.index + 1);
    if (nextIndent === -1) break;
    blockIndent = nextIndent;
    rawLines.push(line.slice(blockIndent));
    state.index += 1;
  }

  while (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }
  const body = style === ">" ? foldBlockLines(rawLines) : rawLines.join("\n");
  if (chomp === "-") return body;
  return body.length > 0 ? `${body}\n` : "";
}

function parseMappingValue(state, rest, keyIndent) {
  if (BLOCK_HEADER_RE.test(rest)) {
    state.index += 1;
    return parseBlockScalar(state, rest, keyIndent);
  }
  if (rest !== "") {
    state.index += 1;
    return parseScalar(rest);
  }
  state.index += 1;
  skipIgnoredLines(state);
  if (state.index >= state.lines.length) return null;
  const nextLine = state.lines[state.index];
  if (nextLine === "...") return null;
  const nextIndent = countIndent(nextLine, state.index + 1);
  if (nextIndent > keyIndent || (nextIndent === keyIndent && isSequenceLine(nextLine.trim()))) {
    return parseNode(state, nextIndent);
  }
  return null;
}

function parseMapping(state, mapIndent, initialObj = {}) {
  while (true) {
    skipIgnoredLines(state);
    if (state.index >= state.lines.length) break;
    const lineNo = state.index + 1;
    const line = state.lines[state.index];
    if (line === "..." || countIndent(line, lineNo) !== mapIndent) break;
    const trimmed = line.trim();
    if (isSequenceLine(trimmed)) break;
    const kv = splitKeyValue(trimmed, lineNo);
    if (!kv) throw new Error(`Unexpected YAML line at line ${lineNo}: ${trimmed}`);
    setKey(initialObj, kv.key, parseMappingValue(state, kv.rest, mapIndent), lineNo);
  }
  return initialObj;
}

function parseSequenceItem(state, line, seqIndent, lineNo) {
  const afterDash = line.slice(seqIndent + 1);
  const cleanRest = stripInlineComment(afterDash.trim());
  if (cleanRest === "") {
    state.index += 1;
    skipIgnoredLines(state);
    if (state.index < state.lines.length && state.lines[state.index] !== "...") {
      const nextIndent = countIndent(state.lines[state.index], state.index + 1);
      if (nextIndent > seqIndent) return parseNode(state, nextIndent);
    }
    return null;
  }
  if (isSequenceLine(cleanRest)) {
    throw new Error(`Compact nested sequences are not supported at line ${lineNo}`);
  }
  const itemIndent = seqIndent + 1 + countIndent(afterDash, lineNo);
  const kv = splitKeyValue(cleanRest, lineNo);
  if (kv) {
    const obj = {};
    setKey(obj, kv.key, parseMappingValue(state, kv.rest, itemIndent), lineNo);
    return parseMapping(state, itemIndent, obj);
  }
  state.index += 1;
  return parseScalar(cleanRest);
}

function parseSequence(state, seqIndent) {
  const items = [];
  while (true) {
    skipIgnoredLines(state);
    if (state.index >= state.lines.length) break;
    const lineNo = state.index + 1;
    const line = state.lines[state.index];
    if (line === "..." || countIndent(line, lineNo) !== seqIndent || !isSequenceLine(line.trim())) {
      break;
    }
    items.push(parseSequenceItem(state, line, seqIndent, lineNo));
  }
  return items;
}

function parseNode(state, expectedIndent) {
  skipIgnoredLines(state);
  if (state.index >= state.lines.length) return null;
  const line = state.lines[state.index];
  if (line === "...") return null;
  const indent = countIndent(line, state.index + 1);
  if (indent < expectedIndent) return null;
  return isSequenceLine(line.trim()) ? parseSequence(state, indent) : parseMapping(state, indent);
}

export function parseWorkflowYaml(source) {
  const state = {
    lines: source.split(/\r?\n/),
    index: 0,
  };
  skipIgnoredLines(state, true);
  const result = parseNode(state, 0);
  skipIgnoredLines(state);
  if (state.index < state.lines.length && state.lines[state.index] === "...") {
    state.index += 1;
    skipIgnoredLines(state);
  }
  if (state.index < state.lines.length) {
    throw new Error(
      `Unexpected trailing YAML at line ${state.index + 1}: ${state.lines[state.index].trim()}`,
    );
  }
  return result;
}
