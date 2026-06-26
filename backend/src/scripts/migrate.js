/**
 * Migration runner — applies config/schema.sql to the database.
 * Usage:  npm run migrate
 * Reads DATABASE_URL from the environment.
 */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const db = require("../config/db");

async function migrate() {
  const sqlPath = path.join(__dirname, "..", "config", "schema.sql");
  const sql = fs.readFileSync(sqlPath, "utf8");
  console.log("Applying schema...");
  await db.query(sql);
  console.log("Schema applied successfully.");
  await db.pool.end();
}

migrate().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
