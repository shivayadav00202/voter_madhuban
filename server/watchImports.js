import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { closeDb, connectDb } from "./db.js";
import { parseVoterFileNode } from "./parseVoterFile.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IMPORTS_DIR = path.resolve(__dirname, "..", "imports");
const PROCESSED_DIR = path.join(IMPORTS_DIR, "processed");
const FAILED_DIR = path.join(IMPORTS_DIR, "failed");
const ASSEMBLY_NO = 353;
const SUPPORTED_EXT = new Set([".pdf", ".html", ".htm", ".json"]);

const inFlight = new Set();

function ensureDirs() {
  fs.mkdirSync(IMPORTS_DIR, { recursive: true });
  fs.mkdirSync(PROCESSED_DIR, { recursive: true });
  fs.mkdirSync(FAILED_DIR, { recursive: true });
}

function isSupportedFile(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  return SUPPORTED_EXT.has(ext);
}

async function waitForStableFile(filePath) {
  let prevSize = -1;
  for (let i = 0; i < 10; i += 1) {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (stat.size > 0 && stat.size === prevSize) return true;
    prevSize = stat.size;
    await new Promise((r) => setTimeout(r, 400));
  }
  return fs.existsSync(filePath);
}

async function saveParsedToMongo(db, parsed) {
  const { fileName, voters, totalPages, detectedPart, coverMeta, isLikelyScanned, samplePages } = parsed;

  await db.collection("voters").deleteMany({
    assemblyNo: ASSEMBLY_NO,
    sourceFile: fileName,
  });

  if (detectedPart && coverMeta) {
    const maleCount = voters.filter((v) => v.gender === "Male").length;
    const femaleCount = voters.filter((v) => v.gender === "Female").length;
    await db.collection("parts").updateOne(
      { assemblyNo: ASSEMBLY_NO, partNumber: detectedPart },
      {
        $set: {
          village: coverMeta.village || "",
          postOffice: coverMeta.postOffice || "",
          policeStation: coverMeta.policeStation || "",
          panchayat: coverMeta.panchayat || "",
          block: coverMeta.block || "",
          tehsil: coverMeta.tehsil || "",
          district: coverMeta.district || "",
          pinCode: coverMeta.pinCode || "",
          anubhagDefault: coverMeta.anubhagDefault || "",
          maleCount,
          femaleCount,
          totalVoters: voters.length,
          updatedAt: new Date(),
        },
      }
    );
  }

  await db.collection("uploaded_files").updateOne(
    { fileName },
    {
      $set: {
        fileName,
        totalPages: totalPages || 1,
        detectedPart: detectedPart ?? null,
        voterCount: voters.length,
        isLikelyScanned: Boolean(isLikelyScanned),
        samplePages: samplePages || [],
        assemblyNo: ASSEMBLY_NO,
        uploadedAt: new Date(),
      },
    },
    { upsert: true }
  );

  if (voters.length > 0) {
    const docs = voters.map((v) => ({
      ...v,
      assemblyNo: ASSEMBLY_NO,
      savedAt: new Date(),
    }));
    await db.collection("voters").insertMany(docs, { ordered: false });
  }
}

function moveFileSafe(srcPath, destDir) {
  const base = path.basename(srcPath);
  const destPath = path.join(destDir, base);
  if (fs.existsSync(destPath)) {
    fs.unlinkSync(destPath);
  }
  fs.renameSync(srcPath, destPath);
  return destPath;
}

async function processFile(filePath) {
  const fileName = path.basename(filePath);
  if (!isSupportedFile(fileName) || inFlight.has(filePath)) return;
  inFlight.add(filePath);

  try {
    const ready = await waitForStableFile(filePath);
    if (!ready) return;

    console.log(`[Importer] Parsing ${fileName}...`);
    const parsed = await parseVoterFileNode(filePath);

    if (parsed.voters.length === 0) {
      console.warn(
        `[Importer] ${fileName}: 0 voters extracted (${
          parsed.isLikelyScanned ? "likely scanned image PDF" : "unrecognized format"
        }). Moving to imports/failed/.`
      );
      moveFileSafe(filePath, FAILED_DIR);
      return;
    }

    const db = await connectDb();
    try {
      await saveParsedToMongo(db, parsed);
    } catch (dbErr) {
      if (/ECONNRESET|ETIMEDOUT|pool|network/i.test(dbErr.message || "")) {
        console.warn(`[Importer] Transient DB error on ${fileName}, retrying once...`);
        await new Promise((r) => setTimeout(r, 1500));
        await saveParsedToMongo(await connectDb(), parsed);
      } else {
        throw dbErr;
      }
    }
    moveFileSafe(filePath, PROCESSED_DIR);
    console.log(
      `[Importer] Saved ${parsed.voters.length} voter(s) from ${fileName} (Part ${
        parsed.detectedPart ?? "?"
      }) -> MongoDB & moved to imports/processed/`
    );
  } catch (err) {
    console.error(`[Importer] Error processing ${fileName}:`, err.message);
    try {
      if (fs.existsSync(filePath)) moveFileSafe(filePath, FAILED_DIR);
    } catch {
      // ignore move failure
    }
  } finally {
    inFlight.delete(filePath);
  }
}

let isScanning = false;

async function scanImportsFolder() {
  if (isScanning) return;
  isScanning = true;
  try {
    ensureDirs();
    const entries = fs
      .readdirSync(IMPORTS_DIR, { withFileTypes: true })
      .filter((ent) => ent.isFile() && isSupportedFile(ent.name));
    // Process in small batches of 3 to avoid overwhelming MongoDB connection pool
    for (let i = 0; i < entries.length; i += 3) {
      const batch = entries.slice(i, i + 3);
      await Promise.all(batch.map((ent) => processFile(path.join(IMPORTS_DIR, ent.name))));
    }
  } finally {
    isScanning = false;
  }
}

async function main() {
  const runOnce = process.argv.includes("--once");
  ensureDirs();
  console.log(`[Importer] Watching folder: ${IMPORTS_DIR}`);

  await scanImportsFolder();

  if (runOnce) {
    await closeDb();
    return;
  }

  let debounceTimer = null;
  const triggerScan = () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      scanImportsFolder().catch((e) => console.error("[Importer] Scan error:", e.message));
    }, 500);
  };

  fs.watch(IMPORTS_DIR, { persistent: true }, (_eventType, filename) => {
    if (filename && isSupportedFile(filename)) {
      triggerScan();
    }
  });

  // Safety fallback poll every 5s in case OS misses a rename event
  setInterval(() => {
    scanImportsFolder().catch(() => {});
  }, 5000);
}

main().catch(async (err) => {
  console.error("[Importer] Fatal error:", err);
  await closeDb();
  process.exit(1);
});

