#!/usr/bin/env node

/**
 * Generate thumbnail (WebP, max 400px) and Power-Of-Two (PNG32, transparent padding)
 * variants for all items currently in Cloudflare D1, and upload them to R2.
 *
 * Usage:
 *   node scripts/generate-variants.mjs --local
 *   node scripts/generate-variants.mjs --remote
 */

import { spawn } from "child_process";
import { existsSync, mkdirSync, rmSync } from "fs";
import { join, resolve } from "path";
import { tmpdir } from "os";

const UNIT_BASE_PX = 1024;
const MIN_POT_PX = 256;
const MAX_POT_PX = 4096;
const THUMB_MAX_PX = 400;

const args = process.argv.slice(2);
const isRemote = args.includes("--remote");
const targetFlag = isRemote ? "--remote" : "--local";

const rootDir = resolve(process.cwd());
const mediaDir = join(rootDir, "media");
const wranglerBin = join(rootDir, "node_modules", ".bin", "wrangler");

function nextPowerOfTwo(value) {
  const safe = Math.max(1, value);
  return Math.pow(2, Math.ceil(Math.log2(safe)));
}

function computePotDimensions(widthUnits, heightUnits) {
  let potW = Math.max(MIN_POT_PX, nextPowerOfTwo(widthUnits * UNIT_BASE_PX));
  let potH = Math.max(MIN_POT_PX, nextPowerOfTwo(heightUnits * UNIT_BASE_PX));

  while (Math.max(potW, potH) > MAX_POT_PX) {
    potW = Math.max(MIN_POT_PX, Math.floor(potW / 2));
    potH = Math.max(MIN_POT_PX, Math.floor(potH / 2));
  }

  return { width: potW, height: potH };
}

function stripExtension(filename) {
  const dotIdx = filename.lastIndexOf(".");
  return dotIdx > 0 ? filename.slice(0, dotIdx) : filename;
}

function getThumbKey(r2Key) {
  return `thumbs/${stripExtension(r2Key)}.webp`;
}

function getPotKey(r2Key) {
  return `pot/${stripExtension(r2Key)}.png`;
}

function runCommand(cmd, cmdArgs) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(cmd, cmdArgs, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("close", (code) => {
      if (code === 0) resolvePromise({ stdout, stderr });
      else
        rejectPromise(
          new Error(
            `${cmd} ${cmdArgs.join(" ")} failed (${code}): ${stderr || stdout}`,
          ),
        );
    });
  });
}

async function fetchItemsFromD1() {
  const { stdout } = await runCommand(wranglerBin, [
    "d1",
    "execute",
    "ruimtes-db",
    targetFlag,
    "--json",
    "--command",
    "SELECT id, filename, r2_key, width, height FROM items ORDER BY id ASC",
  ]);
  const parsed = JSON.parse(stdout);
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  return first?.results ?? [];
}

async function processItem(item, workDir) {
  const localMediaPath = join(mediaDir, item.r2_key);
  let srcPath = localMediaPath;
  let downloadedTemp = false;

  if (!existsSync(srcPath)) {
    srcPath = join(workDir, `src-${item.id}-${item.r2_key}`);
    await runCommand(wranglerBin, [
      "r2",
      "object",
      "get",
      `ruimtes-media/${item.r2_key}`,
      `--file=${srcPath}`,
      targetFlag,
    ]);
    downloadedTemp = true;
  }

  const thumbKey = getThumbKey(item.r2_key);
  const potKey = getPotKey(item.r2_key);
  const pot = computePotDimensions(Number(item.width), Number(item.height));

  const thumbOut = join(workDir, `thumb-${item.id}.webp`);
  const potOut = join(workDir, `pot-${item.id}.png`);

  // Generate thumbnail (max 400x400, preserve aspect ratio)
  await runCommand("magick", [
    srcPath,
    "-auto-orient",
    "-resize",
    `${THUMB_MAX_PX}x${THUMB_MAX_PX}>`,
    "-quality",
    "85",
    thumbOut,
  ]);

  // Generate POT texture (exact POT dimensions, centered with transparent padding)
  await runCommand("magick", [
    srcPath,
    "-auto-orient",
    "-background",
    "none",
    "-gravity",
    "center",
    "-resize",
    `${pot.width}x${pot.height}`,
    "-extent",
    `${pot.width}x${pot.height}`,
    `PNG32:${potOut}`,
  ]);

  // Upload both variants to R2
  await runCommand(wranglerBin, [
    "r2",
    "object",
    "put",
    `ruimtes-media/${thumbKey}`,
    `--file=${thumbOut}`,
    "--content-type=image/webp",
    targetFlag,
  ]);

  await runCommand(wranglerBin, [
    "r2",
    "object",
    "put",
    `ruimtes-media/${potKey}`,
    `--file=${potOut}`,
    "--content-type=image/png",
    targetFlag,
  ]);

  if (downloadedTemp && existsSync(srcPath)) rmSync(srcPath, { force: true });
  if (existsSync(thumbOut)) rmSync(thumbOut, { force: true });
  if (existsSync(potOut)) rmSync(potOut, { force: true });

  return {
    filename: item.filename,
    units: `${item.width}x${item.height}`,
    pot: `${pot.width}x${pot.height}`,
    thumbKey,
    potKey,
  };
}

async function main() {
  console.log(`Items ophalen uit D1 (${targetFlag})...`);
  const items = await fetchItemsFromD1();
  if (items.length === 0) {
    console.log("Geen items gevonden in D1.");
    return;
  }

  console.log(`${items.length} beelden gevonden. Schalen & uploaden naar R2...`);
  const workDir = join(tmpdir(), `ruimtes-variants-${Date.now()}`);
  mkdirSync(workDir, { recursive: true });

  const concurrency = isRemote ? 4 : 1;
  const queue = [...items];
  let done = 0;

  try {
    async function worker() {
      while (queue.length > 0) {
        const item = queue.shift();
        if (!item) break;
        const res = await processItem(item, workDir);
        done++;
        console.log(
          `  [${done}/${items.length}] ${res.filename} (${res.units}u -> POT ${res.pot})`,
        );
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    console.log(
      `\nKlaar! ${done} thumbnails en ${done} POT-beelden geüpload (${targetFlag}).`,
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
