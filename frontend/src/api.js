// Base URL for the backend API.
// - Local dev: leave VITE_API_BASE_URL empty and Vite proxies /api + /municipal.
// - Deployed (e.g. GitHub Pages): set VITE_API_BASE_URL to your backend origin,
//   e.g. https://cleanspot-api.example.com  (no trailing slash).
const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')
const BASE_PATH = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')

function apiUrl(path) {
  return `${API_BASE}${path}`
}

function authHeaders(extra = {}) {
  const token = localStorage.getItem('token')
  return token ? { Authorization: `Bearer ${token}`, ...extra } : extra
}

function clearAuth() {
  localStorage.removeItem('token')
  localStorage.removeItem('role')
  localStorage.removeItem('zone')
}

// fetch for protected routes: attaches the token and handles an expired/forged
// session once, instead of every page showing a "please log in" error.
async function authFetch(url, options = {}) {
  let res
  try {
    res = await fetch(apiUrl(url), { ...options, headers: authHeaders(options.headers) })
  } catch (err) {
    if (isNetworkError(err)) throw new Error(apiUnavailableMessage())
    throw err
  }
  if (res.status === 401) {
    clearAuth()
    const path = window.location.pathname
    const loginPath = `${BASE_PATH}/login`
    const officerLoginPath = `${BASE_PATH}/officer-login`
    if (path !== loginPath && path !== officerLoginPath) {
      window.location.assign(loginPath)
    }
  }
  return res
}

async function toError(res, fallback) {
  let msg = fallback
  let gotJson = false
  try {
    const e = await res.json()
    gotJson = true
    if (typeof e.detail === 'string') msg = e.detail
    else if (Array.isArray(e.detail) && e.detail[0]?.msg) msg = e.detail[0].msg
  } catch {}
  if (res.status === 401) msg = 'Please log in first'
  if (res.status === 403) msg = 'You do not have permission for that'
  // Static hosting (GitHub Pages) returns its own 404 HTML when no backend is configured.
  if (!gotJson && !API_BASE && typeof window !== 'undefined' && !/localhost|127\.0\.0\.1/.test(window.location.hostname)) {
    msg = apiUnavailableMessage()
  }
  return new Error(msg)
}

function isNetworkError(err) {
  return err instanceof TypeError && /failed to fetch|networkerror|load failed/i.test(err.message)
}

function apiUnavailableMessage() {
  if (API_BASE) return `Cannot reach the API at ${API_BASE}. Make sure the backend is running and allows this site.`
  if (typeof window !== 'undefined' && !/localhost|127\.0\.0\.1/.test(window.location.hostname)) {
    return 'Backend not configured. Set VITE_API_BASE_URL to your deployed backend URL and rebuild (see README).'
  }
  return 'Cannot reach the API. Is the backend running on port 8000?'
}

export function isLoggedIn() {
  return Boolean(localStorage.getItem('token'))
}

export function isOfficer() {
  const role = localStorage.getItem('role')
  return role === 'officer' || role === 'admin'
}

export async function uploadSubmit(formData) {
  const res = await authFetch('/api/citizen/submit', {
    method: 'POST',
    body: formData
  })
  if (!res.ok) throw await toError(res, 'Submit failed')
  return res.json()
}

export async function getMyReports() {
  const res = await authFetch('/api/citizen/complaints')
  if (!res.ok) throw await toError(res, 'Failed to load reports')
  return res.json()
}

export async function getComplaint(id) {
  const res = await authFetch(`/api/citizen/complaints/${id}`)
  if (!res.ok) throw await toError(res, 'Failed to load complaint')
  return res.json()
}

export async function confirmCleanup(id, file) {
  const fd = new FormData()
  if (file) fd.append('image', file)
  const res = await authFetch(`/api/citizen/complaints/${id}/confirm`, {
    method: 'POST',
    body: fd
  })
  if (!res.ok) throw await toError(res, 'Confirm failed')
  return res.json()
}

export async function reopen(id) {
  const res = await authFetch(`/api/citizen/complaints/${id}/reopen`, {
    method: 'POST'
  })
  if (!res.ok) throw await toError(res, 'Reopen failed')
  return res.json()
}

// --- auth ------------------------------------------------------------------

// Citizen login (username + password) - server returns a signed 12h token
export async function login(username, password) {
  let res
  try {
    res = await fetch(apiUrl('/api/auth/login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    })
  } catch (err) {
    if (isNetworkError(err)) throw new Error(apiUnavailableMessage())
    throw err
  }
  if (!res.ok) throw await toError(res, 'Login failed')
  const data = await res.json()
  localStorage.setItem('token', data.token)
  localStorage.setItem('role', data.role)
  if (data.zone_id) localStorage.setItem('zone', data.zone_id)
  else localStorage.removeItem('zone')
  return data
}

// Create a new citizen account
export async function register(username, password) {
  let res
  try {
    res = await fetch(apiUrl('/api/auth/register'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    })
  } catch (err) {
    if (isNetworkError(err)) throw new Error(apiUnavailableMessage())
    throw err
  }
  if (!res.ok) throw await toError(res, 'Registration failed')
  return res.json()
}

export function logout() {
  clearAuth()
}

// --- photos (authenticated - uploads are not public anymore) ---------------

// Fetch a photo as a blob URL. path is e.g. "3/report" or "event/12"
export async function getPhotoBlob(path) {
  const res = await authFetch(`/api/photos/${path}`)
  if (!res.ok) throw await toError(res, 'No photo')
  return res.blob()
}

// Aggregated dashboard statistics
export async function getStats(months = 8, zone) {
  const params = new URLSearchParams({ months: String(months) })
  if (zone && zone !== 'all') params.set('zone', zone)
  const res = await authFetch(`/api/stats?${params}`)
  if (!res.ok) throw await toError(res, 'Failed to load statistics')
  return res.json()
}

// Officer queue (municipal endpoints). Admins may pass a zone filter
// ("all" | "zone1".."zone4" | "unassigned"); officers always get their own zone.
export async function municipalList(zone) {
  const qs = zone && zone !== 'all' ? `?zone=${encodeURIComponent(zone)}` : ''
  const res = await authFetch(`/municipal/complaints${qs}`)
  if (!res.ok) throw await toError(res, 'Failed to load queue')
  return res.json()
}

// Sample zones from app/config/zones.json (map rectangles + headers)
export async function getZones() {
  const res = await authFetch('/api/zones')
  if (!res.ok) throw await toError(res, 'Failed to load zones')
  return res.json()
}

export async function assignComplaint(id) {
  const res = await authFetch(`/municipal/complaints/${id}/assign`, {
    method: 'POST'
  })
  if (!res.ok) throw await toError(res, 'Assign failed')
  return res.json()
}

export async function resolveComplaint(id, note, photoFile) {
  // multipart: optional officer note + optional "after" photo proving cleanup
  const fd = new FormData()
  if (note) fd.append('note', note)
  if (photoFile) fd.append('photo', photoFile)
  const res = await authFetch(`/municipal/complaints/${id}/resolve`, {
    method: 'POST',
    body: fd
  })
  if (!res.ok) throw await toError(res, 'Resolve failed')
  return res.json()
}
