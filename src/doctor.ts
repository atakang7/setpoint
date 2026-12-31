import { access } from "node:fs/promises";
import { delimiter } from "node:path";
import { chromium } from "playwright";
import { loadConfig, type SetpointConfig } from "./config.js";

/** One prerequisite check: its name, whether it passed, and a human-readable detail. */
export type DoctorCheck = [name: string, ok: boolean, detail: string];

/**
 * Checks what a Setpoint run needs on this machine: a readable config, the coder agent
 * and evaluator commands on PATH (or the model API key), and Chromium for browser observers.
 * Stops after the config check when the config cannot be loaded.
 */
export async function runDoctorChecks(configPath: string): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];
  let config: SetpointConfig | null = null;
  try {
    config = await loadConfig(configPath);
  } catch (e) {
    checks.push([
      "config",
      false,
      e instanceof Error && e.message.startsWith("ENOENT")
        ? `${configPath} not found (run \`setpoint init\`)`
        : e instanceof Error
          ? e.message
          : String(e),
    ]);
    return checks;
  }

  checks.push([
    "coder agent",
    await commandExists(config.agent.command),
    `${config.agent.command} on PATH`,
  ]);

  if (config.models.provider === "openai") {
    checks.push([
      config.models.api_key_env,
      Boolean(process.env[config.models.api_key_env]),
      `environment variable ${config.models.api_key_env}`,
    ]);
  } else {
    const evaluatorCommands = new Set<string>([
      config.models.command ?? config.agent.command,
      ...Object.values(config.models.profiles)
        .map((profile) => profile.command)
        .filter((command): command is string => Boolean(command)),
    ]);
    for (const command of evaluatorCommands) {
      checks.push([
        "reasoning agent",
        await commandExists(command),
        `${command} on PATH (fresh definer/judge/jury sessions)`,
      ]);
    }
  }

  if (config.observer.type === "browser") {
    let browserExists = false;
    try {
      await access(chromium.executablePath());
      browserExists = true;
    } catch {
      browserExists = false;
    }
    checks.push([
      "chromium",
      browserExists,
      browserExists ? "Playwright Chromium installed" : "run: npx playwright install chromium",
    ]);
  }
  return checks;
}

async function commandExists(command: string): Promise<boolean> {
  if (command.includes("/") || command.includes("\\")) {
    try {
      await access(command);
      return true;
    } catch {
      return false;
    }
  }
  const path = process.env.PATH ?? "";
  const suffixes = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  for (const dir of path.split(delimiter))
    for (const suffix of suffixes) {
      try {
        await access(`${dir}/${command}${suffix}`);
        return true;
      } catch {
        /* command not found in this directory */
      }
    }
  return false;
}
