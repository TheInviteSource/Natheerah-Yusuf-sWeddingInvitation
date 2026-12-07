import { RSVP_API_BASE } from "./cloudflare-config.js";

const apiUrl = new URL(RSVP_API_BASE, window.location.href);
const localHttpAllowed = apiUrl.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(apiUrl.hostname);
export const rsvpApiReady = (apiUrl.protocol === "https:" || localHttpAllowed) && !RSVP_API_BASE.includes("YOUR_");

async function request(path, { method = "GET", body, token } = {}) {
  if (!rsvpApiReady) throw new Error("The RSVP service has not been connected yet.");
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${RSVP_API_BASE.replace(/\/$/, "")}${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store",
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.message || `The RSVP server returned an unexpected error (HTTP ${response.status}). Please try again, or contact the hosts if it continues.`);
    error.code = result.code || "internal";
    throw error;
  }
  return result;
}

export const rsvpApi = {
  getPublicSettings: () => request("/api/settings"),
  async verifyGuestName(data) {
    const result = await request("/api/guest/verify", { method: "POST", body: data });
    return { ...result, token: result.token };
  },
  getGuestState: (token) => request("/api/guest/state", { token }),
  submitRsvp: (data, token) => request("/api/guest/rsvp", { method: "POST", body: data, token }),
  getPrivateVenue: (token) => request("/api/guest/venue", { token }),
  hostLogin: (data) => request("/api/host/login", { method: "POST", body: data }),
  getHostResponses: (token) => request("/api/host/responses", { token }),
};
