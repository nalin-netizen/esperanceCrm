import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import { spawn } from "node:child_process";

const BASE_URL = process.env.EOS_E2E_URL || "http://localhost:3003";
const SHOULD_SPAWN = process.argv.includes("--spawn");

function findBrowserExecutable() {
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

async function waitForServer(url, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/login`);
      if (res.status === 200) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  throw new Error(`Timed out waiting for ${url}/login`);
}

const ROUTES_ADMIN = [
  "/dashboard",
  "/notifications",
  "/leads",
  "/clients",
  "/clients/register",
  "/transfers",
  "/activities",
  "/meetings",
  "/deals",
  "/proposals",
  "/onboarding",
  "/uploads",
  "/daily-updates",
  "/performance",
  "/reports",
  "/employees",
  "/hr",
  "/teams",
  "/audit-logs",
  "/settings"
];

async function run() {
  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    throw new Error("Neither Chrome nor Microsoft Edge was found on this Windows machine.");
  }

  let serverProc = null;
  if (SHOULD_SPAWN) {
    const port = new URL(BASE_URL).port || "3003";
    console.log(`[e2e] Starting Next.js server on port ${port}...`);
    serverProc = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", port], {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
      detached: false
    });
    serverProc.stderr?.on("data", (chunk) => {
      const txt = chunk.toString().trim();
      if (txt) console.error(`[next-stderr] ${txt}`);
    });
    await waitForServer(BASE_URL, 90000);
    console.log(`[e2e] Server ready at ${BASE_URL}`);
  }

  const browser = await chromium.launch({
    executablePath,
    headless: true
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];

  try {
    // ------------------------------------------------------------------
    // 1. Unauthenticated access & legacy route removal check
    // ------------------------------------------------------------------
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    page.setDefaultNavigationTimeout(60000);

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`[console] ${page.url()}: ${msg.text()}`);
    });
    page.on("pageerror", (err) => {
      pageErrors.push(`[pageerror] ${page.url()}: ${err.message}`);
    });
    page.on("response", (res) => {
      if (res.status() >= 500) {
        failedRequests.push(`[5xx] ${res.status()} ${res.url()}`);
      }
    });

    for (const legacy of ["/signup", "/register", "/forgot-password", "/magic-link"]) {
      const res = await page.goto(`${BASE_URL}${legacy}`, { waitUntil: "domcontentloaded" });
      if (!res || res.status() !== 404) {
        throw new Error(`Legacy route ${legacy} returned status ${res?.status()} instead of 404`);
      }
    }
    // Reset errors emitted by intentional 404 legacy route probes before auditing the live app
    consoleErrors.length = 0;
    failedRequests.length = 0;
    page.on("response", (res) => {
      if (res.status() === 404) {
        failedRequests.push(`[404] ${res.url()}`);
      }
    });

    // Unauthenticated protected route redirects to /login
    await page.goto(`${BASE_URL}/settings`, { waitUntil: "networkidle" });
    if (!page.url().includes("/login")) {
      throw new Error(`Unauthenticated /settings did not redirect to /login (landed on ${page.url()})`);
    }

    // ------------------------------------------------------------------
    // 2. Login Page Light & Dark Mode + Theme Persistence + Axe A11y
    // ------------------------------------------------------------------
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    const defaultDark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
    if (defaultDark) throw new Error("Expected Light Mode by default on /login");

    // Check login form elements: no signup/magic-link
    const bodyText = await page.locator("body").innerText();
    if (/magic link|sign up|forgot password|google/i.test(bodyText)) {
      throw new Error("Unexpected legacy auth UI copy found on /login");
    }

    // Toggle Dark Mode on /login
    const toggleBtn = page.locator("button[aria-pressed]").first();
    await toggleBtn.click();
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    const storedTheme = await page.evaluate(() => window.localStorage.getItem("eos-theme"));
    if (storedTheme !== "dark") throw new Error(`Expected eos-theme=dark, got ${storedTheme}`);

    // Reload and verify dark mode persists
    await page.reload({ waitUntil: "networkidle" });
    const persistedDark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
    if (!persistedDark) throw new Error("Dark Mode did not persist across reload on /login");

    // Accessibility check in Dark Mode on /login
    const loginDarkAxe = await new AxeBuilder({ page }).disableRules(["color-contrast-enhanced"]).analyze();
    const seriousLoginDark = loginDarkAxe.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    if (seriousLoginDark.length > 0) {
      throw new Error(`Axe serious/critical violations on Dark /login: ${JSON.stringify(seriousLoginDark.map((v) => v.id))}`);
    }

    // Switch back to Light Mode before Admin login
    await toggleBtn.click();
    await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));

    // ------------------------------------------------------------------
    // 3. Sign in as Admin & audit all 20 routes in Light & Dark Modes
    // ------------------------------------------------------------------
    await page.fill("#eos-work-email", "admin.dev@esperancetech.local");
    await page.fill("#eos-password", "Admin123@");
    await page.click('button[type="submit"]');
    await page.waitForURL("**/dashboard", { timeout: 60000 });
    await page.waitForLoadState("networkidle");

    const a11ySummary = [];

    for (const themeMode of ["light", "dark"]) {
      const wantDark = themeMode === "dark";
      const isDarkNow = await page.evaluate(() => document.documentElement.classList.contains("dark"));
      if (isDarkNow !== wantDark) {
        await page.locator("header button[aria-pressed]").click();
        await page.waitForFunction((d) => document.documentElement.classList.contains("dark") === d, wantDark);
      }

      for (const route of ROUTES_ADMIN) {
        await page.goto(`${BASE_URL}${route}`, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(150);
        const hasDarkClass = await page.evaluate(() => document.documentElement.classList.contains("dark"));
        if (hasDarkClass !== wantDark) {
          throw new Error(`Theme drifted on ${route}: expected dark=${wantDark}, got ${hasDarkClass}`);
        }
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth
        }));
        if (overflow.scrollWidth > overflow.clientWidth + 4) {
          throw new Error(`Horizontal overflow at 1440px on ${route} (${themeMode}): ${JSON.stringify(overflow)}`);
        }
      }
      console.log(`[e2e] Verified ${ROUTES_ADMIN.length} routes in ${themeMode} mode`);

      const dashRes = await page.goto(`${BASE_URL}/dashboard`, { waitUntil: "networkidle" });
      if (!dashRes || dashRes.status() >= 400) throw new Error(`Dashboard returned ${dashRes?.status()}`);
      const axeDash = await new AxeBuilder({ page }).analyze();
      const severe = axeDash.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
      a11ySummary.push({ themeMode, violations: severe.map((v) => ({ id: v.id, count: v.nodes.length })) });
    }

    // ------------------------------------------------------------------
    // 4. Mobile 375px & Tablet 768px layout verification
    // ------------------------------------------------------------------
    for (const width of [375, 768]) {
      await page.setViewportSize({ width, height: 812 });
      for (const route of ["/dashboard", "/leads", "/transfers", "/employees"]) {
        await page.goto(`${BASE_URL}${route}`, { waitUntil: "networkidle" });
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth
        }));
        if (overflow.scrollWidth > overflow.clientWidth + 4) {
          throw new Error(`Horizontal overflow at ${width}px on ${route}: ${JSON.stringify(overflow)}`);
        }
      }
    }

    // ------------------------------------------------------------------
    // 5. Invalid record ID & RBAC direct URL check (SDR -> /settings)
    // ------------------------------------------------------------------
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE_URL}/leads/not-a-valid-uuid`, { waitUntil: "networkidle" });
    const badLeadText = await page.locator("body").innerText();
    if (!/unavailable|invalid/i.test(badLeadText)) {
      throw new Error("Expected graceful error/empty state on invalid lead ID");
    }

    // Logout & verify theme preference persists after logout
    await page.goto(`${BASE_URL}/dashboard`, { waitUntil: "networkidle" });
    await page.locator('header button[aria-haspopup="menu"]').click();
    await page.locator('button:has-text("Sign Out")').click();
    await page.waitForURL("**/login", { timeout: 30000 });
    const darkAfterLogout = await page.evaluate(() => document.documentElement.classList.contains("dark"));
    if (!darkAfterLogout) throw new Error("Theme preference did not persist across logout");

    // Sign in as SDR & verify restricted /settings redirects cleanly to /access-denied
    await page.fill("#eos-work-email", "sdr.dev@esperancetech.local");
    await page.fill("#eos-password", "Admin123@");
    await page.click('button[type="submit"]');
    await page.waitForURL("**/dashboard", { timeout: 60000 });

    await page.goto(`${BASE_URL}/settings`, { waitUntil: "domcontentloaded" });
    await page.waitForURL("**/access-denied", { timeout: 60000 });
    await page.waitForLoadState("networkidle");
    if (!page.url().includes("/access-denied")) {
      throw new Error(`Expected SDR navigating to /settings to hit /access-denied, landed on ${page.url()}`);
    }

    if (consoleErrors.length > 0 || pageErrors.length > 0 || failedRequests.length > 0) {
      throw new Error(
        JSON.stringify({ consoleErrors, pageErrors, failedRequests }, null, 2)
      );
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          routesAuditedBothThemes: ROUTES_ADMIN.length,
          viewportsChecked: [375, 768, 1440],
          a11ySummary,
          consoleErrorsCount: consoleErrors.length,
          pageErrorsCount: pageErrors.length,
          failedRequestsCount: failedRequests.length
        },
        null,
        2
      )
    );
  } finally {
    await browser.close();
    if (serverProc && serverProc.pid) {
      try {
        spawn("taskkill", ["/pid", String(serverProc.pid), "/t", "/f"], { stdio: "ignore" });
      } catch {
        // ignore cleanup error
      }
    }
  }
}

run().catch((err) => {
  console.error("E2E_AUDIT_FAILED:", err);
  process.exit(1);
});
