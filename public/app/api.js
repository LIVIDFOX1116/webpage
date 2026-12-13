/* Thin client for the local Express API. The bearer token only identifies
   who is signed in on this device (personal tool, local server). */
const TOKEN_KEY = "timeline_token";
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export async function api(path, { method = "GET", body, signal, keepalive } = {}) {
  const headers = { "Content-Type": "application/json" };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    // keepalive lets a request finish while the tab closes (pending deletes are flushed then).
    res = await fetch(path, { method, headers, signal, keepalive: !!keepalive, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    return { ok: false, status: 0, data: { error: "Can't reach the TIMELINE server. Is it running?" } };
  }
  let data = {};
  try { data = (await res.json()) || {}; } catch { /* empty body */ }
  if (res.status === 401 && path !== "/api/auth/login") window.dispatchEvent(new Event("tl:signedout"));
  return { ok: res.ok, status: res.status, data };
}

export const get = (p) => api(p);
export const post = (p, body) => api(p, { method: "POST", body });
export const put = (p, body) => api(p, { method: "PUT", body });
export const patch = (p, body) => api(p, { method: "PATCH", body });
export const del = (p) => api(p, { method: "DELETE" });
