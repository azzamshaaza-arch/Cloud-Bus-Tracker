// Shaza: Security Monitor (admin only). Turns the data the app already keeps into alerts:
//   CbtLoginAttempts (Shehab's rate limiter: one item per failed login per IP and per email, kept 15 min)
//   CbtAuditLog      (every admin change, written by middleware/audit.js)
const { db, T, scanAll, queryAll } = require('../db');

const WINDOW_MINUTES = 15;   // same window as the login rate limiter
const LOCK_AT = 5;           // the limiter blocks a subject after 5 failures

// "jane@uni.edu" -> "j***@uni.edu": admins see which account is attacked without the full address.
function maskEmail(email) {
  const [user, domain] = String(email).split('@');
  return domain ? `${user.slice(0, 1)}***@${domain}` : '***';
}

function countBySubject(items) {
  const counts = new Map();
  for (const { subject } of items) counts.set(subject, (counts.get(subject) || 0) + 1);
  return counts;
}

async function failedAttempts(now) {
  const since = new Date(now.getTime() - WINDOW_MINUTES * 60 * 1000).toISOString();
  return scanAll({
    TableName: T.loginAttempts,
    FilterExpression: '#at >= :since',
    ExpressionAttributeNames: { '#at': 'at' },
    ExpressionAttributeValues: { ':since': since }
  });
}

// Admin changes of one day (YYYY-MM-DD, UTC like the audit writer), newest first, at most 50.
async function auditForDay(day) {
  const items = await queryAll({
    TableName: T.auditLog,
    KeyConditionExpression: '#d = :d',
    ExpressionAttributeNames: { '#d': 'day' },
    ExpressionAttributeValues: { ':d': day }
  });
  return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50)
    .map(a => ({ timestamp: a.timestamp, userId: a.userId, action: a.action, resource: a.resource, ip: a.ip || '' }));
}

async function summary(now = new Date()) {
  const counts = countBySubject(await failedAttempts(now));
  const rows = [...counts.entries()].map(([subject, failures]) => ({ subject, failures, locked: failures >= LOCK_AT }))
    .sort((a, b) => b.failures - a.failures);
  const ips = rows.filter(r => r.subject.startsWith('ip#')).map(r => ({ ip: r.subject.slice(3), failures: r.failures, locked: r.locked }));
  const accounts = rows.filter(r => r.subject.startsWith('email#')).map(r => ({ account: maskEmail(r.subject.slice(6)), failures: r.failures, locked: r.locked }));

  const alerts = [
    ...ips.filter(i => i.locked).map(i => ({ level: 'danger', type: 'BRUTE_FORCE_IP',
      message: `Possible brute-force attack: ${i.failures} failed logins from ${i.ip} in ${WINDOW_MINUTES} minutes. This address is blocked.` })),
    ...accounts.filter(a => a.locked).map(a => ({ level: 'danger', type: 'ACCOUNT_TARGETED',
      message: `Account ${a.account} had ${a.failures} failed logins in ${WINDOW_MINUTES} minutes. Logins to it are paused.` }))
  ];

  const adminChanges = await auditForDay(now.toISOString().slice(0, 10));
  return {
    generatedAt: now.toISOString(),
    windowMinutes: WINDOW_MINUTES,
    failedLogins: ips.reduce((sum, i) => sum + i.failures, 0),   // every failure writes one ip# item
    lockedSubjects: rows.filter(r => r.locked).length,
    topIps: ips.slice(0, 10),
    targetedAccounts: accounts.slice(0, 10),
    adminChangesToday: adminChanges.length,
    recentAdminChanges: adminChanges.slice(0, 10),
    alerts
  };
}

module.exports = { summary, auditForDay, maskEmail, WINDOW_MINUTES, LOCK_AT };
