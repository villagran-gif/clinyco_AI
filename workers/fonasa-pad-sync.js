// Optional: run on the Chilean VPS when Render cannot open fonasa.gob.cl.
// Both write the same table, so Antonia picks up whichever reading succeeds.
//   node workers/fonasa-pad-sync.js   (one pass; schedule it hourly)
import pg from 'pg';
import { syncPad } from '../knowledge/fonasa-pad.js';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: true }, max: 1, connectionTimeoutMillis: 10000 });
try { await syncPad({ pool }); } finally { await pool.end(); }
