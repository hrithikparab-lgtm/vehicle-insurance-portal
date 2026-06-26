/**
 * Postgres connection pool.
 * Reads DATABASE_URL from the environment (set in Render's dashboard).
 * Render managed Postgres requires SSL.
 */
const { Pool } = require("pg");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Render Postgres requires SSL; in local dev without SSL this is ignored.
  ssl: process.env.DATABASE_URL && process.env.NODE_ENV === "production"
    ? { rejectUnauthorized: false }
    : false,
});

pool.on("error", (err) => {
  console.error("Unexpected Postgres pool error:", err);
});

module.exports = {
  query: (text, params) => pool.query(text, params),
  pool,
};
