import { connectPg, seedConstituencyAndPartsPg } from "./pgDb.js";

const ASSEMBLY_NO = 353;

let cachedParts = null;
let cachedPartsAt = 0;
let cachedConstituency = null;
let cachedConstituencyAt = 0;
let cachedTotalVoters = null;
let cachedTotalVotersAt = 0;

function invalidatePartsCache() {
  cachedParts = null;
  cachedPartsAt = 0;
  cachedConstituency = null;
  cachedConstituencyAt = 0;
  cachedTotalVoters = null;
  cachedTotalVotersAt = 0;
}

function cleanStr(str) {
  return String(str ?? "").replace(/\u0000/g, "");
}

function escapeLike(str) {
  return String(str || "").replace(/[\\%_]/g, "\\$&");
}

function mapPartRow(r) {
  return {
    assemblyNo: r.assembly_no,
    partNumber: r.part_number,
    partName: r.part_name,
    rawPartName: r.raw_part_name,
    baseLocation: r.base_location,
    facilityType: r.facility_type,
    isMultiRoom: r.is_multi_room,
    locationGroupKey: r.location_group_key,
    room: r.room,
    siblingParts: Array.isArray(r.sibling_parts) ? r.sibling_parts : [],
    anubhagDefault: r.anubhag_default,
    block: r.block,
    village: r.village,
    panchayat: r.panchayat,
    postOffice: r.post_office,
    policeStation: r.police_station,
    tehsil: r.tehsil,
    district: r.district,
    pinCode: r.pin_code,
    maleCount: r.male_count,
    femaleCount: r.female_count,
    totalVoters: r.total_voters,
    updatedAt: r.updated_at,
  };
}

function mapVoterRow(r) {
  return {
    id: String(r.id),
    assemblyNo: r.assembly_no,
    partNumber: r.part_number,
    serialNo: r.serial_no,
    epicNo: r.epic_no,
    name: r.name,
    relationType: r.relation_type,
    relationName: r.relation_name,
    village: r.village,
    block: r.block,
    location: r.location,
    anubhag: r.anubhag,
    houseNo: r.house_no,
    age: r.age,
    gender: r.gender,
    mobileNo: r.mobile_no,
    status: r.status,
    edited: r.edited,
    isManual: r.is_manual,
    pageNum: r.page_num,
    sourceFile: r.source_file,
    savedAt: r.saved_at,
    updatedAt: r.updated_at,
  };
}

function buildVoterLocation(village, block, fallbackLocation = "") {
  const v = String(village || "").trim();
  const b = String(block || "").trim();
  if (v && b) return `${v} (${b})`;
  if (v || b) return v || b;
  return String(fallbackLocation || "").trim();
}

async function getPartsCached(pool) {
  const now = Date.now();
  if (cachedParts && now - cachedPartsAt < 30000) {
    return cachedParts;
  }
  const res = await pool.query(
    `SELECT part_number, block, village, part_name, panchayat
     FROM parts WHERE assembly_no = $1`,
    [ASSEMBLY_NO]
  );
  cachedParts = res.rows.map((r) => ({
    partNumber: r.part_number,
    block: r.block,
    village: r.village,
    partName: r.part_name,
    panchayat: r.panchayat,
  }));
  cachedPartsAt = now;
  return cachedParts;
}

async function buildWhereClause(pool, params = {}, { includeSearch = true } = {}) {
  const conditions = ["assembly_no = $1"];
  const values = [ASSEMBLY_NO];
  const pushVal = (v) => {
    values.push(v);
    return `$${values.length}`;
  };

  const partNumberParam = params.partNumber;
  if (partNumberParam && partNumberParam !== "ALL") {
    const partNum = Number(partNumberParam);
    if (Number.isInteger(partNum)) {
      conditions.push(`part_number = ${pushVal(partNum)}`);
    }
  }

  const blockParam = String(params.block || "").trim();
  const villageParam = String(params.village || "").trim();
  const searchRaw = includeSearch ? String(params.search || "").trim() : "";

  const needsPartsLookup =
    (blockParam && blockParam !== "ALL") ||
    (villageParam && villageParam !== "ALL") ||
    searchRaw !== "";

  const allParts = needsPartsLookup ? await getPartsCached(pool) : null;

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

    const locOr = [`part_number = ANY(${pushVal(matchingPartNumbers)}::int[])`];
    const manualChecks = [];
    if (blockParam && blockParam !== "ALL" && !isUnassignedBlock) {
      manualChecks.push(`block = ${pushVal(blockParam)}`);
    }
    if (villageParam && villageParam !== "ALL") {
      manualChecks.push(`village = ${pushVal(villageParam)}`);
    }
    if (manualChecks.length > 0) {
      locOr.push(`(${manualChecks.join(" AND ")})`);
    }
    conditions.push(`(${locOr.join(" OR ")})`);
  }

  const anubhagParam = String(params.anubhag || "").trim();
  if (anubhagParam && anubhagParam !== "ALL") {
    conditions.push(`anubhag = ${pushVal(anubhagParam)}`);
  }

  const genderParam = String(params.gender || "").trim();
  if (genderParam && genderParam !== "ALL") {
    conditions.push(`gender = ${pushVal(genderParam)}`);
  }

  const ageMin =
    params.ageMin !== undefined && params.ageMin !== "" ? Number(params.ageMin) : null;
  const ageMax =
    params.ageMax !== undefined && params.ageMax !== "" ? Number(params.ageMax) : null;
  if (Number.isFinite(ageMin)) {
    conditions.push(`age >= ${pushVal(Math.trunc(ageMin))}`);
  }
  if (Number.isFinite(ageMax)) {
    conditions.push(`age <= ${pushVal(Math.trunc(ageMax))}`);
  }

  const houseNo = String(params.houseNo || "").trim();
  if (houseNo) {
    conditions.push(`house_no ILIKE ${pushVal(`%${escapeLike(houseNo)}%`)} ESCAPE '\\'`);
  }

  const mobileStatus = String(params.mobileStatus || "").trim().toUpperCase();
  if (mobileStatus === "HAS") {
    conditions.push(`mobile_no <> ''`);
  } else if (mobileStatus === "NONE") {
    conditions.push(`mobile_no = ''`);
  }

  const mobileNo = String(params.mobileNo || "").trim();
  if (mobileNo) {
    conditions.push(`mobile_no ILIKE ${pushVal(`%${escapeLike(mobileNo)}%`)} ESCAPE '\\'`);
  }

  if (searchRaw) {
    if (/^[A-Za-z]{2,4}[\/\\]?\d[A-Za-z0-9\/\\-]*$/.test(searchRaw)) {
      const upperEpic = searchRaw.replace(/\\/g, "/").toUpperCase();
      conditions.push(`epic_no LIKE ${pushVal(`${escapeLike(upperEpic)}%`)} ESCAPE '\\'`);
    } else {
      const patParam = pushVal(`%${escapeLike(searchRaw)}%`);
      const orClauses = [
        `name ILIKE ${patParam} ESCAPE '\\'`,
        `relation_name ILIKE ${patParam} ESCAPE '\\'`,
        `epic_no ILIKE ${patParam} ESCAPE '\\'`,
        `mobile_no ILIKE ${patParam} ESCAPE '\\'`,
        `house_no ILIKE ${patParam} ESCAPE '\\'`,
        `anubhag ILIKE ${patParam} ESCAPE '\\'`,
        `location ILIKE ${patParam} ESCAPE '\\'`,
      ];

      const partTokenMatch = searchRaw.match(/^(?:p|part\s*)\s*(\d{1,3})$/i);
      if (partTokenMatch) {
        orClauses.push(`part_number = ${pushVal(Number(partTokenMatch[1]))}`);
      }
      if (/^\d{1,4}$/.test(searchRaw)) {
        const num = Number(searchRaw);
        orClauses.push(`serial_no = ${pushVal(num)}`);
        if (num >= 1 && num <= 454) {
          orClauses.push(`part_number = ${pushVal(num)}`);
        }
      }

      if (allParts) {
        const lowerSearch = searchRaw.toLowerCase();
        const matchedParts = allParts
          .filter((p) =>
            [p.village, p.block, p.panchayat, p.partName].some(
              (f) => f && String(f).toLowerCase().includes(lowerSearch)
            )
          )
          .map((p) => p.partNumber);
        if (matchedParts.length > 0 && matchedParts.length < 454) {
          orClauses.push(`part_number = ANY(${pushVal(matchedParts)}::int[])`);
        }
      }

      conditions.push(`(${orClauses.join(" OR ")})`);
    }
  }

  return {
    whereSql: conditions.join(" AND "),
    values,
    isBaseOnly: conditions.length === 1,
  };
}

async function syncPartCounts(pool, partNumber) {
  if (!Number.isInteger(partNumber) || partNumber < 1) return;
  await pool.query(
    `UPDATE parts SET
       male_count = COALESCE((SELECT COUNT(*)::int FROM voters WHERE assembly_no = $1 AND part_number = $2 AND gender = 'Male'), 0),
       female_count = COALESCE((SELECT COUNT(*)::int FROM voters WHERE assembly_no = $1 AND part_number = $2 AND gender = 'Female'), 0),
       total_voters = COALESCE((SELECT COUNT(*)::int FROM voters WHERE assembly_no = $1 AND part_number = $2), 0),
       updated_at = NOW()
     WHERE assembly_no = $1 AND part_number = $2`,
    [ASSEMBLY_NO, partNumber]
  );
  invalidatePartsCache();
}

export const pgStore = {
  provider: "postgres",

  async ensureConnected() {
    return connectPg();
  },

  async ensureBootstrapped() {
    const pool = await connectPg();
    const res = await pool.query(
      "SELECT COUNT(*)::int AS c FROM parts WHERE assembly_no = $1",
      [ASSEMBLY_NO]
    );
    if ((res.rows[0]?.c || 0) < 454) {
      await seedConstituencyAndPartsPg(pool);
      invalidatePartsCache();
    }
  },

  async getHealth() {
    const pool = await connectPg();
    const res = await pool.query(
      `SELECT
         current_database() AS db_name,
         (SELECT COUNT(*)::int FROM parts WHERE assembly_no = $1) AS parts_count,
         (SELECT COUNT(*)::int FROM voters WHERE assembly_no = $1) AS voters_count,
         (SELECT COUNT(*)::int FROM voters WHERE assembly_no = $1 AND edited) AS edited_count,
         (SELECT COUNT(*)::int FROM uploaded_files) AS files_count,
         (SELECT COUNT(*)::int FROM bookmarks WHERE assembly_no = $1) AS bookmarks_count`,
      [ASSEMBLY_NO]
    );
    const row = res.rows[0] || {};
    cachedTotalVoters = row.voters_count ?? cachedTotalVoters;
    cachedTotalVotersAt = Date.now();

    return {
      ok: true,
      connected: true,
      provider: "postgres",
      dbName: row.db_name || "neondb",
      partsCount: row.parts_count || 0,
      votersCount: row.voters_count || 0,
      editedCount: row.edited_count || 0,
      filesCount: row.files_count || 0,
      bookmarksCount: row.bookmarks_count || 0,
    };
  },

  async getConstituency() {
    const now = Date.now();
    if (cachedConstituency && now - cachedConstituencyAt < 60000) {
      return cachedConstituency;
    }

    const pool = await connectPg();
    const fetchAll = async () => {
      const [metaRes, partsRes] = await Promise.all([
        pool.query("SELECT metadata FROM constituencies WHERE assembly_no = $1", [ASSEMBLY_NO]),
        pool.query("SELECT * FROM parts WHERE assembly_no = $1 ORDER BY part_number ASC", [
          ASSEMBLY_NO,
        ]),
      ]);
      return {
        metadata: metaRes.rows[0]?.metadata || null,
        parts: partsRes.rows.map(mapPartRow),
      };
    };

    let data = await fetchAll();
    if (!data.metadata || data.parts.length < 454) {
      await seedConstituencyAndPartsPg(pool);
      invalidatePartsCache();
      data = await fetchAll();
    }
    cachedConstituency = data;
    cachedConstituencyAt = Date.now();
    return data;
  },

  async getBookmarks() {
    const pool = await connectPg();
    const res = await pool.query(
      "SELECT part_number FROM bookmarks WHERE assembly_no = $1 ORDER BY part_number ASC",
      [ASSEMBLY_NO]
    );
    return res.rows.map((r) => r.part_number);
  },

  async setBookmark(partNumber, starred) {
    const pool = await connectPg();
    if (starred) {
      await pool.query(
        `INSERT INTO bookmarks (assembly_no, part_number, updated_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (assembly_no, part_number) DO UPDATE SET updated_at = NOW()`,
        [ASSEMBLY_NO, partNumber]
      );
    } else {
      await pool.query(
        "DELETE FROM bookmarks WHERE assembly_no = $1 AND part_number = $2",
        [ASSEMBLY_NO, partNumber]
      );
    }
  },

  async getAnubhags(params) {
    const pool = await connectPg();
    const { whereSql, values } = await buildWhereClause(pool, params, { includeSearch: false });
    const res = await pool.query(
      `SELECT DISTINCT anubhag FROM voters WHERE ${whereSql} AND anubhag <> ''`,
      values
    );
    return res.rows
      .map((r) => String(r.anubhag || "").trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  },

  async exportVoters(params, maxExport) {
    const pool = await connectPg();
    const { whereSql, values } = await buildWhereClause(pool, params, { includeSearch: true });
    const limitParam = `$${values.length + 1}`;
    const res = await pool.query(
      `SELECT id, assembly_no, part_number, serial_no, epic_no, name, relation_type, relation_name,
              village, block, location, anubhag, house_no, age, gender, mobile_no, status,
              edited, is_manual, page_num, source_file, saved_at, updated_at
       FROM voters
       WHERE ${whereSql}
       ORDER BY part_number ASC NULLS LAST, serial_no ASC NULLS LAST, id ASC
       LIMIT ${limitParam}`,
      [...values, maxExport]
    );
    return res.rows.map(mapVoterRow);
  },

  async getVoters(params, { hasPagination, limit, requestedPage }) {
    const pool = await connectPg();
    const { whereSql, values, isBaseOnly } = await buildWhereClause(pool, params, {
      includeSearch: true,
    });

    const selectCols = `id, assembly_no, part_number, serial_no, epic_no, name, relation_type, relation_name,
      village, block, location, anubhag, house_no, age, gender, mobile_no, status,
      edited, is_manual, page_num, source_file, saved_at, updated_at`;

    if (!hasPagination) {
      const res = await pool.query(
        `SELECT ${selectCols}
         FROM voters
         WHERE ${whereSql}
         ORDER BY part_number ASC NULLS LAST, serial_no ASC NULLS LAST, id ASC`,
        values
      );
      return { voters: res.rows.map(mapVoterRow) };
    }

    const now = Date.now();
    const hasCachedTotal = cachedTotalVoters !== null && now - cachedTotalVotersAt < 60000;
    const reqSkip = (requestedPage - 1) * limit;
    const limitIdx = `$${values.length + 1}`;
    const offsetIdx = `$${values.length + 2}`;

    const [totalRes, matchRes, rowsRes] = await Promise.all([
      hasCachedTotal
        ? Promise.resolve(null)
        : pool.query("SELECT COUNT(*)::int AS c FROM voters WHERE assembly_no = $1", [ASSEMBLY_NO]),
      isBaseOnly
        ? Promise.resolve(null)
        : pool.query(`SELECT COUNT(*)::int AS c FROM voters WHERE ${whereSql}`, values),
      pool.query(
        `SELECT ${selectCols}
         FROM voters
         WHERE ${whereSql}
         ORDER BY part_number ASC NULLS LAST, serial_no ASC NULLS LAST, id ASC
         LIMIT ${limitIdx} OFFSET ${offsetIdx}`,
        [...values, limit, reqSkip]
      ),
    ]);

    const totalCount = hasCachedTotal ? cachedTotalVoters : totalRes.rows[0]?.c || 0;
    if (!hasCachedTotal) {
      cachedTotalVoters = totalCount;
      cachedTotalVotersAt = Date.now();
    }

    const matchingCount = isBaseOnly ? totalCount : matchRes.rows[0]?.c || 0;
    const totalPages = Math.max(1, Math.ceil(matchingCount / limit));
    let page = Math.min(requestedPage, totalPages);
    let rows = rowsRes.rows;

    if (requestedPage > totalPages && matchingCount > 0) {
      page = totalPages;
      const clampedSkip = (page - 1) * limit;
      const fallbackRes = await pool.query(
        `SELECT ${selectCols}
         FROM voters
         WHERE ${whereSql}
         ORDER BY part_number ASC NULLS LAST, serial_no ASC NULLS LAST, id ASC
         LIMIT ${limitIdx} OFFSET ${offsetIdx}`,
        [...values, limit, clampedSkip]
      );
      rows = fallbackRes.rows;
    }

    return {
      voters: rows.map(mapVoterRow),
      totalCount,
      matchingCount,
      page,
      limit,
      totalPages,
    };
  },

  async saveBatch(files, voters) {
    const pool = await connectPg();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const fileNames = files.map((f) => f.fileName).filter(Boolean);
      if (fileNames.length > 0) {
        await client.query(
          "DELETE FROM voters WHERE assembly_no = $1 AND source_file = ANY($2::text[])",
          [ASSEMBLY_NO, fileNames]
        );
      }

      for (const f of files) {
        if (!f.fileName) continue;
        await client.query(
          `INSERT INTO uploaded_files (
             file_name, assembly_no, total_pages, detected_part, voter_count,
             is_likely_scanned, sample_pages, uploaded_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
           ON CONFLICT (file_name) DO UPDATE SET
             assembly_no = EXCLUDED.assembly_no,
             total_pages = EXCLUDED.total_pages,
             detected_part = EXCLUDED.detected_part,
             voter_count = EXCLUDED.voter_count,
             is_likely_scanned = EXCLUDED.is_likely_scanned,
             sample_pages = EXCLUDED.sample_pages,
             uploaded_at = NOW()`,
          [
            f.fileName,
            ASSEMBLY_NO,
            Number(f.totalPages || 1),
            f.detectedPart ?? null,
            Number(f.voterCount || 0),
            Boolean(f.isLikelyScanned),
            JSON.stringify(Array.isArray(f.samplePages) ? f.samplePages : []),
          ]
        );

        if (f.detectedPart && f.coverMeta) {
          const partVoters = voters.filter((v) => v.partNumber === f.detectedPart);
          await client.query(
            `UPDATE parts SET
               village = $1, post_office = $2, police_station = $3, panchayat = $4,
               block = $5, tehsil = $6, district = $7, pin_code = $8, anubhag_default = $9,
               male_count = $10, female_count = $11, total_voters = $12, updated_at = NOW()
             WHERE assembly_no = $13 AND part_number = $14`,
            [
              f.coverMeta.village || "",
              f.coverMeta.postOffice || "",
              f.coverMeta.policeStation || "",
              f.coverMeta.panchayat || "",
              f.coverMeta.block || "",
              f.coverMeta.tehsil || "",
              f.coverMeta.district || "",
              f.coverMeta.pinCode || "",
              f.coverMeta.anubhagDefault || "",
              partVoters.filter((v) => v.gender === "Male").length,
              partVoters.filter((v) => v.gender === "Female").length,
              partVoters.length,
              ASSEMBLY_NO,
              f.detectedPart,
            ]
          );
        }
      }

      const insertedDocs = [];
      if (voters.length > 0) {
        const chunkSize = 2000;
        for (let i = 0; i < voters.length; i += chunkSize) {
          const chunk = voters.slice(i, i + chunkSize);
          const cols = {
            partNumbers: [],
            serialNos: [],
            epicNos: [],
            names: [],
            relationTypes: [],
            relationNames: [],
            villages: [],
            blocks: [],
            locations: [],
            anubhags: [],
            houseNos: [],
            ages: [],
            genders: [],
            mobileNos: [],
            statuses: [],
            editeds: [],
            isManuals: [],
            pageNums: [],
            sourceFiles: [],
            rawTexts: [],
          };
          for (const v of chunk) {
            cols.partNumbers.push(v.partNumber ?? null);
            cols.serialNos.push(v.serialNo ?? null);
            cols.epicNos.push(cleanStr(v.epicNo));
            cols.names.push(cleanStr(v.name));
            cols.relationTypes.push(cleanStr(v.relationType));
            cols.relationNames.push(cleanStr(v.relationName));
            cols.villages.push(cleanStr(v.village));
            cols.blocks.push(cleanStr(v.block));
            cols.locations.push(cleanStr(v.location));
            cols.anubhags.push(cleanStr(v.anubhag));
            cols.houseNos.push(cleanStr(v.houseNo));
            cols.ages.push(v.age ?? null);
            cols.genders.push(cleanStr(v.gender));
            cols.mobileNos.push(cleanStr(v.mobileNo));
            cols.statuses.push(cleanStr(v.status || "Active"));
            cols.editeds.push(Boolean(v.edited));
            cols.isManuals.push(Boolean(v.isManual));
            cols.pageNums.push(v.pageNum ?? null);
            cols.sourceFiles.push(cleanStr(v.sourceFile));
            cols.rawTexts.push(cleanStr(v.rawText));
          }

          const res = await client.query(
            `INSERT INTO voters (
               assembly_no, part_number, serial_no, epic_no, name,
               relation_type, relation_name, village, block, location, anubhag,
               house_no, age, gender, mobile_no, status, edited, is_manual,
               page_num, source_file, raw_text, saved_at
             )
             SELECT $1, * FROM UNNEST(
               $2::int[], $3::int[], $4::text[], $5::text[],
               $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[],
               $12::text[], $13::int[], $14::text[], $15::text[], $16::text[], $17::boolean[], $18::boolean[],
               $19::int[], $20::text[], $21::text[]
             ), LATERAL (SELECT NOW()) AS _ts
             RETURNING *`,
            [
              ASSEMBLY_NO,
              cols.partNumbers,
              cols.serialNos,
              cols.epicNos,
              cols.names,
              cols.relationTypes,
              cols.relationNames,
              cols.villages,
              cols.blocks,
              cols.locations,
              cols.anubhags,
              cols.houseNos,
              cols.ages,
              cols.genders,
              cols.mobileNos,
              cols.statuses,
              cols.editeds,
              cols.isManuals,
              cols.pageNums,
              cols.sourceFiles,
              cols.rawTexts,
            ]
          );
          for (const row of res.rows) {
            insertedDocs.push(mapVoterRow(row));
          }
        }
      }

      await client.query("COMMIT");
      invalidatePartsCache();
      const totalRes = await pool.query(
        "SELECT COUNT(*)::int AS c FROM voters WHERE assembly_no = $1",
        [ASSEMBLY_NO]
      );
      return {
        insertedVoters: voters.length,
        totalVoters: totalRes.rows[0]?.c || 0,
        voters: insertedDocs,
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  },

  async createVoter(body) {
    const pool = await connectPg();
    const name = String(body.name || "").trim();
    const partNumber =
      body.partNumber !== undefined && body.partNumber !== null && body.partNumber !== ""
        ? Number(body.partNumber)
        : null;

    let partDoc = null;
    if (partNumber) {
      const pRes = await pool.query(
        "SELECT * FROM parts WHERE assembly_no = $1 AND part_number = $2",
        [ASSEMBLY_NO, partNumber]
      );
      partDoc = pRes.rows[0] ? mapPartRow(pRes.rows[0]) : null;
    }

    let serialNo =
      body.serialNo !== undefined && body.serialNo !== null && body.serialNo !== ""
        ? Number(body.serialNo)
        : null;
    if (serialNo === null && partNumber) {
      const sRes = await pool.query(
        "SELECT COALESCE(MAX(serial_no), 0)::int AS max_s FROM voters WHERE assembly_no = $1 AND part_number = $2",
        [ASSEMBLY_NO, partNumber]
      );
      serialNo = (sRes.rows[0]?.max_s || 0) + 1;
    }

    const village = String(body.village ?? partDoc?.village ?? "").trim();
    const block = String(body.block ?? partDoc?.block ?? "").trim();
    const anubhag = String(body.anubhag ?? partDoc?.anubhagDefault ?? "").trim();
    const ageVal =
      body.age !== undefined && body.age !== null && body.age !== "" ? Number(body.age) : null;
    const location = buildVoterLocation(village, block, body.location);

    const insertRes = await pool.query(
      `INSERT INTO voters (
         assembly_no, part_number, serial_no, epic_no, name,
         relation_type, relation_name, village, block, location, anubhag,
         house_no, age, gender, mobile_no, status, edited, is_manual,
         source_file, saved_at
       ) VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, $8, $9, $10, $11,
         $12, $13, $14, $15, $16, FALSE, TRUE,
         'manual-entry', NOW()
       ) RETURNING *`,
      [
        ASSEMBLY_NO,
        partNumber,
        serialNo,
        String(body.epicNo || "").trim().toUpperCase(),
        name,
        String(body.relationType || "").trim(),
        String(body.relationName || "").trim(),
        village,
        block,
        location,
        anubhag,
        String(body.houseNo || "").trim(),
        Number.isFinite(ageVal) ? Math.trunc(ageVal) : null,
        String(body.gender || "").trim(),
        String(body.mobileNo || "").trim(),
        String(body.status || "Active").trim() || "Active",
      ]
    );

    if (partNumber) {
      const partUpdates = [];
      const partVals = [];
      if (village && !partDoc?.village) {
        partVals.push(village);
        partUpdates.push(`village = $${partVals.length}`);
      }
      if (block && !partDoc?.block) {
        partVals.push(block);
        partUpdates.push(`block = $${partVals.length}`);
      }
      if (anubhag && !partDoc?.anubhagDefault) {
        partVals.push(anubhag);
        partUpdates.push(`anubhag_default = $${partVals.length}`);
      }
      if (partUpdates.length > 0) {
        partVals.push(ASSEMBLY_NO, partNumber);
        await pool.query(
          `UPDATE parts SET ${partUpdates.join(", ")} WHERE assembly_no = $${partVals.length - 1} AND part_number = $${partVals.length}`,
          partVals
        );
      }
      await syncPartCounts(pool, partNumber);
    } else {
      invalidatePartsCache();
    }

    return mapVoterRow(insertRes.rows[0]);
  },

  async updateVoter(id, body) {
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return { invalidId: true };
    }
    const pool = await connectPg();

    const columnMap = {
      partNumber: "part_number",
      serialNo: "serial_no",
      epicNo: "epic_no",
      name: "name",
      relationType: "relation_type",
      relationName: "relation_name",
      village: "village",
      block: "block",
      location: "location",
      anubhag: "anubhag",
      houseNo: "house_no",
      age: "age",
      gender: "gender",
      mobileNo: "mobile_no",
      status: "status",
    };

    const setClauses = ["edited = TRUE", "updated_at = NOW()"];
    const values = [];
    const nextFields = {};

    for (const [key, col] of Object.entries(columnMap)) {
      if (body && key in body) {
        let val = body[key];
        if (key === "partNumber" || key === "serialNo" || key === "age") {
          val = val === "" || val === null || val === undefined ? null : Number(val);
        } else if (val === null || val === undefined) {
          val = "";
        }
        nextFields[key] = val;
      }
    }

    if ("village" in nextFields || "block" in nextFields) {
      nextFields.location = buildVoterLocation(
        nextFields.village,
        nextFields.block,
        nextFields.location
      );
    }

    for (const [key, val] of Object.entries(nextFields)) {
      values.push(val);
      setClauses.push(`${columnMap[key]} = $${values.length}`);
    }

    values.push(numId, ASSEMBLY_NO);
    const res = await pool.query(
      `UPDATE voters SET ${setClauses.join(", ")}
       WHERE id = $${values.length - 1} AND assembly_no = $${values.length}
       RETURNING *`,
      values
    );

    if (res.rows.length === 0) {
      return { notFound: true };
    }
    invalidatePartsCache();
    return { voter: mapVoterRow(res.rows[0]) };
  },

  async deleteAllVoters() {
    const pool = await connectPg();
    await Promise.all([
      pool.query("DELETE FROM voters WHERE assembly_no = $1", [ASSEMBLY_NO]),
      pool.query("DELETE FROM uploaded_files"),
    ]);
    invalidatePartsCache();
  },
};

