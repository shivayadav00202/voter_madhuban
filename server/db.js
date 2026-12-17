import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { MongoClient } from "mongodb";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.resolve(__dirname, "..", "src", "data", "madhuban-parts.json");

let client = null;
let dbInstance = null;

export function getMongoConfig() {
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB_NAME || "madhuban_voter_db";
  if (!uri) {
    throw new Error("MONGODB_URI is not set in environment (.env).");
  }
  return { uri, dbName };
}

export async function connectDb() {
  if (dbInstance) return dbInstance;
  const { uri, dbName } = getMongoConfig();

  const tryConnect = async () => {
    const nextClient = new MongoClient(uri, {
      serverSelectionTimeoutMS: 10000,
    });
    await nextClient.connect();
    client = nextClient;
    dbInstance = client.db(dbName);
    await ensureIndexes(dbInstance);
    return dbInstance;
  };

  try {
    return await tryConnect();
  } catch (err) {
    if (/querySrv|ECONNREFUSED|ESERVFAIL|ETIMEOUT/i.test(err?.message || "")) {
      dns.setServers(["8.8.8.8", "1.1.1.1"]);
      return await tryConnect();
    }
    throw err;
  }
}

export async function closeDb() {
  if (client) {
    await client.close();
    client = null;
    dbInstance = null;
  }
}

async function ensureIndexes(db) {
  await Promise.all([
    db.collection("constituencies").createIndex({ assemblyNo: 1 }, { unique: true }),
    db.collection("parts").createIndex({ assemblyNo: 1, partNumber: 1 }, { unique: true }),
    db.collection("parts").createIndex({ partName: 1 }),
    db.collection("voters").createIndex({ assemblyNo: 1, partNumber: 1, serialNo: 1 }),
    db.collection("voters").createIndex({ assemblyNo: 1, gender: 1, age: 1 }),
    db.collection("voters").createIndex({ assemblyNo: 1, age: 1 }),
    db.collection("voters").createIndex({ assemblyNo: 1, anubhag: 1 }),
    db.collection("voters").createIndex({ assemblyNo: 1, mobileNo: 1 }),
    db.collection("voters").createIndex({ assemblyNo: 1, edited: 1 }),
    db.collection("voters").createIndex({ epicNo: 1 }),
    db.collection("voters").createIndex({ sourceFile: 1 }),
    db.collection("uploaded_files").createIndex({ fileName: 1 }, { unique: true }),
    db.collection("bookmarks").createIndex({ assemblyNo: 1, partNumber: 1 }, { unique: true }),
  ]);
}

export async function seedConstituencyAndParts(db) {
  const raw = fs.readFileSync(DATA_PATH, "utf-8");
  const payload = JSON.parse(raw);
  const meta = payload.metadata || {};
  const parts = payload.parts || [];
  const assemblyNo = meta.assemblyNo || 353;

  await db.collection("constituencies").updateOne(
    { assemblyNo },
    {
      $set: {
        ...meta,
        assemblyNo,
        partCount: parts.length,
        updatedAt: new Date(),
      },
    },
    { upsert: true }
  );

  if (parts.length > 0) {
    const ops = parts.map((p) => ({
      updateOne: {
        filter: { assemblyNo, partNumber: p.partNumber },
        update: {
          $set: {
            ...p,
            assemblyNo,
            updatedAt: new Date(),
          },
        },
        upsert: true,
      },
    }));
    await db.collection("parts").bulkWrite(ops, { ordered: false });
  }

  return {
    assemblyNo,
    partsSeeded: parts.length,
  };
}
