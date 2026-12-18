import { ObjectId } from "mongodb";
import { connectDb, seedConstituencyAndParts } from "./db.js";

const ASSEMBLY_NO = 353;

let cachedParts = null;
let cachedPartsAt = 0;

function invalidatePartsCache() {
  cachedParts = null;
  cachedPartsAt = 0;
}

function escapeRegex(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildVoterLocation(village, block, fallbackLocation = "") {
  const v = String(village || "").trim();
  const b = String(block || "").trim();
  if (v && b) return `${v} (${b})`;
  if (v || b) return v || b;
  return String(fallbackLocation || "").trim();
}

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
    const isUnassignedBlock =
      blockParam === "__UNASSIGNED__" || blockParam === "अन्य / Unassigned Block";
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

  const ageMin =
    params.ageMin !== undefined && params.ageMin !== "" ? Number(params.ageMin) : null;
  const ageMax =
    params.ageMax !== undefined && params.ageMax !== "" ? Number(params.ageMax) : null;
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
  invalidatePartsCache();
}

export const mongoStore = {
  provider: "mongodb",

  async ensureConnected() {
    return connectDb();
  },

  async ensureBootstrapped() {
    const db = await connectDb();
    const count = await db.collection("parts").countDocuments({ assemblyNo: ASSEMBLY_NO });
    if (count < 454) {
      await seedConstituencyAndParts(db);
      invalidatePartsCache();
    }
  },

  async getHealth() {
    const db = await connectDb();
    await db.command({ ping: 1 });
    const [partsCount, votersCount, editedCount, filesCount, bookmarksCount] = await Promise.all([
      db.collection("parts").countDocuments({ assemblyNo: ASSEMBLY_NO }),
      db.collection("voters").countDocuments({ assemblyNo: ASSEMBLY_NO }),
      db.collection("voters").countDocuments({ assemblyNo: ASSEMBLY_NO, edited: true }),
      db.collection("uploaded_files").countDocuments({}),
      db.collection("bookmarks").countDocuments({ assemblyNo: ASSEMBLY_NO }),
    ]);
    return {
      ok: true,
      connected: true,
      provider: "mongodb",
      dbName: db.databaseName,
      partsCount,
      votersCount,
      editedCount,
      filesCount,
      bookmarksCount,
    };
  },

  async getConstituency() {
    const db = await connectDb();
    let metadata = await db
      .collection("constituencies")
      .findOne({ assemblyNo: ASSEMBLY_NO }, { projection: { _id: 0 } });
    let parts = await db
      .collection("parts")
      .find({ assemblyNo: ASSEMBLY_NO }, { projection: { _id: 0 } })
      .sort({ partNumber: 1 })
      .toArray();

    if (!metadata || parts.length < 454) {
      await seedConstituencyAndParts(db);
      invalidatePartsCache();
      metadata = await db
        .collection("constituencies")
        .findOne({ assemblyNo: ASSEMBLY_NO }, { projection: { _id: 0 } });
      parts = await db
        .collection("parts")
        .find({ assemblyNo: ASSEMBLY_NO }, { projection: { _id: 0 } })
        .sort({ partNumber: 1 })
        .toArray();
    }
    return { metadata, parts };
  },

  async getBookmarks() {
    const db = await connectDb();
    const docs = await db
      .collection("bookmarks")
      .find({ assemblyNo: ASSEMBLY_NO }, { projection: { _id: 0, partNumber: 1 } })
      .sort({ partNumber: 1 })
      .toArray();
    return docs.map((d) => d.partNumber);
  },

  async setBookmark(partNumber, starred) {
    const db = await connectDb();
    if (starred) {
      await db
        .collection("bookmarks")
        .updateOne(
          { assemblyNo: ASSEMBLY_NO, partNumber },
          { $set: { assemblyNo: ASSEMBLY_NO, partNumber, updatedAt: new Date() } },
          { upsert: true }
        );
    } else {
      await db.collection("bookmarks").deleteOne({ assemblyNo: ASSEMBLY_NO, partNumber });
    }
  },

  async getAnubhags(params) {
    const db = await connectDb();
    const query = await buildVotersQuery(db, params, { includeSearch: false });
    const raw = await db.collection("voters").distinct("anubhag", query);
    return raw
      .filter((s) => typeof s === "string" && s.trim().length > 0)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  },

  async exportVoters(params, maxExport) {
    const db = await connectDb();
    const query = await buildVotersQuery(db, params);
    const rawVoters = await db
      .collection("voters")
      .find(query, { projection: { rawText: 0 } })
      .sort({ partNumber: 1, serialNo: 1 })
      .limit(maxExport)
      .toArray();
    return rawVoters.map(({ _id, ...rest }) => ({ id: String(_id), ...rest }));
  },

  async getVoters(params, { hasPagination, limit, requestedPage }) {
    const db = await connectDb();
    const query = await buildVotersQuery(db, params);

    if (!hasPagination) {
      const rawVoters = await db
        .collection("voters")
        .find(query, { projection: { rawText: 0 } })
        .sort({ partNumber: 1, serialNo: 1 })
        .toArray();
      return {
        voters: rawVoters.map(({ _id, ...rest }) => ({ id: String(_id), ...rest })),
      };
    }

    const hasNarrowFilter = JSON.stringify(query) !== JSON.stringify({ assemblyNo: ASSEMBLY_NO });
    const [totalCount, matchingCount] = await Promise.all([
      db.collection("voters").estimatedDocumentCount(),
      hasNarrowFilter ? db.collection("voters").countDocuments(query) : Promise.resolve(null),
    ]);

    const effectiveMatching = matchingCount ?? totalCount;
    const totalPages = Math.max(1, Math.ceil(effectiveMatching / limit));
    const page = Math.min(requestedPage, totalPages);
    const skip = (page - 1) * limit;

    const rawVoters = await db
      .collection("voters")
      .find(query, { projection: { rawText: 0 } })
      .sort({ partNumber: 1, serialNo: 1 })
      .skip(skip)
      .limit(limit)
      .toArray();

    return {
      voters: rawVoters.map(({ _id, ...rest }) => ({ id: String(_id), ...rest })),
      totalCount,
      matchingCount: effectiveMatching,
      page,
      limit,
      totalPages,
    };
  },

  async saveBatch(files, voters) {
    const db = await connectDb();
    const fileNames = files.map((f) => f.fileName).filter(Boolean);
    if (fileNames.length > 0) {
      await db.collection("voters").deleteMany({
        assemblyNo: ASSEMBLY_NO,
        sourceFile: { $in: fileNames },
      });
    }

    for (const f of files) {
      if (!f.fileName) continue;
      await db.collection("uploaded_files").updateOne(
        { fileName: f.fileName },
        { $set: { ...f, assemblyNo: ASSEMBLY_NO, uploadedAt: new Date() } },
        { upsert: true }
      );
      if (f.detectedPart && f.coverMeta) {
        const partVoters = voters.filter((v) => v.partNumber === f.detectedPart);
        await db.collection("parts").updateOne(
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
      const insertRes = await db.collection("voters").insertMany(docs, { ordered: false });
      insertedDocs = docs.map((d, idx) => ({
        id: String(insertRes.insertedIds[idx]),
        ...d,
      }));
    }

    invalidatePartsCache();
    const totalVoters = await db.collection("voters").countDocuments({ assemblyNo: ASSEMBLY_NO });
    return {
      insertedVoters: voters.length,
      totalVoters,
      voters: insertedDocs,
    };
  },

  async createVoter(body) {
    const db = await connectDb();
    const name = String(body.name || "").trim();
    const partNumber =
      body.partNumber !== undefined && body.partNumber !== null && body.partNumber !== ""
        ? Number(body.partNumber)
        : null;

    const partDoc = partNumber
      ? await db.collection("parts").findOne({ assemblyNo: ASSEMBLY_NO, partNumber })
      : null;

    let serialNo =
      body.serialNo !== undefined && body.serialNo !== null && body.serialNo !== ""
        ? Number(body.serialNo)
        : null;
    if (serialNo === null && partNumber) {
      const lastInPart = await db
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

    const insertRes = await db.collection("voters").insertOne(doc);

    if (partNumber) {
      const partUpdates = {};
      if (village && !partDoc?.village) partUpdates.village = village;
      if (block && !partDoc?.block) partUpdates.block = block;
      if (anubhag && !partDoc?.anubhagDefault) partUpdates.anubhagDefault = anubhag;
      if (Object.keys(partUpdates).length > 0) {
        await db
          .collection("parts")
          .updateOne({ assemblyNo: ASSEMBLY_NO, partNumber }, { $set: partUpdates });
      }
      await syncPartCounts(db, partNumber);
    }

    return { id: String(insertRes.insertedId), ...doc };
  },

  async updateVoter(id, body) {
    if (!ObjectId.isValid(id)) {
      return { invalidId: true };
    }
    const db = await connectDb();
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
      if (body && key in body) {
        updateFields[key] = body[key];
      }
    }
    if ("village" in updateFields || "block" in updateFields) {
      updateFields.location = buildVoterLocation(
        updateFields.village,
        updateFields.block,
        updateFields.location
      );
    }

    const result = await db
      .collection("voters")
      .findOneAndUpdate(
        { _id: new ObjectId(id), assemblyNo: ASSEMBLY_NO },
        { $set: updateFields },
        { returnDocument: "after" }
      );
    if (!result) {
      return { notFound: true };
    }
    const { _id, ...rest } = result;
    return { voter: { id: String(_id), ...rest } };
  },

  async deleteAllVoters() {
    const db = await connectDb();
    await Promise.all([
      db.collection("voters").deleteMany({ assemblyNo: ASSEMBLY_NO }),
      db.collection("uploaded_files").deleteMany({}),
    ]);
  },
};

