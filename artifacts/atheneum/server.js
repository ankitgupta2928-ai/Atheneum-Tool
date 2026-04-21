const path = require('path');
const express = require('express');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const { Pool } = require('pg');

const PORT = parseInt(process.env.PORT, 10) || 18257;
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-fallback-secret';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const REPLIT_DEV_DOMAIN = process.env.REPLIT_DEV_DOMAIN;
const REPLIT_DEPLOYMENT_DOMAIN = process.env.REPLIT_DEPLOYMENT_DOMAIN;

if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
  console.error('Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET');
}

function getCallbackBase() {
  if (process.env.NODE_ENV === 'production' && REPLIT_DEPLOYMENT_DOMAIN) {
    return `https://${REPLIT_DEPLOYMENT_DOMAIN}`;
  }
  if (REPLIT_DEV_DOMAIN) return `https://${REPLIT_DEV_DOMAIN}`;
  return `http://localhost:${PORT}`;
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function ensureSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      google_id VARCHAR(255) UNIQUE NOT NULL,
      email VARCHAR(255),
      display_name VARCHAR(255),
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS documents (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      content_hash VARCHAR(255) NOT NULL,
      filename VARCHAR(512),
      last_page INTEGER DEFAULT 1,
      highest_page INTEGER DEFAULT 1,
      total_pages INTEGER DEFAULT 1,
      created_at TIMESTAMP DEFAULT NOW(),
      UNIQUE (user_id, content_hash)
    );
    CREATE TABLE IF NOT EXISTS annotations (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      document_hash VARCHAR(255) NOT NULL,
      type VARCHAR(32) NOT NULL,
      page_number INTEGER NOT NULL,
      x_position REAL,
      y_position REAL,
      content TEXT,
      color VARCHAR(32),
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS session (
      sid VARCHAR NOT NULL COLLATE "default" PRIMARY KEY,
      sess JSON NOT NULL,
      expire TIMESTAMP(6) NOT NULL
    );
    CREATE INDEX IF NOT EXISTS IDX_session_expire ON session (expire);
    CREATE INDEX IF NOT EXISTS idx_annot_user_doc ON annotations (user_id, document_hash);
  `);
  console.log('[atheneum] schema ready');
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

app.use(session({
  store: new PgSession({ pool, tableName: 'session', createTableIfMissing: false }),
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 1000 * 60 * 60 * 24 * 30,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
  },
}));

passport.serializeUser((u, done) => done(null, u.id));
passport.deserializeUser(async (id, done) => {
  try {
    const r = await pool.query('SELECT id, email, display_name FROM users WHERE id = $1', [id]);
    done(null, r.rows[0] || null);
  } catch (e) { done(e); }
});

passport.use(new GoogleStrategy({
  clientID: GOOGLE_CLIENT_ID,
  clientSecret: GOOGLE_CLIENT_SECRET,
  callbackURL: `${getCallbackBase()}/auth/google/callback`,
}, async (accessToken, refreshToken, profile, done) => {
  try {
    const googleId = profile.id;
    const email = profile.emails?.[0]?.value || null;
    const name = profile.displayName || email || 'Reader';
    const existing = await pool.query('SELECT id, email, display_name FROM users WHERE google_id = $1', [googleId]);
    if (existing.rows[0]) return done(null, existing.rows[0]);
    const inserted = await pool.query(
      'INSERT INTO users (google_id, email, display_name) VALUES ($1,$2,$3) RETURNING id, email, display_name',
      [googleId, email, name]
    );
    done(null, inserted.rows[0]);
  } catch (e) { done(e); }
}));

app.use(passport.initialize());
app.use(passport.session());

function requireAuth(req, res, next) {
  if (req.isAuthenticated && req.isAuthenticated()) return next();
  return res.status(401).json({ error: 'unauthorized' });
}

// ── Auth routes ──────────────────────────────────
app.get('/auth/google', passport.authenticate('google', { scope: ['profile', 'email'] }));

app.get('/auth/google/callback',
  passport.authenticate('google', { failureRedirect: '/?error=auth' }),
  (req, res) => res.redirect('/app')
);

app.get('/auth/logout', (req, res, next) => {
  req.logout(err => {
    if (err) return next(err);
    req.session.destroy(() => res.redirect('/'));
  });
});

app.get('/api/me', (req, res) => {
  if (req.isAuthenticated && req.isAuthenticated()) return res.json(req.user);
  res.status(401).json({ error: 'unauthorized' });
});

// ── Documents ───────────────────────────────────
app.get('/api/documents', requireAuth, async (req, res) => {
  const r = await pool.query(
    `SELECT d.id, d.content_hash, d.filename, d.last_page, d.highest_page, d.total_pages, d.created_at,
       (SELECT COUNT(*) FROM annotations a WHERE a.user_id = d.user_id AND a.document_hash = d.content_hash AND a.type = 'note') AS note_count,
       (SELECT COUNT(*) FROM annotations a WHERE a.user_id = d.user_id AND a.document_hash = d.content_hash AND a.type = 'capture') AS capture_count
     FROM documents d
     WHERE d.user_id = $1
     ORDER BY d.created_at DESC`,
    [req.user.id]
  );
  res.json(r.rows);
});

app.post('/api/documents', requireAuth, async (req, res) => {
  const { content_hash, filename, last_page, highest_page, total_pages } = req.body || {};
  if (!content_hash) return res.status(400).json({ error: 'content_hash required' });
  const lp = Number.isFinite(+last_page) ? +last_page : 1;
  const hp = Number.isFinite(+highest_page) ? +highest_page : 1;
  const tp = Number.isFinite(+total_pages) ? +total_pages : 1;
  const r = await pool.query(
    `INSERT INTO documents (user_id, content_hash, filename, last_page, highest_page, total_pages)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (user_id, content_hash) DO UPDATE SET
       filename = EXCLUDED.filename,
       last_page = EXCLUDED.last_page,
       highest_page = GREATEST(documents.highest_page, EXCLUDED.highest_page),
       total_pages = EXCLUDED.total_pages
     RETURNING *`,
    [req.user.id, content_hash, filename || null, lp, hp, tp]
  );
  res.json(r.rows[0]);
});

// ── Annotations ─────────────────────────────────
app.get('/api/annotations/:hash', requireAuth, async (req, res) => {
  const r = await pool.query(
    `SELECT id, type, page_number, x_position, y_position, content, color, created_at
     FROM annotations WHERE user_id = $1 AND document_hash = $2 ORDER BY created_at ASC`,
    [req.user.id, req.params.hash]
  );
  res.json(r.rows);
});

app.post('/api/annotations', requireAuth, async (req, res) => {
  const { document_hash, type, page_number, x_position, y_position, content, color } = req.body || {};
  if (!document_hash || !type || !Number.isFinite(+page_number)) {
    return res.status(400).json({ error: 'document_hash, type, page_number required' });
  }
  const r = await pool.query(
    `INSERT INTO annotations (user_id, document_hash, type, page_number, x_position, y_position, content, color)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [req.user.id, document_hash, type, +page_number,
     x_position ?? null, y_position ?? null, content ?? null, color ?? null]
  );
  res.json(r.rows[0]);
});

app.patch('/api/annotations/:id', requireAuth, async (req, res) => {
  const { x_position, y_position, content, color } = req.body || {};
  const r = await pool.query(
    `UPDATE annotations SET
       x_position = COALESCE($1, x_position),
       y_position = COALESCE($2, y_position),
       content    = COALESCE($3, content),
       color      = COALESCE($4, color)
     WHERE id = $5 AND user_id = $6 RETURNING *`,
    [x_position ?? null, y_position ?? null, content ?? null, color ?? null, req.params.id, req.user.id]
  );
  if (!r.rows[0]) return res.status(404).json({ error: 'not found' });
  res.json(r.rows[0]);
});

app.delete('/api/annotations/:id', requireAuth, async (req, res) => {
  await pool.query('DELETE FROM annotations WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  res.json({ ok: true });
});

// ── Pages ────────────────────────────────────────
const PUBLIC_DIR = path.join(__dirname, 'public');
app.use('/static', express.static(PUBLIC_DIR));

app.get('/healthz', (_req, res) => res.json({ ok: true }));

app.get('/', (req, res) => {
  if (req.isAuthenticated && req.isAuthenticated()) return res.redirect('/app');
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.get('/app', (req, res) => {
  if (!req.isAuthenticated || !req.isAuthenticated()) return res.redirect('/');
  res.sendFile(path.join(PUBLIC_DIR, 'app.html'));
});

ensureSchema()
  .then(() => app.listen(PORT, '0.0.0.0', () => console.log(`[atheneum] listening on :${PORT}`)))
  .catch(err => { console.error('[atheneum] schema error', err); process.exit(1); });
