import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import yaml from "js-yaml";

const workflow = yaml.load(readFileSync(".github/workflows/xmit-deploy.yml", "utf8"));
const upload = workflow.jobs.deploy.steps.find(step => step.name === "Upload").run;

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
      env: { PATH: "/usr/bin:/bin", RUNNER_TEMP: dir, XMIT_KEY: "test", message, failures, code },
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
