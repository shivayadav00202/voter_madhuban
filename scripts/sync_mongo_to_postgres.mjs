import "dotenv/config";
import { ObjectId } from "mongodb";
import { closeDb as closeMongo, connectDb as connectMongo } from "../server/db.js";
import { closePg, connectPg, ensurePgIndexes } from "../server/pgDb.js";

const BATCH_SIZE = 5000;
const ASSEMBLY_NO = 353;

function cleanStr(val) {
  return String(val ?? "").replace(/\u0000/g, "");
}

function toIntOrNull(val) {
  if (val === undefined || val === null || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function toDateOrNow(val) {
  if (!val) return new Date();
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

async function run() {
  console.log("[Sync] Connecting read-only to MongoDB and target Neon PostgreSQL...");
  const mongoDb = await connectMongo();
  const pgPool = await connectPg({ skipIndexes: true });

  try {
    // 1. Constituencies
    const constituencies = await mongoDb.collection("constituencies").find({}).toArray();
    for (const doc of constituencies) {
      const { _id, ...meta } = doc;
      const asmNo = Number(doc.assemblyNo || ASSEMBLY_NO);
      await pgPool.query(
        `INSERT INTO constituencies (assembly_no, metadata, updated_at)
         VALUES ($1, $2::jsonb, $3)
         ON CONFLICT (assembly_no) DO UPDATE SET
           metadata = EXCLUDED.metadata,
           updated_at = EXCLUDED.updated_at`,
        [asmNo, JSON.stringify(meta), toDateOrNow(doc.updatedAt)]
      );
    }
    console.log(`[Sync] Constituencies synced: ${constituencies.length}`);

    // 2. Parts (bulk upsert via UNNEST)
    const parts = await mongoDb.collection("parts").find({}).toArray();
    if (parts.length > 0) {
      await pgPool.query(
        `INSERT INTO parts (
           assembly_no, part_number, part_name, raw_part_name, base_location, facility_type,
           is_multi_room, location_group_key, room, sibling_parts,
           anubhag_default, block, village, panchayat, post_office, police_station,
           tehsil, district, pin_code, male_count, female_count, total_voters, updated_at
         )
         SELECT * FROM UNNEST(
           $1::int[], $2::int[], $3::text[], $4::text[], $5::text[], $6::text[],
           $7::boolean[], $8::text[], $9::text[], $10::jsonb[],
           $11::text[], $12::text[], $13::text[], $14::text[], $15::text[], $16::text[],
           $17::text[], $18::text[], $19::text[], $20::int[], $21::int[], $22::int[], $23::timestamptz[]
         )
         ON CONFLICT (assembly_no, part_number) DO UPDATE SET
           part_name = EXCLUDED.part_name,
           raw_part_name = EXCLUDED.raw_part_name,
           base_location = EXCLUDED.base_location,
           facility_type = EXCLUDED.facility_type,
           is_multi_room = EXCLUDED.is_multi_room,
           location_group_key = EXCLUDED.location_group_key,
           room = EXCLUDED.room,
           sibling_parts = EXCLUDED.sibling_parts,
           anubhag_default = EXCLUDED.anubhag_default,
           block = EXCLUDED.block,
           village = EXCLUDED.village,
           panchayat = EXCLUDED.panchayat,
           post_office = EXCLUDED.post_office,
           police_station = EXCLUDED.police_station,
           tehsil = EXCLUDED.tehsil,
           district = EXCLUDED.district,
           pin_code = EXCLUDED.pin_code,
           male_count = EXCLUDED.male_count,
           female_count = EXCLUDED.female_count,
           total_voters = EXCLUDED.total_voters,
           updated_at = EXCLUDED.updated_at`,
        [
          parts.map((p) => Number(p.assemblyNo || ASSEMBLY_NO)),
          parts.map((p) => Number(p.partNumber)),
          parts.map((p) => String(p.partName || "")),
          parts.map((p) => String(p.rawPartName || "")),
          parts.map((p) => String(p.baseLocation || "")),
          parts.map((p) => String(p.facilityType || "")),
          parts.map((p) => Boolean(p.isMultiRoom)),
          parts.map((p) => String(p.locationGroupKey || "")),
          parts.map((p) => String(p.room || "")),
          parts.map((p) => JSON.stringify(Array.isArray(p.siblingParts) ? p.siblingParts : [])),
          parts.map((p) => String(p.anubhagDefault || "")),
          parts.map((p) => String(p.block || "")),
          parts.map((p) => String(p.village || "")),
          parts.map((p) => String(p.panchayat || "")),
          parts.map((p) => String(p.postOffice || "")),
          parts.map((p) => String(p.policeStation || "")),
          parts.map((p) => String(p.tehsil || "")),
          parts.map((p) => String(p.district || "")),
          parts.map((p) => String(p.pinCode || "")),
          parts.map((p) => Number(p.maleCount || 0)),
          parts.map((p) => Number(p.femaleCount || 0)),
          parts.map((p) => Number(p.totalVoters || 0)),
          parts.map((p) => toDateOrNow(p.updatedAt)),
        ]
      );
    }
    console.log(`[Sync] Parts synced: ${parts.length}`);

    // 3. Uploaded files (bulk upsert via UNNEST)
    const uploadedFiles = await mongoDb.collection("uploaded_files").find({}).toArray();
    if (uploadedFiles.length > 0) {
      await pgPool.query(
        `INSERT INTO uploaded_files (
           file_name, assembly_no, total_pages, detected_part, voter_count,
           is_likely_scanned, sample_pages, uploaded_at
         )
         SELECT * FROM UNNEST(
           $1::text[], $2::int[], $3::int[], $4::int[], $5::int[],
           $6::boolean[], $7::jsonb[], $8::timestamptz[]
         )
         ON CONFLICT (file_name) DO UPDATE SET
           assembly_no = EXCLUDED.assembly_no,
           total_pages = EXCLUDED.total_pages,
           detected_part = EXCLUDED.detected_part,
           voter_count = EXCLUDED.voter_count,
           is_likely_scanned = EXCLUDED.is_likely_scanned,
           sample_pages = EXCLUDED.sample_pages,
           uploaded_at = EXCLUDED.uploaded_at`,
        [
          uploadedFiles.map((f) => String(f.fileName)),
          uploadedFiles.map((f) => Number(f.assemblyNo || ASSEMBLY_NO)),
          uploadedFiles.map((f) => Number(f.totalPages || 1)),
          uploadedFiles.map((f) => toIntOrNull(f.detectedPart)),
          uploadedFiles.map((f) => Number(f.voterCount || 0)),
          uploadedFiles.map((f) => Boolean(f.isLikelyScanned)),
          uploadedFiles.map((f) => JSON.stringify(Array.isArray(f.samplePages) ? f.samplePages : [])),
          uploadedFiles.map((f) => toDateOrNow(f.uploadedAt)),
        ]
      );
    }
    console.log(`[Sync] Uploaded files synced: ${uploadedFiles.length}`);

    // 4. Bookmarks
    const bookmarks = await mongoDb.collection("bookmarks").find({}).toArray();
    for (const b of bookmarks) {
      await pgPool.query(
        `INSERT INTO bookmarks (assembly_no, part_number, updated_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (assembly_no, part_number) DO UPDATE SET updated_at = EXCLUDED.updated_at`,
        [Number(b.assemblyNo || ASSEMBLY_NO), Number(b.partNumber), toDateOrNow(b.updatedAt)]
      );
    }
    console.log(`[Sync] Bookmarks synced: ${bookmarks.length}`);

    // 5. Voters (stream in 5,000-row batches from MongoDB read-only cursor, resuming if partial)
    const mongoVoterTotal = await mongoDb.collection("voters").countDocuments({});
    const existingPgRes = await pgPool.query(
      "SELECT COUNT(*)::int AS cnt, (SELECT mongo_id FROM voters ORDER BY id DESC LIMIT 1) AS last_mongo_id FROM voters"
    );
    const existingCount = existingPgRes.rows[0]?.cnt || 0;
    const lastMongoId = existingPgRes.rows[0]?.last_mongo_id || null;
    const canResume = existingCount > 0 && existingCount < mongoVoterTotal && lastMongoId && ObjectId.isValid(lastMongoId);

    let totalProcessed = canResume ? existingCount : 0;
    const mongoFilter = canResume ? { _id: { $gt: new ObjectId(lastMongoId) } } : {};
    const cursor = mongoDb.collection("voters").find(mongoFilter).sort({ _id: 1 }).batchSize(BATCH_SIZE);

    const flushBatch = async (batch) => {
      if (batch.length === 0) return;
      const mongoIds = [];
      const assemblyNos = [];
      const partNumbers = [];
      const serialNos = [];
      const epicNos = [];
      const names = [];
      const relationTypes = [];
      const relationNames = [];
      const villages = [];
      const blocks = [];
      const locations = [];
      const anubhags = [];
      const houseNos = [];
      const ages = [];
      const genders = [];
      const mobileNos = [];
      const statuses = [];
      const editeds = [];
      const isManuals = [];
      const pageNums = [];
      const sourceFiles = [];
      const rawTexts = [];
      const savedAts = [];
      const updatedAts = [];

      for (const v of batch) {
        mongoIds.push(String(v._id));
        assemblyNos.push(Number(v.assemblyNo || ASSEMBLY_NO));
        partNumbers.push(toIntOrNull(v.partNumber));
        serialNos.push(toIntOrNull(v.serialNo));
        epicNos.push(cleanStr(v.epicNo));
        names.push(cleanStr(v.name));
        relationTypes.push(cleanStr(v.relationType));
        relationNames.push(cleanStr(v.relationName));
        villages.push(cleanStr(v.village));
        blocks.push(cleanStr(v.block));
        locations.push(cleanStr(v.location));
        anubhags.push(cleanStr(v.anubhag));
        houseNos.push(cleanStr(v.houseNo));
        ages.push(toIntOrNull(v.age));
        genders.push(cleanStr(v.gender));
        mobileNos.push(cleanStr(v.mobileNo));
        statuses.push(cleanStr(v.status || "Active"));
        editeds.push(Boolean(v.edited));
        isManuals.push(Boolean(v.isManual));
        pageNums.push(toIntOrNull(v.pageNum));
        sourceFiles.push(cleanStr(v.sourceFile));
        rawTexts.push(cleanStr(v.rawText));
        savedAts.push(toDateOrNow(v.savedAt));
        updatedAts.push(v.updatedAt ? toDateOrNow(v.updatedAt) : null);
      }

      await pgPool.query(
        `INSERT INTO voters (
           mongo_id, assembly_no, part_number, serial_no, epic_no, name,
           relation_type, relation_name, village, block, location, anubhag,
           house_no, age, gender, mobile_no, status, edited, is_manual,
           page_num, source_file, raw_text, saved_at, updated_at
         )
         SELECT * FROM UNNEST(
           $1::text[], $2::int[], $3::int[], $4::int[], $5::text[], $6::text[],
           $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::text[],
           $13::text[], $14::int[], $15::text[], $16::text[], $17::text[], $18::boolean[], $19::boolean[],
           $20::int[], $21::text[], $22::text[], $23::timestamptz[], $24::timestamptz[]
         )
         ON CONFLICT (mongo_id) DO UPDATE SET
           part_number = EXCLUDED.part_number,
           serial_no = EXCLUDED.serial_no,
           epic_no = EXCLUDED.epic_no,
           name = EXCLUDED.name,
           relation_type = EXCLUDED.relation_type,
           relation_name = EXCLUDED.relation_name,
           village = EXCLUDED.village,
           block = EXCLUDED.block,
           location = EXCLUDED.location,
           anubhag = EXCLUDED.anubhag,
           house_no = EXCLUDED.house_no,
           age = EXCLUDED.age,
           gender = EXCLUDED.gender,
           mobile_no = EXCLUDED.mobile_no,
           status = EXCLUDED.status,
           edited = EXCLUDED.edited,
           is_manual = EXCLUDED.is_manual,
           updated_at = EXCLUDED.updated_at`,
        [
          mongoIds,
          assemblyNos,
          partNumbers,
          serialNos,
          epicNos,
          names,
          relationTypes,
          relationNames,
          villages,
          blocks,
          locations,
          anubhags,
          houseNos,
          ages,
          genders,
          mobileNos,
          statuses,
          editeds,
          isManuals,
          pageNums,
          sourceFiles,
          rawTexts,
          savedAts,
          updatedAts,
        ]
      );
    };

    console.log(
      `[Sync] Streaming voters from MongoDB (total: ${mongoVoterTotal}, existing PG rows: ${existingCount}${canResume ? `, resuming after ${lastMongoId}` : ""})...`
    );
    let batch = [];
    for await (const doc of cursor) {
      batch.push(doc);
      if (batch.length >= BATCH_SIZE) {
        await flushBatch(batch);
        totalProcessed += batch.length;
        batch = [];
        if (totalProcessed % 10000 === 0 || totalProcessed === mongoVoterTotal) {
          console.log(`[Sync] Voters progress: ${totalProcessed}/${mongoVoterTotal}`);
        }
      }
    }
    if (batch.length > 0) {
      await flushBatch(batch);
      totalProcessed += batch.length;
      console.log(`[Sync] Voters progress: ${totalProcessed}/${mongoVoterTotal}`);
    }

    // 6. Build indexes & update planner statistics
    console.log("[Sync] Building PostgreSQL indexes and analyzing tables...");
    await ensurePgIndexes(pgPool);
    await pgPool.query("ANALYZE constituencies; ANALYZE parts; ANALYZE voters; ANALYZE uploaded_files;");

    // 7. Parity audit
    const [pgConst, pgParts, pgVoters, pgFiles, pgGender, mongoGender] = await Promise.all([
      pgPool.query("SELECT COUNT(*)::int AS c FROM constituencies"),
      pgPool.query("SELECT COUNT(*)::int AS c FROM parts"),
      pgPool.query("SELECT COUNT(*)::int AS c, COUNT(*) FILTER (WHERE edited) ::int AS edited FROM voters"),
      pgPool.query("SELECT COUNT(*)::int AS c FROM uploaded_files"),
      pgPool.query("SELECT gender, COUNT(*)::int AS c FROM voters GROUP BY gender ORDER BY gender"),
      mongoDb.collection("voters").aggregate([{ $group: { _id: "$gender", c: { $sum: 1 } } }]).toArray(),
    ]);

    console.log("[Sync] Audit Summary:");
    console.log({
      mongo: {
        constituencies: constituencies.length,
        parts: parts.length,
        voters: mongoVoterTotal,
        uploadedFiles: uploadedFiles.length,
        genders: Object.fromEntries(mongoGender.map((g) => [g._id, g.c])),
      },
      postgres: {
        constituencies: pgConst.rows[0].c,
        parts: pgParts.rows[0].c,
        voters: pgVoters.rows[0].c,
        edited: pgVoters.rows[0].edited,
        uploadedFiles: pgFiles.rows[0].c,
        genders: Object.fromEntries(pgGender.rows.map((g) => [g.gender, g.c])),
      },
    });
  } finally {
    await closeMongo();
    await closePg();
  }
}

run().catch((err) => {
  console.error("[Sync] Failed:", err);
  process.exit(1);
});
