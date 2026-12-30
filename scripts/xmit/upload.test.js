import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import yaml from "js-yaml";

const workflow = yaml.load(readFileSync(".github/workflows/xmit-deploy.yml", "utf8"));
const upload = workflow.jobs.deploy.steps.find(step => step.name === "Upload").run;

test("only skip an identical live release, unless forced", t => {
  const dir = mkdtempSync(join(tmpdir(), "xmit-package-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, "site");
  mkdirSync(cwd);
  const marker = join(cwd, "release.sha256");
  const output = join(dir, "output");
  const compare = workflow.jobs.deploy.steps.find(step => step.id === "package").run;
  function check(live, skip, force = false) {
    rmSync(marker, { force: true });
    writeFileSync(output, "");
    const result = spawnSync("bash", ["-e", "-c", 'curl() { echo "$live"; test -n "$live"; }\n' + compare], {
      cwd, encoding: "utf8",
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: "/dev/null", live, FORCE: String(force) },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(output, "utf8").includes("unchanged=true"), skip);
    return readFileSync(marker, "utf8").trim();
  }
  writeFileSync(join(cwd, "index.html"), "home");
  const live = check("", false);
  check(live, true);
  check(live, false, true);
  writeFileSync(join(cwd, "xmit.toml"), "new redirect");
  check(live, false);
});

test("xmit retries transient errors, stops on rejection and bounds repeated failures", t => {
  const dir = mkdtempSync(join(tmpdir(), "xmit-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const stubs = `
    timeout() {
      echo attempt
      if (( attempt <= failures )); then echo "$message"; return "$code"; fi
    }
    sleep() { :; }
  `;
  function check(message, failures, attempts, expected, code = 1) {
    const result = spawnSync("bash", ["-e", "-c", stubs + upload], {
      env: { PATH: "/usr/bin:/bin", RUNNER_TEMP: dir, GITHUB_STEP_SUMMARY: "/dev/null", XMIT_KEY: "test", message, failures, code },
      encoding: "utf8",
    });
    assert.equal(result.status, expected, result.stderr || message);
    assert.equal(result.stdout.match(/^attempt$/gm)?.length, attempts, message);
  }
  check("Publication request timed out", 1, 2, 0);
  check("ECONNRESET", 1, 2, 0);
  check("status code 429", 1, 2, 0);
  check("failed to upload: status 401", 1, 1, 1);
  check("invalid configuration", 1, 1, 1);
  check("status 503", 8, 8, 1);
  check("stalled", 1, 2, 0, 124);
  check("killed", 1, 2, 0, 137);
});
