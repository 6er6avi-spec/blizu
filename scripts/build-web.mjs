import { cpSync, existsSync, mkdirSync, rmSync, statSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import sharp from "sharp";

const source = resolve("public");
const output = resolve(".build-public");
const heroImages = ["kotor", "sveti-stefan", "perast", "durmitor"];

async function main() {
  rmSync(output, { recursive: true, force: true });
  cpSync(source, output, { recursive: true });
  try {
    for (const name of heroImages) {
      const original = join(source, "images", `${name}.jpg`);
      const optimized = join(output, "images", `${name}.webp`);
      if (!existsSync(original)) throw new Error(`Missing source image: ${original}`);
      mkdirSync(join(output, "images"), { recursive: true });
      await sharp(original).webp({ quality: 80, effort: 5 }).toFile(optimized);
      const before = statSync(original).size;
      const after = statSync(optimized).size;
      unlinkSync(join(output, "images", `${name}.jpg`));
      const saved = before > 0 ? ((before - after) / before) * 100 : 0;
      console.log(`Optimized ${name}.jpg -> ${name}.webp: ${before} -> ${after} bytes (${saved.toFixed(1)}% smaller)`);
    }
    const command = process.platform === "win32" ? "npx.cmd" : "npx";
    const result = spawnSync(command, ["vite", "build"], {
      stdio: "inherit",
      env: { ...process.env, BLIZU_BUILD_PUBLIC_DIR: output },
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exitCode = result.status ?? 1;
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
