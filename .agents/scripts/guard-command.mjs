#!/usr/bin/env node
import fs from 'node:fs';

function respond(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

let raw = '';
try {
  raw = fs.readFileSync(0, 'utf8').trim();
} catch {
  respond({});
  process.exit(0);
}

if (!raw) {
  respond({});
  process.exit(0);
}

let payload;
try {
  payload = JSON.parse(raw);
} catch {
  respond({});
  process.exit(0);
}

const toolCall = payload?.toolCall;
if (!toolCall || toolCall.name !== 'run_command') {
  respond({});
  process.exit(0);
}

const args = toolCall.args ?? {};
const cmd =
  typeof args.CommandLine === 'string'
    ? args.CommandLine
    : typeof args.commandLine === 'string'
      ? args.commandLine
      : typeof args.command === 'string'
        ? args.command
        : '';

if (!cmd.trim()) {
  respond({});
  process.exit(0);
}

// Deny broken or deprecated Next.js CLI traps.
if (/\bnext\s+clean(?:\s|$|[;&|)])/.test(cmd)) {
  respond({
    decision: 'deny',
    reason:
      "Next.js does not provide a 'next clean' subcommand. Run 'npm run clean' (node scripts/clean.mjs) instead.",
  });
  process.exit(0);
}

if (/\bnext\s+lint(?:\s|$|[;&|)])/.test(cmd)) {
  respond({
    decision: 'deny',
    reason:
      "'next lint' is deprecated and bypasses TabFlow's flat ESLint + Firestore rules config. Run 'npm run lint' instead.",
  });
  process.exit(0);
}

// Ask for explicit confirmation before destructive/live-infra commands.
if (/\bfirebase\s+deploy(?:\s|$|[;&|)])/.test(cmd)) {
  respond({
    decision: 'ask',
    reason:
      "Running 'firebase deploy' modifies live Firebase infrastructure on a shared project. Confirm before proceeding.",
  });
  process.exit(0);
}

if (
  /\bgit\s+(?:-[a-zA-Z]\s+\S+\s+|--[a-zA-Z0-9-]+(?:=\S+)?\s+)*push\b[^;&|\n]*(?:\s--force(?:-with-lease)?(?:\s|=|$|[;&|)])|\s-[a-zA-Z]*f(?:\s|$|[;&|)]))/.test(
    cmd
  )
) {
  respond({
    decision: 'ask',
    reason:
      "Force-pushing ('git push --force' / '-f') rewrites remote history. Confirm before proceeding.",
  });
  process.exit(0);
}

respond({});
process.exit(0);
