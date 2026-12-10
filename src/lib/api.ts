const API_URL = import.meta.env.VITE_API_URL || "http://localhost:4000";

export function apiUrl(path: string): string {
  return `${API_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  const token = window.sessionStorage.getItem("kyron_access_token");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(input, { ...init, headers });
  if (response.status === 401 && token) {
    window.sessionStorage.removeItem("kyron_access_token");
    window.dispatchEvent(new Event("kyron:unauthorized"));
  }
  return response;
}

export type CoachSummary = { id: string; name: string; email: string };
export type AuthResponse = { token: string; coach: CoachSummary; error?: string };
