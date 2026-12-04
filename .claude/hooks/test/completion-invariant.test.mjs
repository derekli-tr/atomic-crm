import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { sanitizePath } from "../lib/paths.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const HOOK = join(HERE, "..", "completion-invariant.mjs");
const SESSION_ID = "ci9f0a1b-1111-2222-3333-444455556666";
const SHORT = "ci9f0a1b";

let TMP, APP_DIR, sessionDir, env;

const g = (...args) =>
  spawnSync("git", ["-C", APP_DIR, ...args], { encoding: "utf8" });

const transcriptWithMeta = (agentType) => {
  const tp = join(TMP, `agent-${Math.random().toString(36).slice(2)}.jsonl`);
  writeFileSync(tp, "");
  writeFileSync(
    tp.replace(/\.jsonl$/, ".meta.json"),
    JSON.stringify({ agentType, description: "orchestrate the feature" }),
  );
  return tp;
};

const run = (transcriptPath) =>
  spawnSync("node", [HOOK], {
    input: JSON.stringify({
      session_id: SESSION_ID,
      hook_event_name: "SubagentStop",
      transcript_path: transcriptPath,
    }),
    env,
    encoding: "utf8",
  });

beforeEach(() => {
  TMP = mkdtempSync(join(tmpdir(), "completion-invariant-"));
  APP_DIR = join(TMP, "app");
  const TMP_ROOT = join(TMP, "scratch");
  sessionDir = join(TMP_ROOT, sanitizePath(APP_DIR), SESSION_ID);
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(APP_DIR, { recursive: true });

  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@t.t");
  g("config", "user.name", "t");
  writeFileSync(join(APP_DIR, "f.txt"), "seed");
  g("add", "-A");
  g("commit", "-q", "-m", "seed");
  g("branch", `session/${SHORT}`);

  env = { ...process.env, APP_DIR, HARNESS_TMP_ROOT: TMP_ROOT };
  delete env.CHAT_SESSION_DIR;
  delete env.CLAUDE_AGENT_NAME;
});

afterEach(() => rmSync(TMP, { recursive: true, force: true }));

// TICKETS_DIR == <session_dir> (orchestrator.md "Environment"), so the reviewer's
// verdict flags live at <session_dir>/reviews/, which is what reviews.mjs resolves.
const approveTask = (taskId) => {
  const dir = join(sessionDir, "reviews");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${taskId}-quality-reviewer`), "");
};

const unmergedTaskBranch = (taskId) => {
  g("checkout", "-q", "-b", `${SHORT}/${taskId}`, `session/${SHORT}`);
  writeFileSync(join(APP_DIR, `${taskId}.txt`), "work");
  g("add", "-A");
  g("commit", "-q", "-m", `feat(${taskId}): work`);
  g("checkout", "-q", "main");
};

describe("completion-invariant — orphaned work", () => {
  test("rejects the stop when APPROVED work is not merged into the session branch", () => {
    unmergedTaskBranch("TASK-001");
    approveTask("TASK-001");
    const r = run(transcriptWithMeta("orchestrator"));
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("TASK-001");
  });

  test("accepts an unmerged branch with no APPROVED verdict", () => {
    unmergedTaskBranch("TASK-002");
    const r = run(transcriptWithMeta("orchestrator"));
    expect(r.status).toBe(0);
  });
});
