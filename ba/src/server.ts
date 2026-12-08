import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { URL } from "node:url";
import { getServerEnv } from "@ba/config";
import {
  createUserScopedSupabaseClient,
  isR2Configured,
  isSupabaseConfigured,
  isSupabaseStorageAvailable
} from "@ba/integrations";
import { runScheduledJob, type ScheduledJobName } from "@ba/jobs";
import {
  AuthService,
  ReportService,
  SearchService,
  type ServiceContext
} from "@ba/services";
import {
  AppError,
  checkLoginRateLimit,
  clearLoginRateLimit,
  recordFailedLoginAttempt
} from "@ba/utils";
import { loginSchema } from "@ba/validation";

/**
 * Loads .env.local and .env from ba/ (or ../Fe/) if present without failing
 * when environment files are not yet created.
 */
function loadLocalEnvFiles() {
  const candidates = [
    path.resolve(process.cwd(), ".env.local"),
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../Fe/.env.local"),
    path.resolve(process.cwd(), "../Fe/.env")
  ];
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    const content = fs.readFileSync(filePath, "utf-8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  }
}

loadLocalEnvFiles();

function sendJson(res: http.ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY"
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf-8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

async function resolveRequestContext(req: http.IncomingMessage): Promise<ServiceContext> {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    throw new AppError("UNAUTHORIZED", "Bearer access token required.", 401);
  }
  const actor = await AuthService.resolveActorFromToken(token);
  const db = createUserScopedSupabaseClient(token);
  return { actor, db };
}

function handleServerError(res: http.ServerResponse, err: unknown) {
  if (err instanceof AppError) {
    sendJson(res, err.statusCode, {
      error: { code: err.code, message: err.message, details: err.details }
    });
    return;
  }
  const message = err instanceof Error ? err.message : "Internal server error";
  sendJson(res, 500, { error: { code: "INTERNAL_ERROR", message } });
}

let activePort = Number(process.env.PORT || process.env.BACKEND_PORT || 4000);

const server = http.createServer(async (req, res) => {
  const method = req.method || "GET";
  const reqUrl = new URL(req.url || "/", `http://localhost:${activePort}`);
  const pathname = reqUrl.pathname;

  try {
    if (method === "GET" && (pathname === "/" || pathname === "/health" || pathname === "/api/health")) {
      const env = getServerEnv();
      sendJson(res, 200, {
        service: "esperance-operating-system-backend",
        version: "1.1.0",
        status: "ok",
        port: activePort,
        timezone: env.APP_TIMEZONE,
        integrations: {
          supabaseConfigured: isSupabaseConfigured(),
          supabaseStorageConfigured: isSupabaseStorageAvailable(),
          r2Configured: isR2Configured(),
          resendConfigured: Boolean(env.RESEND_API_KEY)
        }
      });
      return;
    }

    if (method === "POST" && pathname === "/api/auth/login") {
      if (!isSupabaseConfigured()) {
        throw new AppError("AUTH_UNAVAILABLE", "Supabase credentials are not configured.", 503);
      }
      const body = await readJsonBody(req);
      const parsed = loginSchema.safeParse(body);
      if (!parsed.success) {
        throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid credentials payload.", 400);
      }
      const email = parsed.data.email.toLowerCase();
      const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "local");
      const rateKey = `${ip}:${email}`;
      const limit = checkLoginRateLimit(rateKey);
      if (!limit.allowed) {
        throw new AppError("RATE_LIMITED", "Too many failed login attempts. Try again later.", 429);
      }

      const env = getServerEnv();
      const { createClient } = await import("@supabase/supabase-js");
      const anonClient = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
        auth: { persistSession: false, autoRefreshToken: false }
      });
      const { data: authData, error: authErr } = await anonClient.auth.signInWithPassword({
        email,
        password: parsed.data.password
      });
      if (authErr || !authData.user || !authData.session) {
        recordFailedLoginAttempt(rateKey);
        throw new AppError("INVALID_CREDENTIALS", "Invalid work email or password.", 401);
      }

      const actor = await AuthService.resolveActorFromToken(authData.session.access_token);
      clearLoginRateLimit(rateKey);
      sendJson(res, 200, {
        accessToken: authData.session.access_token,
        role: actor.role,
        mustChangePassword: actor.mustChangePassword
      });
      return;
    }

    if (method === "POST" && pathname === "/api/auth/change-password") {
      const ctx = await resolveRequestContext(req);
      const body = await readJsonBody(req);
      const result = await AuthService.changeTemporaryPassword(ctx.actor, body);
      sendJson(res, 200, result);
      return;
    }

    if (method === "GET" && pathname === "/api/search") {
      const ctx = await resolveRequestContext(req);
      const q = reqUrl.searchParams.get("q") || "";
      sendJson(res, 200, await SearchService.globalSearch(ctx, q));
      return;
    }

    if (method === "GET" && pathname === "/api/reports/export") {
      const ctx = await resolveRequestContext(req);
      const type = (reqUrl.searchParams.get("type") || "leads") as
        | "leads"
        | "sales_stats"
        | "pipeline"
        | "transfers"
        | "daily_updates"
        | "hr_headcount";
      const report = await ReportService.exportReportCsv(ctx, type);
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${report.filename}"`
      });
      res.end(report.csv);
      return;
    }

    if (method === "POST" && pathname.startsWith("/api/cron/")) {
      const secret = process.env.CRON_SECRET;
      if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
        throw new AppError("UNAUTHORIZED", "Invalid cron authorization token.", 401);
      }
      const job = pathname.replace("/api/cron/", "") as ScheduledJobName;
      sendJson(res, 200, await runScheduledJob(job));
      return;
    }

    sendJson(res, 404, { error: { code: "NOT_FOUND", message: `Route ${method} ${pathname} not found.` } });
  } catch (err) {
    handleServerError(res, err);
  }
});

function startServer(port: number) {
  activePort = port;
  server.removeAllListeners("listening");
  server.once("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE" && port < 4020) {
      console.warn(`[EOS Backend] Port ${port} in use, trying port ${port + 1}...`);
      startServer(port + 1);
      return;
    }
    throw err;
  });
  server.listen(port, () => {
    console.log(`[EOS Backend] Listening on http://localhost:${port} (health: http://localhost:${port}/health)`);
  });
}

startServer(activePort);
