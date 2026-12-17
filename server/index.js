import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ObjectId } from "mongodb";
import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import { connectDb, seedConstituencyAndParts } from "./db.js";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, "..", "dist");
const app = express();
const PORT = Number(process.env.PORT || 5000);
const HOST = process.env.HOST || "0.0.0.0";
const ASSEMBLY_NO = 353;

app.use(cors());
app.use(express.json({ limit: "25mb" }));

let dbReady = false;
let dbError = null;

async function ensureDb(req, res, next) {
  try {
    req.db = await connectDb();
    dbReady = true;
    dbError = null;
    next();
  } catch (err) {
    dbReady = false;
    dbError = err.message || "MongoDB connection failed";
    res.status(503).json({
      ok: false,
      error: dbError,
    });
  }
}

app.get("/api/health", async (req, res) => {
  try {
    const db = await connectDb();
    await db.command({ ping: 1 });
    dbReady = true;
    dbError = null;
    const [partsCount, votersCount, editedCount, filesCount, bookmarksCount] = await Promise.all([
      db.collection("parts").countDocuments({ assemblyNo: ASSEMBLY_NO }),
      db.collection("voters").countDocuments({ assemblyNo: ASSEMBLY_NO }),
      db.collection("voters").countDocuments({ assemblyNo: ASSEMBLY_NO, edited: true }),
      db.collection("uploaded_files").countDocuments({}),
      db.collection("bookmarks").countDocuments({ assemblyNo: ASSEMBLY_NO }),
    ]);
    res.json({
      ok: true,
      connected: true,
      dbName: db.databaseName,
      partsCount,
      votersCount,
      editedCount,
      filesCount,
      bookmarksCount,
    });
  } catch (err) {
    dbReady = false;
    dbError = err.message || "Connection error";
    res.status(503).json({
      ok: false,
      connected: false,
      error: dbError,
    });
  }
});

app.get("/api/constituency", ensureDb, async (req, res) => {
  try {
    let metadata = await req.db.collection("constituencies").findOne(
      { assemblyNo: ASSEMBLY_NO },
      { projection: { _id: 0 } }
    );
    let parts = await req.db
      .collection("parts")
      .find({ assemblyNo: ASSEMBLY_NO }, { projection: { _id: 0 } })
      .sort({ partNumber: 1 })
      .toArray();

    if (!metadata || parts.length < 454) {
      await seedConstituencyAndParts(req.db);
      metadata = await req.db.collection("constituencies").findOne(
        { assemblyNo: ASSEMBLY_NO },
        { projection: { _id: 0 } }
      );
      parts = await req.db
        .collection("parts")
        .find({ assemblyNo: ASSEMBLY_NO }, { projection: { _id: 0 } })
        .sort({ partNumber: 1 })
        .toArray();
    }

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
    const docs = await req.db
      .collection("bookmarks")
      .find({ assemblyNo: ASSEMBLY_NO }, { projection: { _id: 0, partNumber: 1 } })
      .sort({ partNumber: 1 })
      .toArray();
    res.json({ ok: true, partNumbers: docs.map((d) => d.partNumber) });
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
    if (starred) {
      await req.db.collection("bookmarks").updateOne(
        { assemblyNo: ASSEMBLY_NO, partNumber },
        { $set: { assemblyNo: ASSEMBLY_NO, partNumber, updatedAt: new Date() } },
        { upsert: true }
      );
    } else {
      await req.db.collection("bookmarks").deleteOne({ assemblyNo: ASSEMBLY_NO, partNumber });
    }
    res.json({ ok: true, partNumber, starred });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

let cachedParts = null;
let cachedPartsAt = 0;

async function getPartsCached(db) {
  const now = Date.now();
  if (cachedParts && now - cachedPartsAt < 30000) {
    return cachedParts;
  }
  cachedParts = await db
    .collection("parts")
    .find(
      { assemblyNo: ASSEMBLY_NO },
      { projection: { _id: 0, partNumber: 1, block: 1, village: 1, partName: 1, panchayat: 1 } }
    )
    .toArray();
  cachedPartsAt = now;
  return cachedParts;
}

function escapeRegex(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function buildVotersQuery(db, params = {}, { includeSearch = true } = {}) {
  const andClauses = [{ assemblyNo: ASSEMBLY_NO }];

  const partNumberParam = params.partNumber;
  if (partNumberParam && partNumberParam !== "ALL") {
    const partNum = Number(partNumberParam);
    if (Number.isInteger(partNum)) {
      andClauses.push({ partNumber: partNum });
    }
  }

  const blockParam = String(params.block || "").trim();
  const villageParam = String(params.village || "").trim();
  const needsPartsLookup =
    (blockParam && blockParam !== "ALL") ||
    (villageParam && villageParam !== "ALL") ||
    (includeSearch && String(params.search || "").trim() !== "");

  let allParts = null;
  if (needsPartsLookup) {
    allParts = await getPartsCached(db);
  }

  if ((blockParam && blockParam !== "ALL") || (villageParam && villageParam !== "ALL")) {
    const isUnassignedBlock = blockParam === "__UNASSIGNED__" || blockParam === "अन्य / Unassigned Block";
    const matchingPartNumbers = allParts
      .filter((p) => {
        if (blockParam && blockParam !== "ALL") {
          const pBlock = String(p.block || "").trim();
          if (isUnassignedBlock) {
            if (pBlock !== "") return false;
          } else if (pBlock !== blockParam) {
            return false;
          }
        }
        if (villageParam && villageParam !== "ALL") {
          if (String(p.village || "").trim() !== villageParam) return false;
        }
        return true;
      })
      .map((p) => p.partNumber);

    const manualLocFilter = {};
    if (blockParam && blockParam !== "ALL" && !isUnassignedBlock) manualLocFilter.block = blockParam;
    if (villageParam && villageParam !== "ALL") manualLocFilter.village = villageParam;

    const locOr = [{ partNumber: { $in: matchingPartNumbers } }];
    if (Object.keys(manualLocFilter).length > 0) {
      locOr.push(manualLocFilter);
    }
    andClauses.push({ $or: locOr });
  }

  const anubhagParam = String(params.anubhag || "").trim();
  if (anubhagParam && anubhagParam !== "ALL") {
    andClauses.push({ anubhag: anubhagParam });
  }

  const genderParam = String(params.gender || "").trim();
  if (genderParam && genderParam !== "ALL") {
    andClauses.push({ gender: genderParam });
  }

  const ageMin = params.ageMin !== undefined && params.ageMin !== "" ? Number(params.ageMin) : null;
  const ageMax = params.ageMax !== undefined && params.ageMax !== "" ? Number(params.ageMax) : null;
  if (Number.isFinite(ageMin) || Number.isFinite(ageMax)) {
    const ageRange = {};
    if (Number.isFinite(ageMin)) ageRange.$gte = ageMin;
    if (Number.isFinite(ageMax)) ageRange.$lte = ageMax;
    andClauses.push({ age: ageRange });
  }

  const houseNo = String(params.houseNo || "").trim();
  if (houseNo) {
    andClauses.push({ houseNo: new RegExp(escapeRegex(houseNo), "i") });
  }

  const mobileStatus = String(params.mobileStatus || "").trim().toUpperCase();
  if (mobileStatus === "HAS") {
    andClauses.push({ mobileNo: { $exists: true, $nin: ["", null] } });
  } else if (mobileStatus === "NONE") {
    andClauses.push({
      $or: [{ mobileNo: { $exists: false } }, { mobileNo: null }, { mobileNo: "" }],
    });
  }

  const mobileNo = String(params.mobileNo || "").trim();
  if (mobileNo) {
    andClauses.push({ mobileNo: new RegExp(escapeRegex(mobileNo), "i") });
  }

  if (includeSearch) {
    const search = String(params.search || "").trim();
    if (search) {
      // Fast index path for EPIC ID queries (e.g. AVX2328433, UP/44/208/..., HKY123)
      if (/^[A-Za-z]{2,4}[\/\\]?\d[A-Za-z0-9\/\\-]*$/.test(search)) {
        const upperEpic = search.replace(/\\/g, "/").toUpperCase();
        andClauses.push({ epicNo: new RegExp(`^${escapeRegex(upperEpic)}`) });
      } else {
        const rx = new RegExp(escapeRegex(search), "i");
        const orClauses = [
          { name: rx },
          { relationName: rx },
          { epicNo: rx },
          { mobileNo: rx },
          { houseNo: rx },
          { anubhag: rx },
          { location: rx },
        ];

        const partTokenMatch = search.match(/^(?:p|part\s*)\s*(\d{1,3})$/i);
        if (partTokenMatch) {
          orClauses.push({ partNumber: Number(partTokenMatch[1]) });
        }
        if (/^\d{1,4}$/.test(search)) {
          const num = Number(search);
          orClauses.push({ serialNo: num });
          if (num >= 1 && num <= 454) {
            orClauses.push({ partNumber: num });
          }
        }

        if (allParts) {
          const matchedParts = allParts
            .filter((p) =>
              [p.village, p.block, p.panchayat, p.partName].some((f) => f && rx.test(String(f)))
            )
            .map((p) => p.partNumber);
          if (matchedParts.length > 0 && matchedParts.length < 454) {
            orClauses.push({ partNumber: { $in: matchedParts } });
          }
        }

        andClauses.push({ $or: orClauses });
      }
    }
  }

  return andClauses.length === 1 ? andClauses[0] : { $and: andClauses };
}

app.get("/api/anubhags", ensureDb, async (req, res) => {
  try {
    const query = await buildVotersQuery(req.db, req.query, { includeSearch: false });
    const raw = await req.db.collection("voters").distinct("anubhag", query);
    const anubhags = raw
      .filter((s) => typeof s === "string" && s.trim().length > 0)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    res.json({ ok: true, anubhags });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get("/api/voters/export", ensureDb, async (req, res) => {
  try {
    const format = String(req.query.format || "csv").toLowerCase();
    const query = await buildVotersQuery(req.db, req.query);
    const maxExport = Math.min(Math.max(Number(req.query.max) || 50000, 1), 100000);

    const rawVoters = await req.db
      .collection("voters")
      .find(query, { projection: { rawText: 0 } })
      .sort({ partNumber: 1, serialNo: 1 })
      .limit(maxExport)
      .toArray();

    const voters = rawVoters.map(({ _id, ...rest }) => ({
      id: String(_id),
      ...rest,
    }));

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
    const query = await buildVotersQuery(req.db, req.query);

    if (!hasPagination) {
      const rawVoters = await req.db
        .collection("voters")
        .find(query, { projection: { rawText: 0 } })
        .sort({ partNumber: 1, serialNo: 1 })
        .toArray();
      const voters = rawVoters.map(({ _id, ...rest }) => ({
        id: String(_id),
        ...rest,
      }));
      return res.json({ ok: true, voters });
    }

    const limitParam = req.query.limit;
    const limit =
      limitParam === "all" ? 2000 : Math.min(Math.max(Number(limitParam) || 50, 1), 2000);
    const requestedPage = Math.max(Number(req.query.page) || 1, 1);

    const hasNarrowFilter =
      JSON.stringify(query) !== JSON.stringify({ assemblyNo: ASSEMBLY_NO });

    const [totalCount, matchingCount] = await Promise.all([
      req.db.collection("voters").estimatedDocumentCount(),
      hasNarrowFilter
        ? req.db.collection("voters").countDocuments(query)
        : Promise.resolve(null),
    ]);

    const effectiveMatching = matchingCount ?? totalCount;
    const totalPages = Math.max(1, Math.ceil(effectiveMatching / limit));
    const page = Math.min(requestedPage, totalPages);
    const skip = (page - 1) * limit;

    const rawVoters = await req.db
      .collection("voters")
      .find(query, { projection: { rawText: 0 } })
      .sort({ partNumber: 1, serialNo: 1 })
      .skip(skip)
      .limit(limit)
      .toArray();

    const voters = rawVoters.map(({ _id, ...rest }) => ({
      id: String(_id),
      ...rest,
    }));

    return res.json({
      ok: true,
      voters,
      totalCount,
      matchingCount: effectiveMatching,
      page,
      limit,
      totalPages,
    });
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

    const fileNames = files.map((f) => f.fileName).filter(Boolean);
    if (fileNames.length > 0) {
      await req.db.collection("voters").deleteMany({
        assemblyNo: ASSEMBLY_NO,
        sourceFile: { $in: fileNames },
      });
    }

    for (const f of files) {
      if (!f.fileName) continue;
      await req.db.collection("uploaded_files").updateOne(
        { fileName: f.fileName },
        {
          $set: {
            ...f,
            assemblyNo: ASSEMBLY_NO,
            uploadedAt: new Date(),
          },
        },
        { upsert: true }
      );
      if (f.detectedPart && f.coverMeta) {
        const partVoters = voters.filter((v) => v.partNumber === f.detectedPart);
        await req.db.collection("parts").updateOne(
          { assemblyNo: ASSEMBLY_NO, partNumber: f.detectedPart },
          {
            $set: {
              village: f.coverMeta.village || "",
              postOffice: f.coverMeta.postOffice || "",
              policeStation: f.coverMeta.policeStation || "",
              panchayat: f.coverMeta.panchayat || "",
              block: f.coverMeta.block || "",
              tehsil: f.coverMeta.tehsil || "",
              district: f.coverMeta.district || "",
              pinCode: f.coverMeta.pinCode || "",
              anubhagDefault: f.coverMeta.anubhagDefault || "",
              maleCount: partVoters.filter((v) => v.gender === "Male").length,
              femaleCount: partVoters.filter((v) => v.gender === "Female").length,
              totalVoters: partVoters.length,
              updatedAt: new Date(),
            },
          }
        );
      }
    }

    let insertedDocs = [];
    if (voters.length > 0) {
      const docs = voters.map((v) => {
        const { id, ...clean } = v;
        return {
          ...clean,
          assemblyNo: ASSEMBLY_NO,
          edited: Boolean(v.edited),
          savedAt: new Date(),
        };
      });
      const insertRes = await req.db.collection("voters").insertMany(docs, { ordered: false });
      insertedDocs = docs.map((d, idx) => ({
        id: String(insertRes.insertedIds[idx]),
        ...d,
      }));
    }

    const totalVoters = await req.db.collection("voters").countDocuments({ assemblyNo: ASSEMBLY_NO });
    res.json({
      ok: true,
      insertedVoters: voters.length,
      totalVoters,
      voters: insertedDocs,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

function buildVoterLocation(village, block, fallbackLocation = "") {
  const v = String(village || "").trim();
  const b = String(block || "").trim();
  if (v && b) return `${v} (${b})`;
  if (v || b) return v || b;
  return String(fallbackLocation || "").trim();
}

async function syncPartCounts(db, partNumber) {
  if (!Number.isInteger(partNumber) || partNumber < 1) return;
  const partVoters = await db
    .collection("voters")
    .find({ assemblyNo: ASSEMBLY_NO, partNumber }, { projection: { gender: 1 } })
    .toArray();
  await db.collection("parts").updateOne(
    { assemblyNo: ASSEMBLY_NO, partNumber },
    {
      $set: {
        maleCount: partVoters.filter((v) => v.gender === "Male").length,
        femaleCount: partVoters.filter((v) => v.gender === "Female").length,
        totalVoters: partVoters.length,
        updatedAt: new Date(),
      },
    }
  );
}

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

    const partDoc = partNumber
      ? await req.db.collection("parts").findOne({ assemblyNo: ASSEMBLY_NO, partNumber })
      : null;

    let serialNo =
      body.serialNo !== undefined && body.serialNo !== null && body.serialNo !== ""
        ? Number(body.serialNo)
        : null;
    if (serialNo === null && partNumber) {
      const lastInPart = await req.db
        .collection("voters")
        .find({ assemblyNo: ASSEMBLY_NO, partNumber }, { projection: { serialNo: 1 } })
        .sort({ serialNo: -1 })
        .limit(1)
        .toArray();
      serialNo = (lastInPart[0]?.serialNo || 0) + 1;
    }

    const village = String(body.village ?? partDoc?.village ?? "").trim();
    const block = String(body.block ?? partDoc?.block ?? "").trim();
    const anubhag = String(body.anubhag ?? partDoc?.anubhagDefault ?? "").trim();
    const ageVal =
      body.age !== undefined && body.age !== null && body.age !== "" ? Number(body.age) : null;

    const doc = {
      assemblyNo: ASSEMBLY_NO,
      partNumber,
      serialNo,
      epicNo: String(body.epicNo || "").trim().toUpperCase(),
      name,
      relationType: String(body.relationType || "").trim(),
      relationName: String(body.relationName || "").trim(),
      village,
      block,
      location: buildVoterLocation(village, block, body.location),
      anubhag,
      houseNo: String(body.houseNo || "").trim(),
      age: Number.isFinite(ageVal) ? ageVal : null,
      gender: String(body.gender || "").trim(),
      mobileNo: String(body.mobileNo || "").trim(),
      status: String(body.status || "Active").trim() || "Active",
      edited: false,
      isManual: true,
      sourceFile: "manual-entry",
      savedAt: new Date(),
    };

    const insertRes = await req.db.collection("voters").insertOne(doc);

    if (partNumber) {
      const partUpdates = {};
      if (village && !partDoc?.village) partUpdates.village = village;
      if (block && !partDoc?.block) partUpdates.block = block;
      if (anubhag && !partDoc?.anubhagDefault) partUpdates.anubhagDefault = anubhag;
      if (Object.keys(partUpdates).length > 0) {
        await req.db
          .collection("parts")
          .updateOne({ assemblyNo: ASSEMBLY_NO, partNumber }, { $set: partUpdates });
      }
      await syncPartCounts(req.db, partNumber);
    }

    res.status(201).json({
      ok: true,
      voter: { id: String(insertRes.insertedId), ...doc },
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.put("/api/voters/:id", ensureDb, async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ ok: false, error: "Invalid voter id" });
    }
    const allowed = [
      "partNumber",
      "serialNo",
      "epicNo",
      "name",
      "relationType",
      "relationName",
      "village",
      "block",
      "location",
      "anubhag",
      "houseNo",
      "age",
      "gender",
      "mobileNo",
      "status",
    ];
    const updateFields = { edited: true, updatedAt: new Date() };
    for (const key of allowed) {
      if (req.body && key in req.body) {
        updateFields[key] = req.body[key];
      }
    }
    if ("village" in updateFields || "block" in updateFields) {
      updateFields.location = buildVoterLocation(
        updateFields.village,
        updateFields.block,
        updateFields.location
      );
    }

    const result = await req.db.collection("voters").findOneAndUpdate(
      { _id: new ObjectId(id), assemblyNo: ASSEMBLY_NO },
      { $set: updateFields },
      { returnDocument: "after" }
    );
    if (!result) {
      return res.status(404).json({ ok: false, error: "Voter not found" });
    }
    const { _id, ...rest } = result;
    res.json({ ok: true, voter: { id: String(_id), ...rest } });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.delete("/api/voters", ensureDb, async (req, res) => {
  try {
    await Promise.all([
      req.db.collection("voters").deleteMany({ assemblyNo: ASSEMBLY_NO }),
      req.db.collection("uploaded_files").deleteMany({}),
    ]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

if (fs.existsSync(path.join(DIST_DIR, "index.html"))) {
  app.use(express.static(DIST_DIR));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api")) return next();
    return res.sendFile(path.join(DIST_DIR, "index.html"));
  });
}

async function start() {
  app.listen(PORT, HOST, () => {
    console.log(`API server listening on http://${HOST}:${PORT}`);
  });

  try {
    const db = await connectDb();
    dbReady = true;
    const count = await db.collection("parts").countDocuments({ assemblyNo: ASSEMBLY_NO });
    if (count < 454) {
      const res = await seedConstituencyAndParts(db);
      console.log(`Auto-seeded ${res.partsSeeded} parts into MongoDB (${db.databaseName}).`);
    } else {
      console.log(`MongoDB connected (${db.databaseName}) with ${count} parts.`);
    }
  } catch (err) {
    dbReady = false;
    dbError = err.message;
    console.error("Initial MongoDB connection warning:", err.message);
  }
}

start();

