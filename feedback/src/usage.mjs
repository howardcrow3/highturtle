// Anonymous in-app usage statistics. Each desktop app (Backer, CeeVee, Golden) sends at most one summary a day.
// The summary carries no install id, license key, email, name, file path or free text: every field is a fixed
// value, a short id, or a whole number, and anything else is refused. The server never stores the summary itself:
// it only adds it to that app's daily counters, so only totals exist. See feedback/USAGE.md.

export const USAGE_APPS = ['backer', 'ceevee', 'golden'];
export const OSES = ['windows', 'macos', 'linux'];
export const ARCHES = ['x64', 'arm64', 'x86'];
export const LICENSES = ['trial', 'paid', 'expired', 'none'];
// How an app followed a job board someone asked for (CeeVee's "Add a job board"). `unsupported` = could not follow.
export const BOARD_METHODS = ['direct', 'feed', 'email_alert', 'extension', 'unsupported'];

export const USAGE_LIMITS = {
  bodyBytes: 32 * 1024,
  features: 150, // catalog entries in one summary
  settings: 40,
  errors: 40,
  boards: 60, // distinct site domains in one summary
  count: 100_000, // per counter per day; more means a broken client
  trialDays: 90,
  perIpPerHour: 60, // an office behind one address may hold many installs
};

const VERSION_RE = /^\d{1,4}\.\d{1,4}(\.\d{1,6})?([-+][0-9A-Za-z.]{1,20})?$/;
const OS_VERSION_RE = /^\d{1,3}(\.\d{1,3})?$/;
const WEEK_RE = /^(\d{4})-W(\d{2})$/;
const SETTING_NAME_RE = /^[a-z][a-z0-9_]{0,39}$/;
const SETTING_VALUE_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/;
// A public site name such as "indeed.com" or "jobs.example.co.uk": lowercase labels, a letters-only ending, no
// address, port, path or credentials. Nothing else about the site (page, search, query) is ever accepted.
const DOMAIN_RE = /^(?=.{4,60}$)([a-z0-9]([a-z0-9-]{0,40}[a-z0-9])?\.){1,4}[a-z]{2,24}$/;
const ERROR_RE = /^[A-Z][A-Z0-9_]{1,47}$/;
const featureRe = (app) => new RegExp(`^${app}\\.[a-z0-9_]{1,24}(\\.[a-z0-9_]{1,24}){0,4}$`);

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const isCount = (v) => Number.isInteger(v) && v >= 0 && v <= USAGE_LIMITS.count;

// ISO week of a date, as "2026-W49".
export function isoWeek(ms) {
  const d = new Date(ms);
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear();
  const week = Math.ceil(((t - Date.UTC(y, 0, 1)) / 86_400_000 + 1) / 7);
  return `${y}-W${String(week).padStart(2, '0')}`;
}

// Returns { ok: true, summary } or { ok: false, error }. `now` (ms) bounds install_week.
export function validateUsage(input, now = Date.now()) {
  if (!isObj(input)) return { ok: false, error: 'body must be a JSON object' };
  const allowed = new Set(['app', 'version', 'os', 'os_version', 'arch', 'license', 'trial_day', 'install_week',
    'features', 'used_7d', 'used_30d', 'settings', 'errors', 'boards']);
  for (const k of Object.keys(input)) if (!allowed.has(k)) return { ok: false, error: `unknown field ${k}` };

  const { app, version, os, os_version: osVersion, arch, license, trial_day: trialDay, install_week: week } = input;
  if (!USAGE_APPS.includes(app)) return { ok: false, error: `app must be one of ${USAGE_APPS.join(', ')}` };
  if (typeof version !== 'string' || !VERSION_RE.test(version)) return { ok: false, error: 'version must look like 1.2.3' };
  if (!OSES.includes(os)) return { ok: false, error: `os must be one of ${OSES.join(', ')}` };
  if (osVersion !== undefined && (typeof osVersion !== 'string' || !OS_VERSION_RE.test(osVersion))) {
    return { ok: false, error: 'os_version must be a major or major.minor number' };
  }
  if (arch !== undefined && !ARCHES.includes(arch)) return { ok: false, error: `arch must be one of ${ARCHES.join(', ')}` };
  if (!LICENSES.includes(license)) return { ok: false, error: `license must be one of ${LICENSES.join(', ')}` };
  if (trialDay !== undefined) {
    if (license !== 'trial') return { ok: false, error: 'trial_day is only for trial licenses' };
    if (!(Number.isInteger(trialDay) && trialDay >= 0 && trialDay <= USAGE_LIMITS.trialDays)) return { ok: false, error: 'trial_day is out of range' };
  }
  if (week !== undefined) {
    const m = typeof week === 'string' && WEEK_RE.exec(week);
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 53 || Number(m[1]) < 2024 || week > isoWeek(now + 7 * 86_400_000)) {
      return { ok: false, error: 'install_week must look like 2026-W49 and not be in the future' };
    }
  }

  const fre = featureRe(app);
  const features = {};
  if (input.features !== undefined) {
    if (!isObj(input.features)) return { ok: false, error: 'features must be an object' };
    const ids = Object.keys(input.features);
    if (ids.length > USAGE_LIMITS.features) return { ok: false, error: 'too many features' };
    for (const id of ids) {
      if (!fre.test(id)) return { ok: false, error: `feature id ${id.slice(0, 80)} is not a ${app}.* catalog id` };
      const f = input.features[id];
      if (!isObj(f)) return { ok: false, error: `feature ${id} must be an object` };
      const out = {};
      for (const [k, v] of Object.entries(f)) {
        if (!['opened', 'used', 'abandoned'].includes(k)) return { ok: false, error: `feature ${id}: unknown signal ${k}` };
        if (!isCount(v)) return { ok: false, error: `feature ${id}: ${k} must be a whole number` };
        out[k] = v;
      }
      features[id] = out;
    }
  }

  const reach = {};
  for (const key of ['used_7d', 'used_30d']) {
    const list = input[key];
    if (list === undefined) { reach[key] = []; continue; }
    if (!Array.isArray(list) || list.length > USAGE_LIMITS.features) return { ok: false, error: `${key} must be a list of feature ids` };
    for (const id of list) if (typeof id !== 'string' || !fre.test(id)) return { ok: false, error: `${key} holds an id that is not a ${app}.* catalog id` };
    reach[key] = [...new Set(list)];
  }

  const settings = {};
  if (input.settings !== undefined) {
    if (!isObj(input.settings) || Object.keys(input.settings).length > USAGE_LIMITS.settings) return { ok: false, error: 'settings must be a small object' };
    for (const [k, v] of Object.entries(input.settings)) {
      const val = typeof v === 'boolean' ? (v ? 'on' : 'off') : v;
      if (!SETTING_NAME_RE.test(k) || typeof val !== 'string' || !SETTING_VALUE_RE.test(val)) {
        return { ok: false, error: `setting ${k.slice(0, 40)} must be a short id with a short fixed value` };
      }
      settings[k] = val;
    }
  }

  const errors = {};
  if (input.errors !== undefined) {
    if (!isObj(input.errors) || Object.keys(input.errors).length > USAGE_LIMITS.errors) return { ok: false, error: 'errors must be a small object' };
    for (const [k, v] of Object.entries(input.errors)) {
      if (!ERROR_RE.test(k) || !isCount(v)) return { ok: false, error: 'errors must map codes like E_DEST_FULL to whole numbers' };
      errors[k] = v;
    }
  }

  // boards: { "indeed.com": { "email_alert": 2, "extension": 1 } }, the sites people asked the app to follow and
  // how each request was handled. Only the domain is accepted: never a full address, a search or any text.
  const boards = {};
  if (input.boards !== undefined) {
    if (!isObj(input.boards) || Object.keys(input.boards).length > USAGE_LIMITS.boards) return { ok: false, error: 'boards must be a small object' };
    for (const [domain, methods] of Object.entries(input.boards)) {
      if (!DOMAIN_RE.test(domain)) return { ok: false, error: 'boards keys must be site domains like indeed.com' };
      if (!isObj(methods)) return { ok: false, error: `boards ${domain}: must map methods to counts` };
      const out = {};
      for (const [m, n] of Object.entries(methods)) {
        if (!BOARD_METHODS.includes(m)) return { ok: false, error: `boards ${domain}: method must be one of ${BOARD_METHODS.join(', ')}` };
        if (!isCount(n)) return { ok: false, error: `boards ${domain}: ${m} must be a whole number` };
        out[m] = n;
      }
      boards[domain] = out;
    }
  }

  return {
    ok: true,
    summary: { app, version, os, osVersion, arch, license, trialDay, week, features, used7: reach.used_7d, used30: reach.used_30d, settings, errors, boards },
  };
}

// The counters one summary adds to its app's daily totals: { name: amount }. Names are fixed prefixes plus values
// that validateUsage already limited to short ids, so they are safe as DynamoDB attribute names.
export function usageCounters(s) {
  const c = {};
  const add = (k, n = 1) => { if (n > 0) c[k] = (c[k] || 0) + n; };
  add('n'); // summaries = active installs that day
  add(`v:${s.version}|${s.os}|${s.arch || '-'}|${s.license}`);
  add(`lic:${s.license}`);
  if (s.osVersion) add(`osv:${s.os} ${s.osVersion}`);
  if (s.week) add(`cohort:${s.week}|${s.license}`);
  if (s.trialDay !== undefined) add(`trial_day:${s.trialDay}`);
  for (const [id, f] of Object.entries(s.features)) {
    for (const [k, v] of Object.entries(f)) add(`f:${id}:${k}`, v);
  }
  for (const id of s.used7) add(`r7:${id}`);
  for (const id of s.used30) add(`r30:${id}`);
  for (const [k, v] of Object.entries(s.settings)) add(`s:${k}=${v}`);
  for (const [k, v] of Object.entries(s.errors)) add(`e:${k}`, v);
  for (const [domain, methods] of Object.entries(s.boards || {})) {
    for (const [m, v] of Object.entries(methods)) add(`b:${domain}|${m}`, v);
  }
  return c;
}
