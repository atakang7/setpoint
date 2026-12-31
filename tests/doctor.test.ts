import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDoctorChecks } from "../src/doctor.js";

describe("runDoctorChecks", () => {
  it("reports a missing config as a single failing check", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sp-doctor-missing-"));
    const configPath = join(dir, "setpoint.yaml");
    const checks = await runDoctorChecks(configPath);
    expect(checks).toEqual([["config", false, `${configPath} not found (run \`setpoint init\`)`]]);
  });
});
