const { ApiError } = require('./errors');
const checkText = (v, f, min, max) => typeof v !== 'string' || v.trim().length < min || v.length > max ? `${f} must contain ${min} to ${max} characters.` : null;
const checkId = v => typeof v !== 'string' || !/^[A-Za-z0-9-]{1,40}$/.test(v) ? 'Invalid id.' : null;
const checkNumber = (v, f, min, max) => typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max ? `${f} must be between ${min} and ${max}.` : null;
const checkEnum = (v, f, values) => values.includes(v) ? null : `${f} must be one of: ${values.join(', ')}.`;
function checkDate(v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v ? null : 'Invalid date (YYYY-MM-DD).'; }
const checkTime = v => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? null : 'Invalid time (HH:MM).';
function assert(message) { if (message) throw new ApiError(400, 'INVALID_INPUT', message); }
function body(req) { assert(!req.body || typeof req.body !== 'object' || Array.isArray(req.body) ? 'A JSON object is required.' : null); return req.body; }
const clean = value => value.replace(/<[^>]*>/g, '').trim();
function text(value, field, min, max) { assert(checkText(value, field, min, max)); const result = clean(value); assert(checkText(result, field, min, max)); return result; }
function query(req) { const q = req.query.q ?? ''; assert(checkText(q, 'q', 0, 50)); return q.trim().toLowerCase(); }
module.exports = { checkText, checkId, checkNumber, checkEnum, checkDate, checkTime, assert, body, text, query };
