import { readFileSync } from 'node:fs';
import { fileURLToPath } from "node:url";

const envPath = fileURLToPath(new URL('../.env', import.meta.url));

function loadEnv() {
    if (typeof process.loadEnvFile === "function") {
        process.loadEnvFile(envPath);
        return;
    }

    const content = readFileSync(envPath, 'utf8');

    for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();

        if (!trimmed || trimmed.startsWith("#")) {
            continue;
        }

        const separator = trimmed.indexOf("=");

        if (separator === -1) {
            continue;
        }

        const key = trimmed.slice(0, separator).trim().replace(/^export\s+/, "");
        let value = trimmed.slice(separator + 1).trim();

        if ((value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
        } else {
            value = value.split("#", 1)[0].trim();
        }

        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

        if (process.env[key] === undefined) {
            process.env[key] = value;
        }
    }
}

try {
    loadEnv();
} catch {
    console.error("Failed to load .env file.");
    process.exit(1);
}

const TIMEOUT_MS = 30000;
const MAX_ERROR_LENGTH = 180;

function redactSecrets(text) {
    const secretNames = [
        "GEMINI_API_KEY",
        "GROQ_API_KEY",
        "DUFFEL_ACCESS_TOKEN",
        "LITEAPI_API_KEY",
        "GEOAPIFY_API_KEY",
        "UPSTASH_REDIS_REST_TOKEN"
    ];

    const variants = new Set();

    for (const name of secretNames) {
        const secret = process.env[name];

        if (secret) {
            variants.add(secret);
            variants.add(encodeURIComponent(secret));
            variants.add(new URLSearchParams({ key: secret }).toString().slice(4));
            variants.add(JSON.stringify(secret).slice(1, -1));
        }
    }

    if (variants.size === 0) return String(text);

    const pattern = [...variants]
        .sort((a, b) => b.length - a.length)
        .map(value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("|");

    return String(text).replace(new RegExp(pattern, "g"), "[REDACTED]");
}

function missingEnv(name, keys) {
    const missing = keys.filter(
        key => !process.env[key]?.trim()
    );

    if (missing.length === 0) {
        return null;
    }

    return {
        service: name,
        status: "FAIL",
        http: "-",
        latency: 0,
        error: `Missing environment variables: ${missing.join(", ")}`
    };
}

const validators = {
    "Gemini": data =>
        data?.candidates?.some(candidate =>
            candidate?.content?.parts?.some(part =>
                typeof part.text === "string" &&
                part.text.trim().length > 0
            )
        ),

    "Groq": data =>
        typeof data?.choices?.[0]?.message?.content === "string" &&
        data.choices[0].message.content.trim().length > 0,

    "Duffel Sandbox": data =>
        typeof data?.data?.id === "string" &&
        data?.data?.live_mode === false,

    "LiteAPI Sandbox": data =>
        Array.isArray(data?.data),

    "Geoapify": data =>
        Array.isArray(data?.features),

    "Open-Meteo": data =>
        Array.isArray(data?.daily?.temperature_2m_max) &&
        data.daily.temperature_2m_max.length === 3,

    "Upstash Redis": data =>
        data?.result === "PONG"
};

async function checkApi(name, url, options = {}) {
    const start = performance.now();
    let status = null;

    try {
        if (new URL(url).protocol !== "https:") {
            throw new Error("HTTPS required");
        }

        const response = await fetch(url, {
            ...options,
            signal: AbortSignal.timeout(TIMEOUT_MS),
            redirect: "error"
        });

        status = response.status;

        const body = await response.text();

        let passed = response.ok;
        let errorMessage = "";

        if (!response.ok) {
            errorMessage = body || `HTTP ${status}`;
        } else {
            const validator = validators[name];

            if (validator) {
                try {
                    const data = JSON.parse(body);

                    if (!validator(data)) {
                        passed = false;
                        errorMessage =
                            `Unexpected response: ${body}`;
                    }
                } catch {
                    passed = false;
                    errorMessage =
                        `Invalid JSON response: ${body}`;
                }
            }
        }

        return {
            service: name,
            status: passed ? "PASS" : "FAIL",
            http: status,
            latency: Math.round(performance.now() - start),
            error: redactSecrets(errorMessage)
                .replace(/[\x00-\x1F\x7F-\x9F]/g, " ")
                .slice(0, MAX_ERROR_LENGTH)
        };

    } catch (error) {
        return {
            service: name,
            status: "FAIL",
            http: status ?? "-",
            latency: Math.round(performance.now() - start),
            error: error?.name === "TimeoutError"
                ? "Request timed out"
                : "Request failed"
        };
    }
}

async function checkGemini() {
    const name = "Gemini";

    const missing = missingEnv(name, [
        "GEMINI_API_KEY",
        "GEMINI_MODEL"
    ]);

    if (missing) {
        return missing;
    }

    const model = process.env.GEMINI_MODEL.trim().replace(/^models\//, "");
    const apiKey = process.env.GEMINI_API_KEY;

    const url =
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent` +
        `?key=${encodeURIComponent(apiKey)}`;

    return checkApi(name, url, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            contents: [
                {
                    parts: [
                        { text: "Say ok" }
                    ]
                }
            ]
        })
    });
}

async function checkGroq() {
    const name = "Groq";

    const missing = missingEnv(name, [
        "GROQ_API_KEY",
        "GROQ_BASE_URL",
        "GROQ_MODEL"
    ]);

    if (missing) {
        return missing;
    }

    const baseUrl = process.env.GROQ_BASE_URL.replace(/\/+$/, "");

    return checkApi(name, `${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${process.env.GROQ_API_KEY}`
        },
        body: JSON.stringify({
            model: process.env.GROQ_MODEL,
            messages: [
                {
                    role: "user",
                    content: "Say ok"
                }
            ],
            max_completion_tokens: 32
        })
    });
}

async function checkDuffel() {
    const name = "Duffel Sandbox";

    const missing = missingEnv(name, [
        "DUFFEL_ACCESS_TOKEN"
    ]);

    if (missing) {
        return missing;
    }

    const token = process.env.DUFFEL_ACCESS_TOKEN;

    if (!token.startsWith("duffel_test_")) {
        return {
            service: name,
            status: "FAIL",
            http: "-",
            latency: 0,
            error: "A sandbox access token is required"
        };
    }

    const departure = new Date();
    departure.setUTCDate(departure.getUTCDate() + 30);

    const departureDate = departure.toISOString().split("T")[0];

    return checkApi(
        name,
        "https://api.duffel.com/air/offer_requests?supplier_timeout=20000",
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json",
                "Duffel-Version": "v2",
                "Authorization": `Bearer ${token}`
            },
            body: JSON.stringify({
                data: {
                    slices: [
                        {
                            origin: "LHR",
                            destination: "LIS",
                            departure_date: departureDate
                        }
                    ],
                    passengers: [
                        {
                            type: "adult"
                        }
                    ],
                    cabin_class: "economy"
                }
            })
        }
    );
}

async function checkLiteApi() {
    const name = "LiteAPI Sandbox";

    const missing = missingEnv(name, [
        "LITEAPI_API_KEY"
    ]);

    if (missing) {
        return missing;
    }

    const apiKey = process.env.LITEAPI_API_KEY;

    if (!apiKey.startsWith("sand_")) {
        return {
            service: name,
            status: "FAIL",
            http: "-",
            latency: 0,
            error: "A sandbox API key is required"
        };
    }

    return checkApi(
        name,
        "https://api.liteapi.travel/v3.0/data/countries",
        {
            method: "GET",
            headers: {
                "Accept": "application/json",
                "X-API-Key": apiKey
            }
        }
    );
}

async function checkGeoapify() {
    const name = "Geoapify";

    const missing = missingEnv(name, [
        "GEOAPIFY_API_KEY"
    ]);

    if (missing) {
        return missing;
    }

    const params = new URLSearchParams({
        categories: "tourism.sights",
        filter: "circle:-9.1393,38.7223,3000",
        limit: "1",
        apiKey: process.env.GEOAPIFY_API_KEY
    });

    return checkApi(
        name,
        `https://api.geoapify.com/v2/places?${params}`,
        {
            method: "GET"
        }
    );
}

async function checkOpenMeteo() {
    const params = new URLSearchParams({
        latitude: "38.72",
        longitude: "-9.14",
        daily: "temperature_2m_max",
        timezone: "auto",
        forecast_days: "3"
    });

    return checkApi(
        "Open-Meteo",
        `https://api.open-meteo.com/v1/forecast?${params}`,
        {
            method: "GET"
        }
    );
}

async function checkUpstash() {
    const name = "Upstash Redis";

    const missing = missingEnv(name, [
        "UPSTASH_REDIS_REST_URL",
        "UPSTASH_REDIS_REST_TOKEN"
    ]);

    if (missing) {
        return missing;
    }

    const baseUrl = process.env.UPSTASH_REDIS_REST_URL
        .replace(/\/+$/, "");

    return checkApi(
        name,
        `${baseUrl}/ping`,
        {
            method: "GET",
            headers: {
                "Authorization":
                    `Bearer ${process.env.UPSTASH_REDIS_REST_TOKEN}`
            }
        }
    );
}

async function main() {
    console.log("\nAPI Health Check\n");

    const start = performance.now();

    const checks = [
        ["Gemini", checkGemini],
        ["Groq", checkGroq],
        ["Duffel Sandbox", checkDuffel],
        ["LiteAPI Sandbox", checkLiteApi],
        ["Geoapify", checkGeoapify],
        ["Open-Meteo", checkOpenMeteo],
        ["Upstash Redis", checkUpstash]
    ];

    const results = await Promise.all(
        checks.map(async ([name, check]) => {
            const started = performance.now();

            try {
                return await check();
            } catch {
                return {
                    service: name,
                    status: "FAIL",
                    http: "-",
                    latency: Math.round(performance.now() - started),
                    error: "Unexpected check failure"
                };
            }
        })
    );

    console.table(results);

    const passed = results.filter(
        result => result.status === "PASS"
    ).length;

    const failed = results.length - passed;
    const duration = Math.round(performance.now() - start);

    console.log(`\nPassed: ${passed}/${results.length}`);
    console.log(`Failed: ${failed}`);
    console.log(`Total duration: ${duration} ms`);

    process.exitCode = failed > 0 ? 1 : 0;
}

main().catch(() => {
    console.error("Unexpected health-check failure.");
    process.exitCode = 1;
});