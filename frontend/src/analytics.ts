import { stripLanguage } from "./i18n";

/**
 * Own visitor counter (the team panel shows it in Statistics → Visitors).
 *
 * No cookies: the browser makes up a random visitor id and keeps it in localStorage, so a
 * returning person is recognized. A visit is a series of page views without a break longer
 * than 30 minutes. The team panel is not counted; the server drops staff and bots.
 *
 * Funnel steps are sent by the pages themselves with trackStep():
 *   trackStep("shop")                 — opened the shop
 *   trackStep("product") / ("cart")   — opened a product / added to cart
 *   trackStep("checkout") / ("order") — started checkout / sent the order
 *   trackStep("form", "contact")      — started filling the form named "contact"
 *   trackStep("lead", "contact")      — sent it
 */

const VISITOR_KEY = "site-visitor";
const VISIT_KEY = "site-visit";
const VISIT_AT_KEY = "site-visit-at";
const IDLE_MS = 30 * 60 * 1000;
const PING_MS = 30 * 1000;
// The tab is open but the person has done nothing for a long time: stop counting them as "on the site".
const AWAY_MS = 10 * 60 * 1000;
const MAX_ERRORS = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type StepName = "shop" | "product" | "cart" | "checkout" | "order" | "form" | "lead";

/** Pages that are not counted (the team panel). */
const PRIVATE_PREFIXES = ["/studio"];

function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* private mode: counted within the page */ }
}

function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

let visitorId = read(VISITOR_KEY) ?? "";
if (!UUID_RE.test(visitorId)) {
  visitorId = newId();
  write(VISITOR_KEY, visitorId);
}

// The source is taken once, when the page opens: where the visitor came from and utm_source.
let firstHit: { r: string; u: string } | null = {
  r: document.referrer, u: new URLSearchParams(window.location.search).get("utm_source") ?? "",
};

const mobile = window.matchMedia?.("(pointer: coarse)").matches || /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

function currentVisit() {
  const id = read(VISIT_KEY);
  const at = Number(read(VISIT_AT_KEY) || 0);
  return id && UUID_RE.test(id) && Date.now() - at < IDLE_MS ? id : null;
}
function touchVisit() {
  write(VISIT_AT_KEY, String(Date.now()));
}

// Requests go one by one: a funnel step is sent only after the server gave the visit id.
let queue: Promise<unknown> = Promise.resolve();

function send(build: () => Record<string, unknown> | null) {
  queue = queue.then(async () => {
    const body = build();
    if (!body) return;
    try {
      const response = await fetch("/api/t/", {
        method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", keepalive: true,
        body: JSON.stringify({ v: visitorId, m: mobile ? 1 : 0, ...body }),
      });
      if (response.status === 200) {
        const data = await response.json();
        if (data?.s) {
          write(VISIT_KEY, data.s);
          touchVisit();
        }
      }
    } catch {
      // The counter must not disturb the site: network errors are skipped silently.
    }
  });
}

/** Page address without the language. */
function pageOf(pathname: string) {
  let page = stripLanguage(pathname).toLowerCase() || "/";
  if (page.length > 1) page = page.replace(/\/+$/, "");
  return page;
}

const enabled = () => {
  const page = pageOf(window.location.pathname);
  return !PRIVATE_PREFIXES.some((prefix) => page === prefix || page.startsWith(`${prefix}/`));
};

let lastPage = "";
let lastAction = Date.now();

/** A page opened. Called on every address change. */
export function trackPage(pathname: string) {
  const page = pageOf(pathname);
  // Switching the language changes the address, but the page is the same.
  if (page === lastPage) return;
  lastPage = page;
  lastAction = Date.now();
  if (!enabled()) return;
  send(() => {
    const hit = firstHit;
    firstHit = null;
    return { t: "page", p: page, s: currentVisit(), ...(hit ?? {}) };
  });
}

/** A funnel step: opened the shop or a product, added to cart, started or sent a form. */
const sentSteps = new Set<string>();
export function trackStep(name: StepName, detail = "") {
  lastAction = Date.now();
  if (!enabled()) return;
  const key = `${name}:${detail}:${currentVisit() ?? ""}`;
  // "Started filling" is sent once per visit, not on every letter.
  if ((name === "form" || name === "checkout" || name === "shop") && sentSteps.has(key)) return;
  sentSteps.add(key);
  send(() => {
    const visit = currentVisit();
    if (!visit) return null;
    touchVisit();
    return { t: "event", n: name, d: detail, s: visit };
  });
}

function ping() {
  if (!enabled() || document.visibilityState !== "visible" || Date.now() - lastAction > AWAY_MS) return;
  const visit = currentVisit();
  if (!visit) {
    // Back to the tab after a break longer than 30 minutes: a new visit.
    lastPage = "";
    trackPage(window.location.pathname);
    return;
  }
  touchVisit();
  send(() => ({ t: "ping", s: visit }));
}

// ---------- Errors ----------

const reported = new Set<string>();

export function reportError(message: string, source = "", line = 0, stack = "") {
  if (reported.size >= MAX_ERRORS || !message) return;
  // Errors of foreign scripts (browser extensions, embedded frames) tell us nothing.
  if (message === "Script error." || /ResizeObserver loop/.test(message)) return;
  if (/^(chrome|moz|safari)(-web)?-extension:/.test(source) || (/(chrome|moz|safari)(-web)?-extension:\/\//.test(stack) && !stack.includes(window.location.origin))) return;
  const key = `${message}|${source}|${line}`;
  if (reported.has(key)) return;
  reported.add(key);
  send(() => ({ t: "error", msg: message.slice(0, 500), src: source.slice(0, 300), line, stack: stack.slice(0, 4000), p: pageOf(window.location.pathname), s: currentVisit() }));
}

/** Runs once when the site loads. */
export function startAnalytics() {
  window.addEventListener("error", (event) => {
    if (event.message || event.error) reportError(event.message || String(event.error), event.filename, event.lineno, event.error?.stack ?? "");
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    if (reason?.name === "AbortError") return;
    reportError(reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason), "", 0, reason?.stack ?? "");
  });
  const active = () => { lastAction = Date.now(); };
  for (const name of ["pointerdown", "keydown", "scroll", "touchstart"]) window.addEventListener(name, active, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      lastAction = Date.now();
      ping();
    }
  });
  window.setInterval(ping, PING_MS);
}
