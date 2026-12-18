import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import { mongoStore } from "./mongoStore.js";
import { pgStore } from "./pgStore.js";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, "..", "dist");
const app = express();
const PORT = Number(process.env.PORT || 5000);
const HOST = process.env.HOST || "0.0.0.0";

const usePostgres =
  Boolean(process.env.DATABASE_URL) &&
  String(process.env.DB_PROVIDER || "").toLowerCase() !== "mongodb";
const store = usePostgres ? pgStore : mongoStore;

app.use(cors());
app.use(express.json({ limit: "25mb" }));

// Lightweight gzip compression for JSON/CSV API payloads >= 1 KB
app.use("/api", (req, res, next) => {
  const acceptEnc = String(req.headers["accept-encoding"] || "");
  if (!acceptEnc.includes("gzip")) return next();

  const origJson = res.json.bind(res);
  res.json = (body) => {
    const jsonStr = JSON.stringify(body);
    if (Buffer.byteLength(jsonStr, "utf8") < 1024) {
      return origJson(body);
    }
    const gz = zlib.gzipSync(jsonStr);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Encoding", "gzip");
    res.setHeader("Vary", "Accept-Encoding");
    return res.send(gz);
  };
  next();
});

async function ensureDb(req, res, next) {
  try {
    await store.ensureConnected();
    next();
  } catch (err) {
    res.status(503).json({
      ok: false,
      error: err.message || `${store.provider} connection failed`,
    });
  }
}

app.get("/api/health", async (req, res) => {
  try {
    const health = await store.getHealth();
    res.json(health);
  } catch (err) {
    res.status(503).json({
      ok: false,
      connected: false,
      provider: store.provider,
      error: err.message || "Connection error",
    });
  }
});

app.get("/api/constituency", ensureDb, async (req, res) => {
  try {
    const { metadata, parts } = await store.getConstituency();
    res.json({
      ok: true,
      metadata,
      partCount: parts.length,
      parts,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get("/api/bookmarks", ensureDb, async (req, res) => {
  try {
    const partNumbers = await store.getBookmarks();
    res.json({ ok: true, partNumbers });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.put("/api/bookmarks/:partNumber", ensureDb, async (req, res) => {
  try {
    const partNumber = Number(req.params.partNumber);
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 454) {
      return res.status(400).json({ ok: false, error: "Invalid partNumber" });
    }
    const starred = Boolean(req.body?.starred);
    await store.setBookmark(partNumber, starred);
    res.json({ ok: true, partNumber, starred });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get("/api/anubhags", ensureDb, async (req, res) => {
  try {
    const anubhags = await store.getAnubhags(req.query);
    res.json({ ok: true, anubhags });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get("/api/voters/export", ensureDb, async (req, res) => {
  try {
    const format = String(req.query.format || "csv").toLowerCase();
    const maxExport = Math.min(Math.max(Number(req.query.max) || 50000, 1), 100000);
    const voters = await store.exportVoters(req.query, maxExport);

    if (format === "json") {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="madhuban-voters.json"');
      return res.send(JSON.stringify(voters, null, 2));
    }

    const csvCell = (val) => `"${String(val ?? "").replaceAll('"', '""')}"`;
    const header = [
      "Serial No",
      "EPIC ID",
      "Name",
      "Relation Type",
      "Relation Name",
      "Location",
      "Anubhag",
      "House No",
      "Age",
      "Gender",
      "Mobile No",
      "Part Number",
      "Status",
    ];
    const lines = [header.join(",")];
    for (const v of voters) {
      lines.push(
        [
          v.serialNo ?? "",
          v.epicNo,
          v.name,
          v.relationType,
          v.relationName,
          v.location || "",
          v.anubhag || "",
          v.houseNo || "",
          v.age ?? "",
          v.gender || "",
          v.mobileNo || "",
          v.partNumber ?? "",
          v.status || "Active",
        ]
          .map(csvCell)
          .join(",")
      );
    }

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="madhuban-voters.csv"');
    return res.send("\uFEFF" + lines.join("\n"));
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.get("/api/voters", ensureDb, async (req, res) => {
  try {
    const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
    const limitParam = req.query.limit;
    const limit =
      limitParam === "all" ? 2000 : Math.min(Math.max(Number(limitParam) || 50, 1), 2000);
    const requestedPage = Math.max(Number(req.query.page) || 1, 1);

    const payload = await store.getVoters(req.query, {
      hasPagination,
      limit,
      requestedPage,
    });
    return res.json({ ok: true, ...payload });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.post("/api/voters/batch", ensureDb, async (req, res) => {
  try {
    const { files = [], voters = [] } = req.body || {};
    if (!Array.isArray(files) || !Array.isArray(voters)) {
      return res.status(400).json({ ok: false, error: "files and voters arrays are required" });
    }
    const result = await store.saveBatch(files, voters);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post("/api/voters", ensureDb, async (req, res) => {
  try {
    const body = req.body || {};
    const name = String(body.name || "").trim();
    if (!name) {
      return res.status(400).json({ ok: false, error: "Voter name is required" });
    }

    const partNumber =
      body.partNumber !== undefined && body.partNumber !== null && body.partNumber !== ""
        ? Number(body.partNumber)
        : null;
    if (partNumber !== null && (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 454)) {
      return res.status(400).json({ ok: false, error: "Invalid partNumber (must be 1-454)" });
    }

    const voter = await store.createVoter(body);
    res.status(201).json({ ok: true, voter });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.put("/api/voters/:id", ensureDb, async (req, res) => {
  try {
    const result = await store.updateVoter(req.params.id, req.body || {});
    if (result.invalidId) {
      return res.status(400).json({ ok: false, error: "Invalid voter id" });
    }
    if (result.notFound) {
      return res.status(404).json({ ok: false, error: "Voter not found" });
    }
    res.json({ ok: true, voter: result.voter });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.delete("/api/voters", ensureDb, async (req, res) => {
  try {
    await store.deleteAllVoters();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

if (!process.env.VERCEL && fs.existsSync(path.join(DIST_DIR, "index.html"))) {
  app.use(express.static(DIST_DIR));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api")) return next();
    return res.sendFile(path.join(DIST_DIR, "index.html"));
  });
}

async function start() {
  app.listen(PORT, HOST, () => {
    console.log(`API server listening on http://${HOST}:${PORT} (provider: ${store.provider})`);
  });

  try {
    await store.ensureBootstrapped();
    const health = await store.getHealth();
    console.log(
      `${store.provider} connected (${health.dbName}) with ${health.partsCount} parts and ${health.votersCount} voters.`
    );
  } catch (err) {
    console.error(`Initial ${store.provider} connection warning:`, err.message);
  }
}

if (!process.env.VERCEL) {
  start();
}

export default app;
