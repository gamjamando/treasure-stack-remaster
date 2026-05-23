const JSONBIN_API_ROOT = "https://api.jsonbin.io/v3/b";
const MAX_RANKINGS = 10;

function sendJson(res, statusCode, payload) {
    res.statusCode = statusCode;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.end(JSON.stringify(payload));
}

function sanitizeName(value) {
    const cleaned = Array.from(String(value || "AAA").trim().toUpperCase())
        .filter((char) => /[A-Z0-9]/.test(char) || /\p{Script=Hangul}/u.test(char))
        .join("")
        .slice(0, 3);

    return cleaned || "AAA";
}

function sanitizeMode(value) {
    return value === "CHALLENGE" ? "CHALLENGE" : "CLASSIC";
}

function normalizeRanking(row) {
    return {
        name: sanitizeName(row && row.name),
        score: Math.max(0, Math.floor(Number(row && row.score) || 0)),
        mode: sanitizeMode(row && row.mode),
        updatedAt: row && row.updatedAt ? String(row.updatedAt) : new Date(0).toISOString()
    };
}

function sortAndDedupe(rankings) {
    const byName = new Map();

    rankings.map(normalizeRanking).forEach((entry) => {
        const previous = byName.get(entry.name);

        if (!previous || entry.score > previous.score || (entry.score === previous.score && entry.updatedAt > previous.updatedAt)) {
            byName.set(entry.name, entry);
        }
    });

    return Array.from(byName.values())
        .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
        .slice(0, MAX_RANKINGS);
}

async function readBody(req) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

async function readRankings(binId, masterKey) {
    const response = await fetch(`${JSONBIN_API_ROOT}/${binId}`, {
        method: "GET",
        headers: { "X-Master-Key": masterKey }
    });

    if (!response.ok) {
        throw new Error(`JSONBin read failed: ${response.status}`);
    }

    const data = await response.json();
    const record = data.record || data;
    return Array.isArray(record.rankings) ? sortAndDedupe(record.rankings) : [];
}

async function writeRankings(binId, masterKey, rankings) {
    const response = await fetch(`${JSONBIN_API_ROOT}/${binId}`, {
        method: "PUT",
        headers: {
            "Content-Type": "application/json",
            "X-Master-Key": masterKey
        },
        body: JSON.stringify({ rankings })
    });

    if (!response.ok) {
        throw new Error(`JSONBin write failed: ${response.status}`);
    }
}

module.exports = async function rankingsHandler(req, res) {
    if (req.method === "OPTIONS") {
        sendJson(res, 204, {});
        return;
    }

    const binId = process.env.JSONBIN_BIN_ID;
    const masterKey = process.env.JSONBIN_MASTER_KEY;

    if (!binId || !masterKey) {
        sendJson(res, 500, {
            ok: false,
            message: "Ranking server is missing JSONBIN_BIN_ID or JSONBIN_MASTER_KEY."
        });
        return;
    }

    try {
        if (req.method === "GET") {
            const rankings = await readRankings(binId, masterKey);
            sendJson(res, 200, { ok: true, rankings });
            return;
        }

        if (req.method === "POST") {
            const body = await readBody(req);
            const nextEntry = normalizeRanking({
                name: body.name,
                score: body.score,
                mode: body.mode,
                updatedAt: new Date().toISOString()
            });

            const rankings = sortAndDedupe([...(await readRankings(binId, masterKey)), nextEntry]);
            await writeRankings(binId, masterKey, rankings);

            sendJson(res, 200, { ok: true, rankings });
            return;
        }

        sendJson(res, 405, { ok: false, message: "Method not allowed." });
    } catch (error) {
        sendJson(res, 500, {
            ok: false,
            message: error instanceof Error ? error.message : "Ranking server failed."
        });
    }
};
