import i18n from "../i18n";
import type { Account, Category, Faq, LeadPayload, MyOrder, Product, Service, ShopColor, SiteSettings } from "./types";

/** An API error. `fields` holds the server messages per form field, if it sent them. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly fields: Record<string, string[] | string> = {},
  ) {
    super(`API error ${status}`);
  }
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function cookie(name: string) {
  return document.cookie.split("; ").find((item) => item.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;
}

/**
 * Sign-in lives in a session cookie JavaScript cannot see. Changing requests need the CSRF key:
 * it comes from the csrftoken cookie (set by auth/session/).
 */
async function csrfToken() {
  if (!cookie("csrftoken")) await fetch("/api/auth/session/", { credentials: "same-origin" }).catch(() => undefined);
  return cookie("csrftoken");
}

export interface RequestOptions extends RequestInit {
  /** Language of the answer; the site language by default (the team panel sends its own). */
  language?: string;
}

export async function request<T>(path: string, init?: RequestOptions): Promise<T> {
  const { language, ...rest } = init ?? {};
  const headers = new Headers(rest.headers);
  headers.set("Accept-Language", language ?? i18n.language);
  if (!SAFE_METHODS.has((rest.method ?? "GET").toUpperCase())) {
    const csrf = await csrfToken();
    if (csrf) headers.set("X-CSRFToken", csrf);
  }
  if (typeof rest.body === "string" && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`/api/${path}`, { ...rest, headers, credentials: "same-origin" });
  if (!response.ok) {
    const body = [400, 403, 409, 429].includes(response.status) ? await response.json().catch(() => ({})) : {};
    throw new ApiError(response.status, body);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

/** The first error text from an API error, for a form message. */
export function errorText(failure: unknown, fallback: string): string {
  if (!(failure instanceof ApiError)) return fallback;
  for (const value of Object.values(failure.fields)) {
    const text = Array.isArray(value) ? value[0] : value;
    if (typeof text === "string" && text) return text;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const nested = Object.values(value as Record<string, unknown>).flat()[0];
      if (typeof nested === "string") return nested;
    }
  }
  return fallback;
}

/**
 * Anti-bot form token: the server accepts a request only if a few seconds passed since the
 * token was issued. It is fetched when the site opens; if not yet, at sending time (and then waits).
 */
const FORM_MIN_MS = 3500;
let formToken: Promise<{ token: string; at: number }> | null = null;

export function prefetchFormToken() {
  formToken = request<{ token: string }>("leads/form-token/")
    .then(({ token }) => ({ token, at: Date.now() }))
    .catch((failure) => { formToken = null; throw failure; });
  formToken.catch(() => undefined);
}

async function readyFormToken() {
  if (!formToken) prefetchFormToken();
  const { token, at } = await formToken!;
  const wait = at + FORM_MIN_MS - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  return token;
}

/** Sends a request with the form token. A stale token (the site was open over a day) is renewed once. */
async function sendLead<T>(body: () => BodyInit, contentType?: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const token = await readyFormToken();
    const init: RequestInit = { method: "POST", body: body(), headers: { "X-Form-Token": token, ...(contentType ? { "Content-Type": contentType } : {}) } };
    try {
      return await request<T>("leads/", init);
    } catch (failure) {
      if (attempt === 0 && failure instanceof ApiError && failure.status === 400 && "form_token" in failure.fields) {
        prefetchFormToken();
        continue;
      }
      throw failure;
    }
  }
}

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

/** A request with files: the fields and files in one multipart form. extra goes as JSON. */
export function leadForm(payload: LeadPayload, files: File[]) {
  const form = new FormData();
  for (const [key, value] of Object.entries(payload)) {
    if (value === undefined || value === null) continue;
    form.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  for (const file of files) form.append("files", file);
  return form;
}

export const api = {
  settings: (signal?: AbortSignal) => request<SiteSettings>("settings/", { signal }),
  categories: (signal?: AbortSignal) => request<Category[]>("categories/", { signal }),
  faqs: (signal?: AbortSignal) => request<Faq[]>("faqs/", { signal }),
  services: (signal?: AbortSignal) => request<Service[]>("services/", { signal }),
  products: (category: string | null, signal?: AbortSignal) =>
    request<Product[]>(category ? `products/?category=${encodeURIComponent(category)}` : "products/", { signal }),
  product: (id: number, signal?: AbortSignal) => request<Product>(`products/${id}/`, { signal }),
  shopColors: (signal?: AbortSignal) => request<ShopColor[]>("shop-colors/", { signal }),
  /** A request or a cart order as JSON. */
  createLead: (payload: LeadPayload) => sendLead<{ id?: number }>(() => JSON.stringify(payload), "application/json"),
  /** A request with files (see leadForm). */
  createLeadWithFiles: (form: FormData) => sendLead<{ id?: number }>(() => form),
  session: (signal?: AbortSignal) => request<{ account: Account | null }>("auth/session/", { signal }),
  register: (data: { name: string; email: string; password: string }) =>
    request<{ account: Account }>("auth/register/", json("POST", data)),
  login: (data: { email: string; password: string }) => request<{ account: Account }>("auth/login/", json("POST", data)),
  logout: () => request<void>("auth/logout/", { method: "POST" }),
  changePassword: (data: { old_password: string; password: string }) => request<void>("auth/password/", json("POST", data)),
  requestPasswordReset: (email: string) => request<void>("auth/password-reset/", json("POST", { email })),
  confirmPasswordReset: (data: { uid: string; token: string; password: string }) =>
    request<{ account: Account }>("auth/password-reset/confirm/", json("POST", data)),
  me: (signal?: AbortSignal) => request<Account>("auth/me/", { signal }),
  updateMe: (data: Partial<Account>) => request<Account>("auth/me/", json("PATCH", data)),
  myOrders: (signal?: AbortSignal) => request<MyOrder[]>("auth/orders/", { signal }),
  /** A product view or an add to cart, for statistics. Errors do not matter to the buyer. */
  shopEvent: (kind: "view" | "cart", product: number, quantity = 1) => {
    request<void>("shop-events/", json("POST", { kind, product, quantity })).catch(() => undefined);
  },
};
