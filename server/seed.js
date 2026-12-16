import { closeDb, connectDb, seedConstituencyAndParts } from "./db.js";

async function run() {
  try {
    console.log("Connecting to MongoDB...");
    const db = await connectDb();
    const res = await seedConstituencyAndParts(db);
    const totalParts = await db.collection("parts").countDocuments({ assemblyNo: res.assemblyNo });
    console.log(
      `Seeded AC ${res.assemblyNo} (${res.partsSeeded} parts processed; ${totalParts} parts in MongoDB).`
    );
  } finally {
    await closeDb();
  }
}

run().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});

