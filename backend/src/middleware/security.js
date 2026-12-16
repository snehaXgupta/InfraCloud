/**
 * Production security helpers: NoSQL operator sanitization, ReDoS-safe regex escaping,
 * password complexity checks, and explicit field allowlisting against mass assignment.
 */

const DANGEROUS_KEY = /^\$|\./;

const sanitizeValue = (val) => {
  if (Array.isArray(val)) return val.map(sanitizeValue);
  if (val && typeof val === 'object' && !(val instanceof Date)) {
    const clean = {};
    for (const [k, v] of Object.entries(val)) {
      if (DANGEROUS_KEY.test(k) || k === '__proto__' || k === 'constructor' || k === 'prototype') {
        continue;
      }
      clean[k] = sanitizeValue(v);
    }
    return clean;
  }
  return val;
};

/** Express middleware stripping MongoDB `$` / `.` keys and prototype pollution keys. */
const nosqlSanitize = (req, res, next) => {
  if (req.body && typeof req.body === 'object') req.body = sanitizeValue(req.body);
  if (req.query && typeof req.query === 'object') req.query = sanitizeValue(req.query);
  if (req.params && typeof req.params === 'object') req.params = sanitizeValue(req.params);
  next();
};

/** Escape user text before passing to MongoDB $regex to prevent ReDoS. */
const escapeRegex = (str) => String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Pick only explicitly allowlisted keys from an input object. */
const pickFields = (obj, allowed) => {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined) {
      out[key] = obj[key];
    }
  }
  return out;
};

/** Enforce production-grade password complexity (8+ chars, upper, lower, digit/symbol). */
const validatePasswordStrength = (password) => {
  const p = String(password || '');
  if (p.length < 8) return 'Password must be at least 8 characters long';
  if (p.length > 128) return 'Password must be at most 128 characters long';
  if (!/[a-z]/.test(p) || !/[A-Z]/.test(p) || !/[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(p)) {
    return 'Password must include uppercase, lowercase, and at least one number or symbol';
  }
  return null;
};

module.exports = {
  nosqlSanitize,
  escapeRegex,
  pickFields,
  validatePasswordStrength,
};
