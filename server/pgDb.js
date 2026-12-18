import dns from "node:dns/promises";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import pg from "pg";

dotenv.config();

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.resolve(__dirname, "..", "src", "data", "madhuban-parts.json");

let poolInstance = null;
let schemaReady = false;

export function getPostgresUrl() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set in environment (.env).");
  }
  return url;
}

async function resolvePoolConfig(rawUrl) {
  const parsed = new URL(rawUrl);
  const hostname = parsed.hostname;
  const port = Number(parsed.port || 5432);
  const user = decodeURIComponent(parsed.username || "");
  const password = decodeURIComponent(parsed.password || "");
  const database = decodeURIComponent((parsed.pathname || "/neondb").replace(/^\//, "")) || "neondb";
  const sslMode = parsed.searchParams.get("sslmode");
  const useSsl = sslMode ? sslMode !== "disable" : hostname !== "localhost" && hostname !== "127.0.0.1";

  let connectHost = hostname;
  try {
    await dns.lookup(hostname);
  } catch (err) {
    if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ESERVFAIL|ETIMEOUT/i.test(err?.code || err?.message || "")) {
      const resolver = new dns.Resolver();
      resolver.setServers(["8.8.8.8", "1.1.1.1"]);
      const ips = await resolver.resolve4(hostname);
      if (ips && ips.length > 0) {
        connectHost = ips[0];
      }
    } else {
      throw err;
    }
  }

  return {
    host: connectHost,
    port,
    user,
    password,
    database,
    max: process.env.VERCEL ? 3 : 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
    ssl: useSsl ? { servername: hostname, rejectUnauthorized: true } : false,
  };
}

export async function ensurePgSchema(pool, { createSearchIndexes = true } = {}) {
  const probe = await pool.query(
    "SELECT to_regclass('public.voters') AS t, to_regclass('public.idx_voters_anubhag_trgm') AS idx"
  );
  if (probe.rows[0]?.t && (!createSearchIndexes || probe.rows[0]?.idx)) {
    return;
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS constituencies (
      assembly_no INTEGER PRIMARY KEY,
      metadata JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS parts (
      assembly_no INTEGER NOT NULL,
      part_number INTEGER NOT NULL,
      part_name TEXT NOT NULL DEFAULT '',
      raw_part_name TEXT NOT NULL DEFAULT '',
      base_location TEXT NOT NULL DEFAULT '',
      facility_type TEXT NOT NULL DEFAULT '',
      is_multi_room BOOLEAN NOT NULL DEFAULT FALSE,
      location_group_key TEXT NOT NULL DEFAULT '',
      room TEXT NOT NULL DEFAULT '',
      sibling_parts JSONB NOT NULL DEFAULT '[]'::jsonb,
      anubhag_default TEXT NOT NULL DEFAULT '',
      block TEXT NOT NULL DEFAULT '',
      village TEXT NOT NULL DEFAULT '',
      panchayat TEXT NOT NULL DEFAULT '',
      post_office TEXT NOT NULL DEFAULT '',
      police_station TEXT NOT NULL DEFAULT '',
      tehsil TEXT NOT NULL DEFAULT '',
      district TEXT NOT NULL DEFAULT '',
      pin_code TEXT NOT NULL DEFAULT '',
      male_count INTEGER NOT NULL DEFAULT 0,
      female_count INTEGER NOT NULL DEFAULT 0,
      total_voters INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (assembly_no, part_number)
    );

    CREATE TABLE IF NOT EXISTS voters (
      id BIGSERIAL PRIMARY KEY,
      mongo_id TEXT UNIQUE,
      assembly_no INTEGER NOT NULL DEFAULT 353,
      part_number INTEGER,
      serial_no INTEGER,
      epic_no TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      relation_type TEXT NOT NULL DEFAULT '',
      relation_name TEXT NOT NULL DEFAULT '',
      village TEXT NOT NULL DEFAULT '',
      block TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      anubhag TEXT NOT NULL DEFAULT '',
      house_no TEXT NOT NULL DEFAULT '',
      age INTEGER,
      gender TEXT NOT NULL DEFAULT '',
      mobile_no TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Active',
      edited BOOLEAN NOT NULL DEFAULT FALSE,
      is_manual BOOLEAN NOT NULL DEFAULT FALSE,
      page_num INTEGER,
      source_file TEXT NOT NULL DEFAULT '',
      raw_text TEXT NOT NULL DEFAULT '',
      saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS uploaded_files (
      file_name TEXT PRIMARY KEY,
      assembly_no INTEGER NOT NULL DEFAULT 353,
      total_pages INTEGER NOT NULL DEFAULT 1,
      detected_part INTEGER,
      voter_count INTEGER NOT NULL DEFAULT 0,
      is_likely_scanned BOOLEAN NOT NULL DEFAULT FALSE,
      sample_pages JSONB NOT NULL DEFAULT '[]'::jsonb,
      uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS bookmarks (
      assembly_no INTEGER NOT NULL,
      part_number INTEGER NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (assembly_no, part_number)
    );
  `);

  if (createSearchIndexes) {
    await ensurePgIndexes(pool);
  }
}

export async function ensurePgIndexes(pool) {
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_parts_name ON parts (part_name);
    CREATE INDEX IF NOT EXISTS idx_voters_asm_part_serial ON voters (assembly_no, part_number, serial_no);
    CREATE INDEX IF NOT EXISTS idx_voters_asm_gender_age ON voters (assembly_no, gender, age);
    CREATE INDEX IF NOT EXISTS idx_voters_asm_age ON voters (assembly_no, age);
    CREATE INDEX IF NOT EXISTS idx_voters_asm_anubhag ON voters (assembly_no, anubhag);
    CREATE INDEX IF NOT EXISTS idx_voters_asm_mobile ON voters (assembly_no, mobile_no);
    CREATE INDEX IF NOT EXISTS idx_voters_asm_edited ON voters (assembly_no, edited);
    CREATE INDEX IF NOT EXISTS idx_voters_epic ON voters (epic_no);
    CREATE INDEX IF NOT EXISTS idx_voters_epic_pattern ON voters (epic_no text_pattern_ops);
    CREATE INDEX IF NOT EXISTS idx_voters_source_file ON voters (source_file);
  `);

  try {
    await pool.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm;`);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_voters_name_trgm ON voters USING GIN (name gin_trgm_ops);
      CREATE INDEX IF NOT EXISTS idx_voters_rel_trgm ON voters USING GIN (relation_name gin_trgm_ops);
      CREATE INDEX IF NOT EXISTS idx_voters_epic_trgm ON voters USING GIN (epic_no gin_trgm_ops);
      CREATE INDEX IF NOT EXISTS idx_voters_mobile_trgm ON voters USING GIN (mobile_no gin_trgm_ops);
      CREATE INDEX IF NOT EXISTS idx_voters_house_trgm ON voters USING GIN (house_no gin_trgm_ops);
      CREATE INDEX IF NOT EXISTS idx_voters_anubhag_trgm ON voters USING GIN (anubhag gin_trgm_ops);
      CREATE INDEX IF NOT EXISTS idx_voters_location_trgm ON voters USING GIN (location gin_trgm_ops);
    `);
  } catch (err) {
    console.warn("[pg] pg_trgm indexes skipped:", err.message);
  }
}

export async function connectPg({ skipIndexes = false } = {}) {
  if (poolInstance) {
    if (!schemaReady) {
      await ensurePgSchema(poolInstance, { createSearchIndexes: !skipIndexes });
      schemaReady = true;
    }
    return poolInstance;
  }

  const config = await resolvePoolConfig(getPostgresUrl());
  const pool = new Pool(config);
  await ensurePgSchema(pool, { createSearchIndexes: !skipIndexes });
  poolInstance = pool;
  schemaReady = true;
  return poolInstance;
}

export async function closePg() {
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
    schemaReady = false;
  }
}

export async function seedConstituencyAndPartsPg(pool) {
  const raw = fs.readFileSync(DATA_PATH, "utf-8");
  const payload = JSON.parse(raw);
  const meta = payload.metadata || {};
  const parts = payload.parts || [];
  const assemblyNo = meta.assemblyNo || 353;

  await pool.query(
    `INSERT INTO constituencies (assembly_no, metadata, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (assembly_no) DO UPDATE SET metadata = EXCLUDED.metadata, updated_at = NOW()`,
    [assemblyNo, JSON.stringify({ ...meta, assemblyNo, partCount: parts.length })]
  );

  for (const p of parts) {
    await pool.query(
      `INSERT INTO parts (
         assembly_no, part_number, part_name, raw_part_name, base_location, facility_type,
         is_multi_room, location_group_key, room, sibling_parts, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, NOW())
       ON CONFLICT (assembly_no, part_number) DO UPDATE SET
         part_name = EXCLUDED.part_name,
         raw_part_name = EXCLUDED.raw_part_name,
         base_location = EXCLUDED.base_location,
         facility_type = EXCLUDED.facility_type,
         is_multi_room = EXCLUDED.is_multi_room,
         location_group_key = EXCLUDED.location_group_key,
         room = EXCLUDED.room,
         sibling_parts = EXCLUDED.sibling_parts,
         updated_at = NOW()`,
      [
        assemblyNo,
        p.partNumber,
        p.partName || "",
        p.rawPartName || "",
        p.baseLocation || "",
        p.facilityType || "",
        Boolean(p.isMultiRoom),
        p.locationGroupKey || "",
        p.room || "",
        JSON.stringify(p.siblingParts || []),
      ]
    );
  }

  return { assemblyNo, partCount: parts.length };
}

