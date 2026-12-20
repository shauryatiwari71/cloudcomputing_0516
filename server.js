// CloudWise Backend Server
// Runs zero-dependency out of the box using Node.js built-ins + local JSON persistence.
// Automatically upgrades to Supabase when dotenv, @supabase/supabase-js, and .env keys are present.

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const optimizer = require("./public/optimizer.js");

// Load .env if dotenv is installed (graceful fallback if not installed yet)
try {
    require("dotenv").config();
} catch (_) {
    // Minimal built-in .env parser fallback so users can even configure .env without npm install
    const envPath = path.join(__dirname, ".env");
    if (fs.existsSync(envPath)) {
        const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith("#")) continue;
            const eq = trimmed.indexOf("=");
            if (eq === -1) continue;
            const key = trimmed.slice(0, eq).trim();
            const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
            if (!(key in process.env)) process.env[key] = val;
        }
    }
}

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "scenarios.json");
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

// Optional Supabase client initialization
let supabase = null;
let storageMode = "local-file";

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_KEY;

if (supabaseUrl && supabaseKey) {
    try {
        const { createClient } = require("@supabase/supabase-js");
        supabase = createClient(supabaseUrl, supabaseKey);
        storageMode = "supabase";
    } catch (err) {
        console.warn("[CloudWise] Supabase keys found, but @supabase/supabase-js is not installed. Using local JSON storage.");
    }
}

// Local JSON store helpers
function ensureLocalStore() {
    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DATA_FILE)) {
        fs.writeFileSync(DATA_FILE, "[]", "utf8");
    }
}

function readLocalScenarios() {
    ensureLocalStore();
    try {
        const raw = fs.readFileSync(DATA_FILE, "utf8");
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
        return [];
    }
}

function writeLocalScenarios(items) {
    ensureLocalStore();
    fs.writeFileSync(DATA_FILE, JSON.stringify(items, null, 2), "utf8");
}

// Calculation helper powered by shared public/optimizer.js
function computeSummary(input) {
    const result = optimizer.analyze({
        users: input.users,
        storage: input.storage,
        transfer: input.transfer,
        traffic: input.traffic,
        os: input.os_control,
        campus: input.on_campus,
        strategy: input.scaling_strategy,
        target: input.target_utilization
    });
    if (result.error) {
        throw new Error(result.error);
    }
    return {
        instance_type: result.recommendation.instance.name,
        peak_traffic: result.metrics.peakTraffic,
        cheapest_option: result.recommendation.cheapestOption,
        cheapest_cost: Number(result.recommendation.cheapestCost.toFixed(2)),
        monthly_saving: Number(result.activeSimulation.monthlySaving.toFixed(2)),
        breach_hours: result.activeSimulation.breachHours
    };
}

// Validation helper
function validateScenarioPayload(body) {
    if (!body || typeof body !== "object") {
        return { error: "Request body must be a JSON object." };
    }

    const name = String(body.name || "").trim();
    if (!name || name.length > 120) {
        return { error: "Scenario name is required (1–120 characters)." };
    }

    const validation = optimizer.validateInput(body);
    if (validation.error) return { error: validation.error };
    const v = validation.data;

    const service_model = String(body.service_model || (v.os ? "IaaS" : "PaaS"));
    const deployment_model = String(body.deployment_model || (v.campus ? "Private Cloud" : "Public Cloud"));

    const clean = {
        name,
        users: v.users,
        storage: v.storage,
        transfer: v.transfer,
        traffic: v.traffic,
        os_control: v.os,
        on_campus: v.campus,
        scaling_strategy: v.strategy,
        service_model,
        deployment_model
    };

    const summary = computeSummary({ ...clean, target_utilization: v.target });
    return { data: { ...clean, ...summary } };
}

// Storage adapter methods
async function listScenarios() {
    if (storageMode === "supabase" && supabase) {
        const { data, error } = await supabase
            .from("scenarios")
            .select("*")
            .order("created_at", { ascending: false });
        if (error) throw error;
        return data || [];
    }
    return readLocalScenarios().sort(
        (a, b) => new Date(b.created_at) - new Date(a.created_at)
    );
}

async function getScenarioById(id) {
    if (storageMode === "supabase" && supabase) {
        const { data, error } = await supabase
            .from("scenarios")
            .select("*")
            .eq("id", id)
            .maybeSingle();
        if (error) throw error;
        return data;
    }
    return readLocalScenarios().find(item => String(item.id) === String(id)) || null;
}

async function createScenario(payload) {
    if (storageMode === "supabase" && supabase) {
        const { data, error } = await supabase
            .from("scenarios")
            .insert([payload])
            .select()
            .single();
        if (error) throw error;
        return data;
    }
    const items = readLocalScenarios();
    const record = {
        id: crypto.randomUUID(),
        ...payload,
        created_at: new Date().toISOString()
    };
    items.unshift(record);
    writeLocalScenarios(items);
    return record;
}

async function deleteScenarioById(id) {
    if (storageMode === "supabase" && supabase) {
        const { error, count } = await supabase
            .from("scenarios")
            .delete({ count: "exact" })
            .eq("id", id);
        if (error) throw error;
        return (count ?? 0) > 0;
    }
    const items = readLocalScenarios();
    const next = items.filter(item => String(item.id) !== String(id));
    if (next.length === items.length) return false;
    writeLocalScenarios(next);
    return true;
}

// Built-in demo scenarios for one-click hackathon pitch setup
const DEMO_SCENARIOS = [
    {
        name: "College ERP Portal",
        users: 1200,
        storage: 250,
        transfer: 120,
        traffic: [20, 15, 10, 8, 12, 25, 50, 90, 120, 150, 180, 200, 220, 190, 160, 140, 180, 220, 250, 200, 150, 100, 60, 30],
        os_control: false,
        on_campus: true,
        scaling_strategy: "reactive"
    },
    {
        name: "Campus Food Delivery",
        users: 3500,
        storage: 400,
        transfer: 350,
        traffic: [10, 8, 5, 5, 8, 15, 30, 50, 70, 100, 120, 150, 180, 160, 120, 100, 130, 180, 240, 300, 280, 200, 100, 40],
        os_control: false,
        on_campus: false,
        scaling_strategy: "predictive"
    },
    {
        name: "Exam Results Spike",
        users: 8000,
        storage: 150,
        transfer: 900,
        traffic: [15, 12, 10, 10, 15, 20, 40, 80, 160, 520, 680, 590, 420, 310, 240, 180, 140, 110, 90, 70, 55, 40, 25, 20],
        os_control: true,
        on_campus: false,
        scaling_strategy: "predictive"
    }
];

// HTTP utility helpers
const MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8"
};

function setCorsHeaders(res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function sendJson(res, statusCode, data) {
    setCorsHeaders(res);
    res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(data));
}

function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on("data", chunk => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                reject(new Error("PAYLOAD_TOO_LARGE"));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on("end", () => {
            if (chunks.length === 0) return resolve({});
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
            } catch (_) {
                reject(new Error("INVALID_JSON"));
            }
        });
        req.on("error", reject);
    });
}

function serveStaticFile(req, res, pathname) {
    let safePath = pathname === "/" ? "/index.html" : pathname;
    if (/^\/scenario\/[^/]+$/.test(pathname)) {
        safePath = "/scenario.html";
    }
    const resolved = path.resolve(PUBLIC_DIR, "." + safePath);

    // Prevent path traversal outside PUBLIC_DIR
    if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Forbidden");
        return;
    }

    fs.readFile(resolved, (err, content) => {
        if (err) {
            res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Not Found");
            return;
        }
        const ext = path.extname(resolved).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
        res.end(content);
    });
}

// Main request router
const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, `http://${req.headers.host || `localhost:${PORT}`}`);
    const pathname = reqUrl.pathname;
    const method = req.method;

    if (method === "OPTIONS") {
        setCorsHeaders(res);
        res.writeHead(204);
        res.end();
        return;
    }

    try {
        // Health check
        if (pathname === "/health" && method === "GET") {
            const scenarios = await listScenarios();
            return sendJson(res, 200, {
                status: "ok",
                app: "CloudWise",
                storage: storageMode,
                scenarioCount: scenarios.length,
                timestamp: new Date().toISOString()
            });
        }

        // Full workload estimate API (mirrors client-side optimizer)
        if (pathname === "/api/estimate" && method === "POST") {
            const body = await readJsonBody(req);
            const result = optimizer.analyze(body);
            if (result.error) return sendJson(res, 400, { error: result.error });
            return sendJson(res, 200, {
                peakTraffic: result.metrics.peakTraffic,
                serviceModel: result.recommendation.serviceModel,
                deploymentModel: result.recommendation.deploymentModel,
                ...result
            });
        }

        // List all scenarios
        if (pathname === "/api/scenarios" && method === "GET") {
            const scenarios = await listScenarios();
            return sendJson(res, 200, { storage: storageMode, scenarios });
        }

        // Create scenario
        if (pathname === "/api/scenarios" && method === "POST") {
            const body = await readJsonBody(req);
            const { data, error } = validateScenarioPayload(body);
            if (error) return sendJson(res, 400, { error });

            const scenario = await createScenario(data);
            const origin = `${reqUrl.protocol}//${reqUrl.host}`;
            return sendJson(res, 201, {
                scenario,
                shareUrl: `${origin}/scenario.html?id=${encodeURIComponent(scenario.id)}`,
                apiUrl: `${origin}/api/scenarios/${encodeURIComponent(scenario.id)}`,
                storage: storageMode
            });
        }

        // Seed demo scenarios (skip duplicates by name)
        if (pathname === "/api/demo/seed" && method === "POST") {
            const existing = await listScenarios();
            const existingNames = new Set(existing.map(s => s.name.toLowerCase()));
            const created = [];

            for (const preset of DEMO_SCENARIOS) {
                if (existingNames.has(preset.name.toLowerCase())) continue;
                const { data } = validateScenarioPayload(preset);
                const saved = await createScenario(data);
                created.push(saved);
            }

            const all = await listScenarios();
            return sendJson(res, 200, {
                added: created.length,
                scenarios: all,
                storage: storageMode
            });
        }

        // Single scenario GET / DELETE
        const scenarioMatch = pathname.match(/^\/api\/scenarios\/([^/]+)$/);
        if (scenarioMatch) {
            const id = decodeURIComponent(scenarioMatch[1]);

            if (method === "GET") {
                const scenario = await getScenarioById(id);
                if (!scenario) return sendJson(res, 404, { error: "Scenario not found" });
                const analysis = optimizer.analyze({
                    users: scenario.users,
                    storage: scenario.storage,
                    transfer: scenario.transfer,
                    traffic: scenario.traffic,
                    os: scenario.os_control ?? (scenario.service_model === "IaaS"),
                    campus: scenario.on_campus ?? (scenario.deployment_model === "Private Cloud"),
                    strategy: scenario.scaling_strategy || "reactive"
                });
                return sendJson(res, 200, {
                    ...scenario,
                    analysis: analysis.error ? null : analysis
                });
            }

            if (method === "DELETE") {
                const deleted = await deleteScenarioById(id);
                if (!deleted) return sendJson(res, 404, { error: "Scenario not found" });
                return sendJson(res, 200, { deleted: true, id });
            }
        }

        // Static frontend files
        if (method === "GET" || method === "HEAD") {
            return serveStaticFile(req, res, pathname);
        }

        return sendJson(res, 404, { error: "Route not found" });
    } catch (err) {
        if (err.message === "INVALID_JSON") {
            return sendJson(res, 400, { error: "Invalid JSON payload." });
        }
        if (err.message === "PAYLOAD_TOO_LARGE") {
            return sendJson(res, 413, { error: "Payload too large (max 1 MB)." });
        }
        console.error("[CloudWise] Server error:", err);
        return sendJson(res, 500, { error: err.message || "Internal server error" });
    }
});

server.listen(PORT, () => {
    console.log("========================================");
    console.log(`  CloudWise running at http://localhost:${PORT}`);
    console.log(`  Storage mode: ${storageMode === "supabase" ? "Supabase Postgres" : "Local JSON (data/scenarios.json)"}`);
    console.log("========================================");
});
