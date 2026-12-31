// One failure in an app, sent as it happens, so that it can be looked into without asking the person for a screenshot.
// Only a code: never a message, a name, an address or anything that tells one computer from another. See PROBLEMS.md.
export const PROBLEM_LIMITS = { bodyBytes: 1024, perIpPerHour: 60, perDay: 5000 };
const APPS = ['timebox'];
const SYSTEMS = ['macos', 'windows', 'ios', 'linux'];
const CODE = /^[a-z][a-z0-9_]{0,39}(\.[a-z0-9_]{1,40}){0,2}$/;

export function validateProblem(input) {
  const bad = (error) => ({ ok: false, error });
  if (!input || typeof input !== 'object' || Array.isArray(input)) return bad('body must be an object');
  const { app, version, os, code, ...rest } = input;
  if (Object.keys(rest).length) return bad('unknown field');
  if (!APPS.includes(app)) return bad('unknown app');
  if (typeof version !== 'string' || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version)) return bad('bad version');
  if (!SYSTEMS.includes(os)) return bad('bad os');
  if (typeof code !== 'string' || !CODE.test(code)) return bad('bad code');
  return { ok: true, problem: { app, version, os, code } };
}
