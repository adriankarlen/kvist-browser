import { spawn } from "node:child_process";
import { createRequire } from "node:module";

// macOS sometimes keeps a fresh DMG volume busy, and dmgbuild gives up after
// about 20 seconds. The volume frees itself, so a fresh run succeeds.
const BUSY_DMG_VOLUME = "Unable to detach device cleanly";
const MAX_ATTEMPTS = 3;

const cli = createRequire(import.meta.url).resolve("electron-builder/cli.js");
const args = [cli, ...process.argv.slice(2), "--publish", "never"];

type Attempt = { code: number; volumeWasBusy: boolean };

function build(): Promise<Attempt> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: ["inherit", "pipe", "pipe"] });
    let output = "";

    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk;
      process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk;
      process.stderr.write(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code: code ?? 1, volumeWasBusy: output.includes(BUSY_DMG_VOLUME) });
    });
  });
}

for (let attempt = 1; ; attempt++) {
  const { code, volumeWasBusy } = await build();

  if (code === 0) break;

  if (!volumeWasBusy || attempt === MAX_ATTEMPTS) process.exit(code);

  console.warn(`\nThe DMG volume was busy. Retrying (${attempt + 1}/${MAX_ATTEMPTS}).\n`);
}
