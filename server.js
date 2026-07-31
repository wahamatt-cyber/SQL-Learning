require('dotenv').config();
const express = require('express');
const { Pool } = require('pg');
const cors    = require('cors');
const crypto  = require('crypto');

const app  = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

// ── PostgreSQL Connection Pool ────────────────────────────────
const pool = new Pool({
  host:                    process.env.DB_HOST     || 'localhost',
  port:                    parseInt(process.env.DB_PORT || '5432'),
  database:                process.env.DB_NAME     || 'erpdb',
  user:                    process.env.DB_USER     || 'erp_user',
  password:                process.env.DB_PASSWORD || 'Erp@2024!',
  max:                     10,
  idleTimeoutMillis:       30000,
  connectionTimeoutMillis: 5000
});
pool.on('error', (err) => console.error('PostgreSQL pool error:', err));
const q = (text, params) => pool.query(text, params);

// ── Session Store ─────────────────────────────────────────────
const sessions = new Map();
const SESSION_TTL = 8 * 60 * 60 * 1000; // 8 hours

function hashPwd(password, salt) {
  if (!salt) salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.createHmac('sha256', salt).update(password).digest('hex');
  return salt + ':' + hash;
}

function verifyPwd(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const idx  = stored.indexOf(':');
  const salt = stored.substring(0, idx);
  const expected = stored.substring(idx + 1);
  const actual = crypto.createHmac('sha256', salt).update(password).digest('hex');
  return actual === expected;
}

function createSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  const session = {
    token,
    user_id:       user.user_id,
    username:      user.username,
    full_name:     user.full_name,
    user_type:     user.user_type,
    is_first_login: user.is_first_login,
    expires:       Date.now() + SESSION_TTL
  };
  sessions.set(token, session);
  return session;
}

function getSession(token) {
  if (!token) return null;
  const s = sessions.get(token);
  if (!s) return null;
  if (Date.now() > s.expires) { sessions.delete(token); return null; }
  s.expires = Date.now() + SESSION_TTL; // rolling refresh
  return s;
}

// Clean expired sessions every hour
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of sessions) { if (now > v.expires) sessions.delete(k); }
}, 60 * 60 * 1000);

// ── Auth Middleware ───────────────────────────────────────────
function requireAuth(req, res, next) {
  const token   = req.headers['x-session-token'];
  const session = getSession(token);
  if (!session) return res.status(401).json({ error: 'Session expired. Please login again.' });
  req.user = session;
  next();
}

function requireApprover(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.user_type !== 'approver')
      return res.status(403).json({ error: 'Approver access required for this action.' });
    next();
  });
}

// ── DB Initialisation ─────────────────────────────────────────
async function initializeDatabase() {
  try {
    await q(`
      CREATE TABLE IF NOT EXISTS users (
        user_id              SERIAL       PRIMARY KEY,
        username             VARCHAR(50)  UNIQUE NOT NULL,
        password_hash        VARCHAR(200) NOT NULL,
        full_name            VARCHAR(100) NOT NULL,
        email                VARCHAR(100),
        user_type            VARCHAR(20)  NOT NULL
                             CHECK (user_type IN ('maker','approver')),
        is_first_login       BOOLEAN      DEFAULT TRUE,
        is_active            BOOLEAN      DEFAULT TRUE,
        created_on           TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
        last_login           TIMESTAMP,
        last_password_change TIMESTAMP
      )
    `);
    await q(`GRANT ALL ON users TO erp_user`).catch(()=>{});
    await q(`GRANT ALL ON SEQUENCE users_user_id_seq TO erp_user`).catch(()=>{});

    const cnt = await q('SELECT COUNT(*) AS cnt FROM users');
    if (parseInt(cnt.rows[0].cnt) === 0) {
      const p1 = hashPwd('12345');
      const p2 = hashPwd('12345');
      await q(`
        INSERT INTO users (username,password_hash,full_name,user_type,is_first_login) VALUES
        ($1,$2,$3,$4,$5),($6,$7,$8,$9,$10)`,
        ['newuser', p1, 'New User',      'maker',    true,
         'manager', p2, 'Manager User',  'approver', false]);
      console.log('Default users created: newuser/12345 (maker), manager/12345 (approver)');
    }
  } catch (err) {
    console.error('DB init error:', err.message);
  }
}

// ── Health Check ──────────────────────────────────────────────
app.get('/api/health', async (req, res) => {
  try {
    const r = await q('SELECT NOW() AS now');
    res.json({ status: 'ok', db: 'connected', timestamp: r.rows[0].now });
  } catch (err) {
    res.status(503).json({ status: 'error', db: 'disconnected', error: err.message });
  }
});

// ── AUTH: Login ───────────────────────────────────────────────
app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password)
    return res.status(400).json({ error: 'Username and password are required.' });
  try {
    const r = await q(
      'SELECT * FROM users WHERE LOWER(username)=$1 AND is_active=true',
      [username.toLowerCase()]
    );
    if (!r.rows.length || !verifyPwd(password, r.rows[0].password_hash))
      return res.status(401).json({ error: 'Invalid username or password.' });

    const user = r.rows[0];
    await q('UPDATE users SET last_login=NOW() WHERE user_id=$1', [user.user_id]);
    const session = createSession(user);
    res.json({
      token:          session.token,
      username:       session.username,
      full_name:      session.full_name,
      user_type:      session.user_type,
      is_first_login: session.is_first_login
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── AUTH: Logout ──────────────────────────────────────────────
app.post('/api/auth/logout', requireAuth, (req, res) => {
  sessions.delete(req.headers['x-session-token']);
  res.json({ success: true });
});

// ── AUTH: Change Password ─────────────────────────────────────
app.post('/api/auth/change-password', requireAuth, async (req, res) => {
  const { current_password, new_password } = req.body;
  if (!new_password || new_password.length < 6)
    return res.status(400).json({ error: 'New password must be at least 6 characters.' });
  try {
    const r = await q('SELECT password_hash,is_first_login FROM users WHERE user_id=$1', [req.user.user_id]);
    if (!r.rows.length) return res.status(404).json({ error: 'User not found.' });

    if (!r.rows[0].is_first_login) {
      if (!current_password || !verifyPwd(current_password, r.rows[0].password_hash))
        return res.status(400).json({ error: 'Current password is incorrect.' });
    }
    const newHash = hashPwd(new_password);
    await q(
      'UPDATE users SET password_hash=$1, is_first_login=false, last_password_change=NOW() WHERE user_id=$2',
      [newHash, req.user.user_id]
    );
    // Refresh session flag
    const s = sessions.get(req.headers['x-session-token']);
    if (s) s.is_first_login = false;
    res.json({ success: true, message: 'Password changed successfully.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── AUTH: Me ──────────────────────────────────────────────────
app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({
    username:       req.user.username,
    full_name:      req.user.full_name,
    user_type:      req.user.user_type,
    is_first_login: req.user.is_first_login
  });
});

// ── DASHBOARD Stats ───────────────────────────────────────────
app.get('/api/dashboard', requireAuth, async (req, res) => {
  try {
    const [total, pending, approved, vendors, recent] = await Promise.all([
      q('SELECT COUNT(*) AS cnt FROM grn_header'),
      q("SELECT COUNT(*) AS cnt FROM grn_header WHERE status='SUBMITTED'"),
      q("SELECT COUNT(*) AS cnt FROM grn_header WHERE status='APPROVED' AND DATE(approved_on)=CURRENT_DATE"),
      q("SELECT COUNT(*) AS cnt FROM supplier_master WHERE active_yn='Y'"),
      q("SELECT docno,docdate,status,total_amount,supplier_name,created_on FROM grn_header ORDER BY created_on DESC LIMIT 8")
    ]);
    res.json({
      total_grns:       parseInt(total.rows[0].cnt),
      pending_approval: parseInt(pending.rows[0].cnt),
      approved_today:   parseInt(approved.rows[0].cnt),
      active_vendors:   parseInt(vendors.rows[0].cnt),
      recent_grns:      recent.rows
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── VENDOR MASTER ─────────────────────────────────────────────
app.get('/api/vendors', requireAuth, async (req, res) => {
  try {
    const r = await q(
      `SELECT supplier_id,supplier_name,supplier_type,supplier_group,
              supplier_address,supplier_gstno,contact_no,email,
              city,state,payment_terms,bank_account,active_yn,created_on
       FROM   supplier_master ORDER BY supplier_name`
    );
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/vendors/search', requireAuth, async (req, res) => {
  const term = (req.query.q || '').trim();
  if (!term) return res.status(400).json({ error: 'Query param q required' });
  try {
    const r = await q(
      `SELECT supplier_id,supplier_name,supplier_type,supplier_group,
              supplier_address,supplier_gstno,contact_no,email,
              city,state,payment_terms,bank_account,active_yn
       FROM   supplier_master
       WHERE  active_yn='Y'
         AND (supplier_id   ILIKE $1 OR supplier_name  ILIKE $1
           OR city          ILIKE $1 OR supplier_gstno ILIKE $1)
       ORDER BY supplier_name`,
      [`%${term}%`]
    );
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/vendors/:id', requireAuth, async (req, res) => {
  try {
    const r = await q('SELECT * FROM supplier_master WHERE supplier_id=$1', [req.params.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Vendor not found' });
    res.json(r.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/vendors', requireAuth, async (req, res) => {
  const v = req.body;
  if (!v.supplier_id || !v.supplier_name)
    return res.status(400).json({ error: 'Vendor ID and Name are required.' });
  try {
    await q(
      `INSERT INTO supplier_master
        (supplier_id,supplier_name,supplier_type,supplier_group,supplier_address,
         supplier_gstno,contact_no,email,city,state,payment_terms,bank_account,active_yn)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'Y')`,
      [v.supplier_id, v.supplier_name, v.supplier_type||null, v.supplier_group||null,
       v.supplier_address||null, v.supplier_gstno||null, v.contact_no||null,
       v.email||null, v.city||null, v.state||null, v.payment_terms||null, v.bank_account||null]
    );
    res.json({ success: true, supplier_id: v.supplier_id });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Vendor ID already exists.' });
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/vendors/:id', requireAuth, async (req, res) => {
  const v = req.body;
  try {
    const r = await q(
      `UPDATE supplier_master SET
        supplier_name=$1, supplier_type=$2, supplier_group=$3, supplier_address=$4,
        supplier_gstno=$5, contact_no=$6, email=$7, city=$8, state=$9,
        payment_terms=$10, bank_account=$11
       WHERE supplier_id=$12`,
      [v.supplier_name, v.supplier_type||null, v.supplier_group||null, v.supplier_address||null,
       v.supplier_gstno||null, v.contact_no||null, v.email||null, v.city||null, v.state||null,
       v.payment_terms||null, v.bank_account||null, req.params.id]
    );
    if (r.rowCount === 0) return res.status(404).json({ error: 'Vendor not found' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/vendors/:id/status', requireAuth, async (req, res) => {
  const { active_yn } = req.body;
  try {
    await q("UPDATE supplier_master SET active_yn=$1 WHERE supplier_id=$2", [active_yn, req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── SUPPLIERS (backward compat for GRN screen) ────────────────
app.get('/api/suppliers', requireAuth, async (req, res) => {
  try {
    const r = await q(
      `SELECT supplier_id,supplier_name,supplier_type,supplier_group,
              supplier_address,supplier_gstno,contact_no,email,
              city,state,payment_terms,bank_account
       FROM   supplier_master WHERE active_yn='Y' ORDER BY supplier_name`
    );
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/suppliers/search', requireAuth, async (req, res) => {
  const term = (req.query.q || '').trim();
  if (!term) return res.status(400).json({ error: 'Query param q required' });
  try {
    const r = await q(
      `SELECT supplier_id,supplier_name,supplier_type,supplier_group,
              supplier_address,supplier_gstno,contact_no,email,city,state,payment_terms,bank_account
       FROM   supplier_master
       WHERE  active_yn='Y'
         AND (supplier_id ILIKE $1 OR supplier_name ILIKE $1
           OR city ILIKE $1 OR supplier_gstno ILIKE $1)
       ORDER BY supplier_name`,
      [`%${term}%`]
    );
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GRN LIST ──────────────────────────────────────────────────
app.get('/api/grn/list', requireAuth, async (req, res) => {
  try {
    const r = await q(
      `SELECT docno,docdate,status,total_amount,supplier_name,created_on
       FROM   grn_header ORDER BY created_on DESC LIMIT 500`
    );
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GRN NEW DOC NO ────────────────────────────────────────────
app.get('/api/grn/newdocno', requireAuth, async (req, res) => {
  try {
    const r = await q(
      `SELECT 'GRN-'||TO_CHAR(NOW(),'YYYY')||'-'||
              LPAD(NEXTVAL('grn_docno_seq')::TEXT,5,'0') AS docno`
    );
    res.json({ docno: r.rows[0].docno });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GRN GET ───────────────────────────────────────────────────
app.get('/api/grn/:docno', requireAuth, async (req, res) => {
  const { docno } = req.params;
  try {
    const [hdr, items, royalty, tyres, worders, taxes,
           comps, docs, accsumm, batt, exbatt] = await Promise.all([
      q('SELECT * FROM grn_header          WHERE docno=$1', [docno]),
      q('SELECT * FROM grn_items           WHERE docno=$1 ORDER BY srno', [docno]),
      q('SELECT * FROM grn_royalty         WHERE docno=$1 ORDER BY srno', [docno]),
      q('SELECT * FROM grn_tyres           WHERE docno=$1 ORDER BY srno', [docno]),
      q('SELECT * FROM grn_work_orders     WHERE docno=$1 ORDER BY srno', [docno]),
      q('SELECT * FROM grn_taxes           WHERE docno=$1 ORDER BY srno', [docno]),
      q('SELECT * FROM grn_compartments    WHERE docno=$1 ORDER BY srno', [docno]),
      q('SELECT * FROM grn_documents       WHERE docno=$1 ORDER BY srno', [docno]),
      q('SELECT * FROM grn_account_summary WHERE docno=$1 ORDER BY srno', [docno]),
      q('SELECT * FROM grn_batteries       WHERE docno=$1 ORDER BY srno', [docno]),
      q('SELECT * FROM grn_exchange_batteries WHERE docno=$1 ORDER BY srno', [docno]),
    ]);
    if (!hdr.rows.length) return res.status(404).json({ error: `GRN '${docno}' not found` });
    res.json({
      header: hdr.rows[0],
      lines: {
        items:             items.rows,
        royalty:           royalty.rows,
        tyres:             tyres.rows,
        workorders:        worders.rows,
        taxes:             taxes.rows,
        compartments:      comps.rows,
        documents:         docs.rows,
        accountsummary:    accsumm.rows,
        batteries:         batt.rows,
        exchangebatteries: exbatt.rows
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GRN SAVE ─────────────────────────────────────────────────
app.post('/api/grn/save', requireAuth, async (req, res) => {
  // Makers can save; approvers can save too (for corrections post-reject)
  const { status, header, lines } = req.body;
  const userId = req.user.username;
  if (!header || !header.docno) return res.status(400).json({ error: 'header.docno required' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO grn_header (
         docno,docdate,fin_year,trans_type,po_type,item_type,
         supplier_id,supplier_name,supplier_type,supplier_address,
         supplier_gstno,supplier_group,supplier_contact,supplier_email,
         supplier_city,supplier_state,orgpo_no,orgpo_date,amdpo_no,amdpo_date,
         po_yn,invoice_no,invoice_date,lr_no,lr_date,transport_type,
         vehno,hiredvehical_no,mrn_no,gst_mode,tax_type,
         total_qty,total_amount,total_cgst,total_sgst,total_igst,total_landed,
         status,created_by,updated_on
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,
         $17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,
         $32,$33,$34,$35,$36,$37,$38,$39,NOW()
       )
       ON CONFLICT (docno) DO UPDATE SET
         docdate=$2,fin_year=$3,trans_type=$4,po_type=$5,item_type=$6,
         supplier_id=$7,supplier_name=$8,supplier_type=$9,supplier_address=$10,
         supplier_gstno=$11,supplier_group=$12,supplier_contact=$13,supplier_email=$14,
         supplier_city=$15,supplier_state=$16,orgpo_no=$17,orgpo_date=$18,
         amdpo_no=$19,amdpo_date=$20,po_yn=$21,invoice_no=$22,invoice_date=$23,
         lr_no=$24,lr_date=$25,transport_type=$26,vehno=$27,
         hiredvehical_no=$28,mrn_no=$29,gst_mode=$30,tax_type=$31,
         total_qty=$32,total_amount=$33,total_cgst=$34,total_sgst=$35,
         total_igst=$36,total_landed=$37,status=$38,updated_on=NOW(),
         submitted_by = CASE WHEN $38='SUBMITTED' THEN $39 ELSE grn_header.submitted_by END,
         submitted_on = CASE WHEN $38='SUBMITTED' THEN NOW() ELSE grn_header.submitted_on END`,
      [
        header.docno, header.docdate||null, header.fin_year||null,
        header.trans_type||'GRN', header.po_type||null, header.item_type||null,
        header.supplier_id||null, header.supplier_name||null,
        header.supplier_type||null, header.supplier_address||null,
        header.supplier_gstno||null, header.supplier_group||null,
        header.supplier_contact||null, header.supplier_email||null,
        header.supplier_city||null, header.supplier_state||null,
        header.orgpo_no||null, header.orgpo_date||null,
        header.amdpo_no||null, header.amdpo_date||null,
        header.po_yn===false||header.po_yn==='N'?'N':'Y', header.invoice_no||null, header.invoice_date||null,
        header.lr_no||null, header.lr_date||null, header.transport_type||null,
        header.vehno||null, header.hiredvehical_no||null, header.mrn_no||null,
        header.gst_mode||'CGST+SGST', header.tax_type||'Exclusive',
        parseFloat(header.total_qty)||0, parseFloat(header.total_amount)||0,
        parseFloat(header.total_cgst)||0, parseFloat(header.total_sgst)||0,
        parseFloat(header.total_igst)||0, parseFloat(header.total_landed)||0,
        status||'DRAFT', userId
      ]
    );

    if (['SUBMITTED','APPROVED','REJECTED','CANCELLED'].includes(status)) {
      await client.query(
        `INSERT INTO grn_approval_log (docno,action,action_by,to_status) VALUES ($1,$2,$3,$4)`,
        [header.docno, status, userId, status]
      );
    }

    const saveLines = async (table, rows, cols) => {
      await client.query(`DELETE FROM ${table} WHERE docno=$1`, [header.docno]);
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const vals = [header.docno, i+1, ...cols.map(c => row[c]||null)];
        const ph   = vals.map((_,idx) => `$${idx+1}`).join(',');
        await client.query(
          `INSERT INTO ${table} (docno,srno,${cols.join(',')}) VALUES (${ph})`, vals
        );
      }
    };

    const L = lines || {};
    await saveLines('grn_items',        L.items||[],       ['item_code','other_description','po_qty','bill_qty','qty','inv_uom','basic_rate','gross_amt','cgst_amt','sgst_amt','igst_amt','net_amount','remarks']);
    await saveLines('grn_royalty',      L.royalty||[],     ['royality_no','royality_date','royality_validto','royality_qty','royal_uom','royality_check']);
    await saveLines('grn_tyres',        L.tyres||[],       ['tyre_itemname','tyre_qty','tyre_no','tyre_type','tyre_size','tyre_make','tyre_amount']);
    await saveLines('grn_work_orders',  L.workorders||[],  ['wo_no','wo_type','wo_finyear','workorder_type','wo_qty','wo_rate','wo_itemname','wo_desc']);
    await saveLines('grn_taxes',        L.taxes||[],       ['tax_id','tax_name','tax_val1','tax_val2','actual_amount','tax_value','tax_flag','canchange_yn']);
    await saveLines('grn_compartments', L.compartments||[],['compartment_no','invoice_density','invoice_temperature','actual_density','actual_temperature','sample_no','tax_value']);
    await saveLines('grn_documents',    L.documents||[],   ['doc_id','doc_name','doc_received','docreceived_date','axpfile_grdattach']);
    await saveLines('grn_account_summary',L.accountsummary||[],['accountname','billqty','bamount','cgst','sgst','igst','fcgst','freight','lamount','namount','totamt']);
    await saveLines('grn_batteries',    L.batteries||[],   ['bat_itemname','bat_make','bat_model','bat_capacity','bat_slno','bqty','bat_rate','bat_amount','bat_warranty','bat_warfrom','bat_warto']);
    await saveLines('grn_exchange_batteries',L.exchangebatteries||[],['exbat_slno','exbat_status','exbat_warfrom','exbat_warto','noof_plates','exnoof_plates']);

    await client.query('COMMIT');
    res.json({ success: true, docno: header.docno });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ success: false, error: err.message });
  } finally {
    client.release();
  }
});

// ── GRN DELETE ────────────────────────────────────────────────
app.delete('/api/grn/:docno', requireAuth, async (req, res) => {
  const { docno } = req.params;
  try {
    const chk = await q('SELECT status FROM grn_header WHERE docno=$1', [docno]);
    if (!chk.rows.length) return res.status(404).json({ error: `GRN '${docno}' not found` });
    if (chk.rows[0].status === 'APPROVED')
      return res.status(403).json({ error: 'Approved records cannot be deleted.' });
    await q('DELETE FROM grn_header WHERE docno=$1', [docno]);
    res.json({ success: true, docno });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── APPROVAL: Pending List ────────────────────────────────────
app.get('/api/approval/pending', requireAuth, async (req, res) => {
  try {
    const r = await q(
      `SELECT docno,docdate,supplier_name,supplier_id,total_amount,
              total_qty,submitted_by,submitted_on,invoice_no,trans_type
       FROM   grn_header WHERE status='SUBMITTED'
       ORDER  BY submitted_on ASC`
    );
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── APPROVAL: Approve ─────────────────────────────────────────
app.post('/api/approval/approve', requireApprover, async (req, res) => {
  const { docno, remarks } = req.body;
  if (!docno) return res.status(400).json({ error: 'docno required' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const chk = await client.query("SELECT status FROM grn_header WHERE docno=$1", [docno]);
    if (!chk.rows.length) return res.status(404).json({ error: 'GRN not found' });
    if (chk.rows[0].status !== 'SUBMITTED')
      return res.status(400).json({ error: 'Only SUBMITTED GRNs can be approved.' });

    await client.query(
      `UPDATE grn_header SET status='APPROVED', approved_by=$1, approved_on=NOW(), updated_on=NOW() WHERE docno=$2`,
      [req.user.username, docno]
    );
    await client.query(
      `INSERT INTO grn_approval_log (docno,action,action_by,remarks,from_status,to_status)
       VALUES ($1,'APPROVED',$2,$3,'SUBMITTED','APPROVED')`,
      [docno, req.user.username, remarks||null]
    );
    await client.query('COMMIT');
    res.json({ success: true, docno });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// ── APPROVAL: Reject ──────────────────────────────────────────
app.post('/api/approval/reject', requireApprover, async (req, res) => {
  const { docno, remarks } = req.body;
  if (!docno) return res.status(400).json({ error: 'docno required' });
  if (!remarks || remarks.trim().length < 5)
    return res.status(400).json({ error: 'Rejection reason (remarks) is required (min 5 chars).' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const chk = await client.query("SELECT status FROM grn_header WHERE docno=$1", [docno]);
    if (!chk.rows.length) return res.status(404).json({ error: 'GRN not found' });
    if (chk.rows[0].status !== 'SUBMITTED')
      return res.status(400).json({ error: 'Only SUBMITTED GRNs can be rejected.' });

    await client.query(
      `UPDATE grn_header SET status='REJECTED', rejected_by=$1, rejected_on=NOW(),
       reject_reason=$2, updated_on=NOW() WHERE docno=$3`,
      [req.user.username, remarks, docno]
    );
    await client.query(
      `INSERT INTO grn_approval_log (docno,action,action_by,remarks,from_status,to_status)
       VALUES ($1,'REJECTED',$2,$3,'SUBMITTED','REJECTED')`,
      [docno, req.user.username, remarks]
    );
    await client.query('COMMIT');
    res.json({ success: true, docno });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// ── USERS: List (approver only) ───────────────────────────────
app.get('/api/users', requireApprover, async (req, res) => {
  try {
    const r = await q('SELECT user_id,username,full_name,email,user_type,is_first_login,is_active,created_on,last_login FROM users ORDER BY username');
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── USERS: Create ─────────────────────────────────────────────
app.post('/api/users', requireApprover, async (req, res) => {
  const { username, full_name, email, user_type } = req.body;
  if (!username || !full_name || !user_type)
    return res.status(400).json({ error: 'username, full_name and user_type are required.' });
  try {
    const hash = hashPwd('12345');
    await q(
      `INSERT INTO users (username,password_hash,full_name,email,user_type,is_first_login)
       VALUES ($1,$2,$3,$4,$5,true)`,
      [username.toLowerCase(), hash, full_name, email||null, user_type]
    );
    res.json({ success: true, message: 'User created. Default password: 12345' });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Username already exists.' });
    res.status(500).json({ error: err.message });
  }
});

// ── Start ─────────────────────────────────────────────────────
app.listen(PORT, async () => {
  console.log(`\nGRN ERP Backend running on port ${PORT}`);
  console.log(`Health : http://localhost:${PORT}/api/health`);
  console.log(`DB     : ${process.env.DB_NAME}@${process.env.DB_HOST}:${process.env.DB_PORT}`);
  await initializeDatabase();
  console.log('Ready.\n');
});
