const crypto = require('crypto');
const { Pool } = require('pg');

function hashPwd(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.createHmac('sha256', salt).update(password).digest('hex');
  return salt + ':' + hash;
}

const pool = new Pool({
  host: 'localhost', port: 5432,
  database: 'erpdb', user: 'erp_user', password: 'Erp@2024!'
});

async function reset() {
  const h1 = hashPwd('12345');
  const h2 = hashPwd('12345');
  await pool.query(
    "UPDATE users SET password_hash=$1, is_first_login=true, last_password_change=NULL WHERE username='newuser'",
    [h1]
  );
  await pool.query(
    "UPDATE users SET password_hash=$1, is_first_login=false, last_password_change=NULL WHERE username='manager'",
    [h2]
  );
  console.log('Reset complete:');
  console.log('  newuser  -> password: 12345  (first login = YES, must change password)');
  console.log('  manager  -> password: 12345  (first login = NO)');
  await pool.end();
}

reset().catch(e => { console.error('Error:', e.message); process.exit(1); });
