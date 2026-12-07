import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { getConnectionString } from "@netlify/database";
import postgres from "postgres";

const HOSTS = new Set(["natheerah sait", "nuraan sait", "shifaa obaray"]);
const TOKEN_LIFETIME = 3 * 60 * 60;
let sql;

function db() {
  if (!sql) {
    const connectionString = process.env.NETLIFY_DB_URL || getConnectionString();
    sql = postgres(connectionString, { max: 1, idle_timeout: 10, connect_timeout: 10, prepare: false });
  }
  return sql;
}

function normalizeName(value) {
  return String(value || "").trim().normalize("NFKC").toLocaleLowerCase("en-ZA").split(/\s+/).filter(Boolean).join(" ");
}

function nameParts(value) {
  return String(value || "").split(/\s*(?:&|,|\band\b)\s*/i).map(normalizeName).filter(Boolean);
}

function getSecret(key, minimum = 1) {
  const value = process.env[key] || "";
  if (value.length < minimum) throw new Error(`${key} is not configured.`);
  return value;
}

function constantTimeEqual(left, right) {
  const a = createHash("sha256").update(String(left)).digest();
  const b = createHash("sha256").update(String(right)).digest();
  return timingSafeEqual(a, b);
}

function issueToken(kind, subject) {
  const secret = getSecret("SESSION_SIGNING_SECRET", 32);
  const payload = Buffer.from(JSON.stringify({ kind, subject: String(subject), exp: Math.floor(Date.now() / 1000) + TOKEN_LIFETIME })).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function readToken(event, expectedKind) {
  const authorization = event.headers?.authorization || event.headers?.Authorization || "";
  const match = /^Bearer\s+([A-Za-z0-9_.-]+)$/i.exec(authorization);
  if (!match) throw httpError(401, "unauthenticated", "Your session expired. Enter your name again.");
  const [payload, signature, extra] = match[1].split(".");
  if (!payload || !signature || extra) throw httpError(401, "unauthenticated", "Your session expired. Enter your name again.");
  const expected = createHmac("sha256", getSecret("SESSION_SIGNING_SECRET", 32)).update(payload).digest();
  let supplied;
  try { supplied = Buffer.from(signature, "base64url"); } catch { throw httpError(401, "unauthenticated", "Your session expired. Enter your name again."); }
  if (supplied.length !== expected.length || !timingSafeEqual(expected, supplied)) throw httpError(401, "unauthenticated", "Your session expired. Enter your name again.");
  let token;
  try { token = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); }
  catch { throw httpError(401, "unauthenticated", "Your session expired. Enter your name again."); }
  if (token.kind !== expectedKind || !token.subject || token.exp < Math.floor(Date.now() / 1000)) throw httpError(401, "unauthenticated", "Your session expired. Enter your name again.");
  return token.subject;
}

function httpError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function result(statusCode, body) {
  return { statusCode, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }, body: JSON.stringify(body) };
}

function parseBody(event) {
  if (!event.body) return {};
  if (event.body.length > 5000) throw httpError(413, "invalid-argument", "That request is too large.");
  try { return JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body); }
  catch { throw httpError(400, "invalid-argument", "Please submit a valid form."); }
}

function deadlineSettings() {
  const deadline = Number(process.env.RSVP_DEADLINE_AT);
  return { deadlineAt: Number.isFinite(deadline) && deadline > 0 ? deadline : null, timeZone: "Africa/Johannesburg" };
}

function deadlineClosed(settings) {
  return Boolean(settings.deadlineAt && Date.now() >= settings.deadlineAt);
}

async function rateLimit(event) {
  const secret = getSecret("SESSION_SIGNING_SECRET", 32);
  const ip = event.headers?.["x-nf-client-connection-ip"] || event.headers?.["x-forwarded-for"]?.split(",")[0]?.trim() || "unknown";
  const key = createHmac("sha256", secret).update(ip).digest("hex");
  const windowStart = Math.floor(Date.now() / (15 * 60 * 1000));
  const store = db();
  const rows = await store`INSERT INTO rate_limits(client_key, window_start, attempts)
    VALUES (${key}, ${windowStart}, 1)
    ON CONFLICT (client_key, window_start) DO UPDATE SET attempts = rate_limits.attempts + 1
    RETURNING attempts`;
  if (Number(rows[0]?.attempts || 0) > 12) throw httpError(429, "resource-exhausted", "Too many tries. Please wait a little and try again.");
}

async function guestForToken(event) {
  const guestId = readToken(event, "guest");
  const rows = await db()`SELECT id, name, party_limit FROM invited_guests WHERE id = ${guestId} AND active = TRUE`;
  if (!rows.length) throw httpError(403, "permission-denied", "This invitation is no longer active. Enter your name again.");
  return rows[0];
}

async function guestRsvp(guestId) {
  const rows = await db()`SELECT attendance, attendee_names, updated_at FROM rsvps WHERE guest_id = ${guestId}`;
  return rows[0] || null;
}

async function guestState(guest, token = null) {
  const settings = deadlineSettings();
  const rsvp = await guestRsvp(guest.id);
  return {
    ...(token ? { token } : {}),
    guest: { name: guest.name, partyLimit: Number(guest.party_limit) },
    rsvp: rsvp ? { attendance: rsvp.attendance, partyCount: rsvp.attendance === "yes" ? rsvp.attendee_names.split("\n").filter(Boolean).length : 0, attendeeNames: rsvp.attendee_names, updatedAt: new Date(rsvp.updated_at).getTime() } : null,
    ...settings,
    closed: deadlineClosed(settings),
  };
}

async function settings() {
  const config = deadlineSettings();
  return result(200, config);
}

async function verifyGuest(event) {
  await rateLimit(event);
  const body = parseBody(event);
  const wanted = normalizeName(body.name);
  if (wanted.length < 2) throw httpError(400, "invalid-argument", "Enter the name shown on your invitation.");
  const guests = await db()`SELECT id, name, party_limit FROM invited_guests WHERE active = TRUE AND party_limit > 0`;
  const matches = guests.filter((guest) => normalizeName(guest.name) === wanted || nameParts(guest.name).includes(wanted));
  if (matches.length !== 1) {
    if (matches.length > 1) throw httpError(409, "ambiguous-name", "That name appears on more than one invitation. Enter your full name or contact the hosts.");
    throw httpError(404, "not-found", "We couldn't match that name to an invitation. Check the spelling or contact the hosts.");
  }
  const guest = matches[0];
  const token = issueToken("guest", guest.id);
  return result(200, await guestState(guest, token));
}

async function getGuestState(event) {
  const guest = await guestForToken(event);
  return result(200, await guestState(guest));
}

async function saveRsvp(event) {
  const guest = await guestForToken(event);
  const body = parseBody(event);
  if (!["yes", "no"].includes(body.attendance)) throw httpError(400, "invalid-argument", "Choose whether you will attend.");
  const names = body.attendance === "yes" ? String(body.attendeeNames || "").replace(/\r/g, "").split("\n").map((name) => name.trim()).filter(Boolean) : [];
  if (body.attendance === "yes" && names.length === 0) throw httpError(400, "invalid-argument", "Please enter the name of everyone attending, including yourself.");
  if (names.length > Number(guest.party_limit)) throw httpError(400, "invalid-argument", `Your invitation allows up to ${guest.party_limit} people. Please remove extra names.`);
  if (names.some((name) => name.length > 80)) throw httpError(400, "invalid-argument", "Each attendee name must be 80 characters or fewer.");
  const settings = deadlineSettings();
  if (deadlineClosed(settings)) throw httpError(412, "failed-precondition", "The RSVP deadline has passed.");
  if (process.env.RSVP_ALLOW_UPDATES === "false" && await guestRsvp(guest.id)) throw httpError(412, "failed-precondition", "RSVP updates have closed. Please contact the hosts.");
  const store = db();
  await store`INSERT INTO rsvps(guest_id, attendance, attendee_names, updated_at)
    VALUES (${guest.id}, ${body.attendance}, ${names.join("\n")}, NOW())
    ON CONFLICT (guest_id) DO UPDATE SET attendance = EXCLUDED.attendance, attendee_names = EXCLUDED.attendee_names, updated_at = NOW()`;
  return result(200, { saved: true, message: "Your RSVP has been saved." });
}

async function revealVenue(event) {
  const guest = await guestForToken(event);
  const rsvp = await guestRsvp(guest.id);
  if (!rsvp) throw httpError(412, "failed-precondition", "Save your RSVP before viewing the venue.");
  if (rsvp.attendance !== "yes" && process.env.RSVP_ALLOW_DECLINED_VENUE !== "true") throw httpError(403, "permission-denied", "Venue details are available to guests whose attendance is confirmed.");
  const rows = await db()`SELECT setting_value FROM private_settings WHERE setting_key = 'venue'`;
  if (!rows.length) throw httpError(503, "unavailable", "Venue information has not been added yet.");
  return result(200, rows[0].setting_value);
}

async function hostLogin(event) {
  await rateLimit(event);
  const body = parseBody(event);
  const name = String(body.name || "").trim();
  const password = typeof body.password === "string" ? body.password : "";
  const expected = getSecret("HOST_DASHBOARD_PASSWORD", 12);
  if (!HOSTS.has(normalizeName(name)) || !constantTimeEqual(password, expected)) throw httpError(403, "permission-denied", "The name or host password is incorrect.");
  return result(200, { token: issueToken("host", name) });
}

async function hostResponses(event) {
  readToken(event, "host");
  const rows = await db()`SELECT g.name, g.party_limit, g.active, r.attendance, r.attendee_names, r.updated_at
    FROM rsvps r JOIN invited_guests g ON g.id = r.guest_id ORDER BY g.name`;
  const guests = rows.map((row) => ({ name: row.name, invitationActive: row.active, status: row.active ? (row.attendance === "yes" ? "accepted" : "declined") : "review", partyCount: row.active && row.attendance === "yes" ? row.attendee_names.split("\n").filter(Boolean).length : 0, attendeeNames: row.attendee_names, partyLimit: Number(row.party_limit), updatedAt: new Date(row.updated_at).getTime() }));
  return result(200, { guests, stats: { accepted: guests.filter((g) => g.status === "accepted").length, declined: guests.filter((g) => g.status === "declined").length, peopleAttending: guests.reduce((sum, g) => sum + g.partyCount, 0) } });
}

const actions = { settings, verifyGuest, getGuestState, saveRsvp, revealVenue, hostLogin, hostResponses };

export async function handle(event, action) {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: { "Cache-Control": "no-store" }, body: "" };
  try { return await actions[action](event); }
  catch (error) {
    console.error("Invitation API request failed", {
      action,
      status: error.status || 500,
      code: error.code || "internal",
      errorName: error.name || "Error",
      errorMessage: error.status ? undefined : String(error.message || "Unknown server error").slice(0, 300),
    });
    return result(error.status || 500, { code: error.code || "internal", message: error.status ? error.message : "The RSVP service is temporarily unavailable." });
  }
}
