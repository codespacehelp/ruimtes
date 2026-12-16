#!/usr/bin/env node

/**
 * Import metadata from "Tags Ruimtes.xlsx" into Cloudflare D1
 * and upload original images from ./media into Cloudflare R2.
 *
 * Usage:
 *   node scripts/import-excel.mjs --local
 *   node scripts/import-excel.mjs --remote
 *   node scripts/import-excel.mjs --local --skip-r2
 */

import { spawn } from "child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
  unlinkSync,
} from "fs";
import { inflateRawSync } from "zlib";
import { join, resolve } from "path";
import { tmpdir } from "os";

const args = process.argv.slice(2);
const isRemote = args.includes("--remote");
const skipR2 = args.includes("--skip-r2");
const targetFlag = isRemote ? "--remote" : "--local";

const rootDir = resolve(process.cwd());
const excelPath = join(rootDir, "Tags Ruimtes.xlsx");
const mediaDir = join(rootDir, "media");

if (!existsSync(excelPath)) {
  console.error(`Excel bestand niet gevonden: ${excelPath}`);
  process.exit(1);
}
if (!existsSync(mediaDir)) {
  console.error(`Media folder niet gevonden: ${mediaDir}`);
  process.exit(1);
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function readZipEntry(zipPath, targetEntry) {
  const buf = readFileSync(zipPath);
  // Locate End of Central Directory (EOCD)
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error("Geen geldig ZIP/XLSX bestand.");

  const cdEntries = buf.readUInt16LE(eocdOffset + 10);
  let offset = buf.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < cdEntries; i++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) break;
    const compression = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);
    const name = buf
      .subarray(offset + 46, offset + 46 + nameLen)
      .toString("utf8");

    if (name === targetEntry) {
      const lhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const lhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      const data = buf.subarray(dataStart, dataStart + compressedSize);
      const out = compression === 0 ? data : inflateRawSync(data);
      return out.toString("utf8");
    }

    offset += 46 + nameLen + extraLen + commentLen;
  }

  throw new Error(`Entry '${targetEntry}' niet gevonden in ${zipPath}`);
}

function parseSharedStrings(xml) {
  const strings = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let match;
  while ((match = siRegex.exec(xml)) !== null) {
    const inner = match[1];
    const parts = [];
    const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tMatch;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      parts.push(decodeXmlEntities(tMatch[1]));
    }
    strings.push(parts.join(""));
  }
  return strings;
}

function parseSheetRows(sheetXml, sharedStrings) {
  const rows = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch;
  while ((rowMatch = rowRegex.exec(sheetXml)) !== null) {
    const cells = {};
    const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let cellMatch;
    while ((cellMatch = cellRegex.exec(rowMatch[1])) !== null) {
      const attrs = cellMatch[1];
      const body = cellMatch[2];
      const refMatch = attrs.match(/\br="([A-Z]+)\d+"/);
      if (!refMatch) continue;
      const col = refMatch[1];
      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const type = typeMatch ? typeMatch[1] : "";
      const vMatch = body.match(/<v>([\s\S]*?)<\/v>/);
      let val = vMatch ? vMatch[1] : "";
      if (type === "s" && val !== "") {
        val = sharedStrings[Number(val)] ?? "";
      } else {
        val = decodeXmlEntities(val);
      }
      cells[col] = val.trim();
    }
    if (Object.keys(cells).length > 0) {
      rows.push(cells);
    }
  }
  return rows;
}

function parseDimension(raw) {
  const cleaned = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/(units?|m)\s*$/i, "")
    .replace(",", ".")
    .trim();
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : 1;
}

function splitList(raw) {
  const seen = new Set();
  const out = [];
  for (const part of String(raw ?? "").split(/[,;]/)) {
    const clean = part.trim().toLowerCase();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function inferContentType(filename) {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  return "application/octet-stream";
}

function sqlEscape(str) {
  return `'${String(str).replace(/'/g, "''")}'`;
}

function runCommand(cmd, cmdArgs) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(cmd, cmdArgs, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("close", (code) => {
      if (code === 0) resolvePromise();
      else
        rejectPromise(
          new Error(`${cmd} ${cmdArgs.join(" ")} failed (${code}): ${stderr}`),
        );
    });
  });
}

async function main() {
  console.log(`Excel inlezen (${targetFlag})...`);

  const sharedStringsXml = readZipEntry(excelPath, "xl/sharedStrings.xml");
  const sheetXml = readZipEntry(excelPath, "xl/worksheets/sheet1.xml");
  const sharedStrings = parseSharedStrings(sharedStringsXml);
  const rows = parseSheetRows(sheetXml, sharedStrings);

  const mediaFiles = readdirSync(mediaDir).filter((f) => !f.startsWith("."));
  const mediaSet = new Set(mediaFiles);

  const items = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const scanCol = (row.A ?? "").toLowerCase();
    if (scanCol === "voorbeeld") {
      console.log(`  Sla voorbeeldrij over: ${row.C || row.B}`);
      continue;
    }

    const name = (row.B ?? "").trim();
    let filename = (row.C ?? "").trim();
    if (!name || !filename) continue;

    let actualFilename = filename;
    if (!mediaSet.has(actualFilename)) {
      // Fallback: try matching trailing segment (e.g. keuken-stoel-18.png -> kleuren-stoel-18.png)
      const parts = filename.split("-");
      const suffix =
        parts.length > 1 ? `-${parts.slice(1).join("-")}` : filename;
      const fallback = mediaFiles.find((f) => f.endsWith(suffix));
      if (fallback) {
        console.log(`  Bestandsnaam gekoppeld: ${filename} -> ${fallback}`);
        actualFilename = fallback;
      } else {
        console.warn(
          `  Waarschuwing: bestand niet gevonden in media/: ${filename} (overgeslagen)`,
        );
        continue;
      }
    }

    const filePath = join(mediaDir, actualFilename);
    const fileSize = statSync(filePath).size;
    const width = parseDimension(row.D);
    const height = parseDimension(row.E);
    const tags = splitList(row.F);
    const colors = splitList(row.G);

    items.push({
      name,
      filename: actualFilename,
      filePath,
      fileSize,
      contentType: inferContentType(actualFilename),
      width,
      height,
      tags,
      colors,
    });
  }

  console.log(`${items.length} beelden klaar om te importeren.`);

  // Build SQL seed script
  const sqlLines = ["PRAGMA foreign_keys = ON;"];
  for (const item of items) {
    sqlLines.push(
      `INSERT INTO items (name, filename, r2_key, width, height, content_type, file_size)
       VALUES (${sqlEscape(item.name)}, ${sqlEscape(item.filename)}, ${sqlEscape(item.filename)}, ${item.width}, ${item.height}, ${sqlEscape(item.contentType)}, ${item.fileSize})
       ON CONFLICT(filename) DO UPDATE SET
         name = excluded.name,
         r2_key = excluded.r2_key,
         width = excluded.width,
         height = excluded.height,
         content_type = excluded.content_type,
         file_size = excluded.file_size,
         updated_at = datetime('now');`,
    );

    sqlLines.push(
      `DELETE FROM item_tags WHERE item_id = (SELECT id FROM items WHERE filename = ${sqlEscape(item.filename)});`,
    );
    for (const tag of item.tags) {
      sqlLines.push(
        `INSERT OR IGNORE INTO item_tags (item_id, tag) SELECT id, ${sqlEscape(tag)} FROM items WHERE filename = ${sqlEscape(item.filename)};`,
      );
    }

    sqlLines.push(
      `DELETE FROM item_colors WHERE item_id = (SELECT id FROM items WHERE filename = ${sqlEscape(item.filename)});`,
    );
    for (const color of item.colors) {
      sqlLines.push(
        `INSERT OR IGNORE INTO item_colors (item_id, color) SELECT id, ${sqlEscape(color)} FROM items WHERE filename = ${sqlEscape(item.filename)};`,
      );
    }
  }

  const tmpSqlPath = join(tmpdir(), `ruimtes-seed-${Date.now()}.sql`);
  writeFileSync(tmpSqlPath, sqlLines.join("\n"), "utf8");

  const wranglerBin = join(rootDir, "node_modules", ".bin", "wrangler");

  try {
    console.log(`Schema toepassen op D1 (${targetFlag})...`);
    await runCommand(wranglerBin, [
      "d1",
      "execute",
      "ruimtes-db",
      targetFlag,
      "--yes",
      "--file=./schema.sql",
    ]);

    console.log(`Metadata importeren in D1 (${targetFlag})...`);
    await runCommand(wranglerBin, [
      "d1",
      "execute",
      "ruimtes-db",
      targetFlag,
      "--yes",
      `--file=${tmpSqlPath}`,
    ]);
  } finally {
    if (existsSync(tmpSqlPath)) unlinkSync(tmpSqlPath);
  }

  if (!skipR2) {
    console.log(`Beelden uploaden naar R2 (${targetFlag})...`);
    const concurrency = isRemote ? 4 : 1;
    let uploaded = 0;
    const queue = [...items];

    async function worker() {
      while (queue.length > 0) {
        const item = queue.shift();
        if (!item) break;
        await runCommand(wranglerBin, [
          "r2",
          "object",
          "put",
          `ruimtes-media/${item.filename}`,
          `--file=${item.filePath}`,
          `--content-type=${item.contentType}`,
          targetFlag,
        ]);
        uploaded++;
        process.stdout.write(`\r  Geüpload: ${uploaded}/${items.length}`);
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    console.log("\nR2 upload voltooid.");
  }

  console.log("Klaar! Alle beelden en metadata zijn geïmporteerd.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
