// ===== Configuration =====
const API_URL = "/v1/chat/completions";
const MODEL_NAME = "gemma-4-e4b-it:2";
const MAX_TOKENS = 2048;
const TEMPERATURE = 0.4;

const SYSTEM_PROMPT = `You are an expert BI analyst. Analyze this dashboard/chart image and provide:
1. A concise insight narrative (3-4 sentences)
2. Key trends and anomalies as bullet points
3. 3 follow-up SQL queries an analyst would run next, relevant to what you see in the chart.
Format your response in clearly labelled sections.`;

// ===== DOM Elements =====
const dropZone = document.getElementById("drop-zone");
const fileInput = document.getElementById("file-input");
const previewContainer = document.getElementById("preview-container");
const imagePreview = document.getElementById("image-preview");
const clearBtn = document.getElementById("clear-btn");
const analyzeBtn = document.getElementById("analyze-btn");
const loadingOverlay = document.getElementById("loading-overlay");
const errorBanner = document.getElementById("error-banner");
const errorMessage = document.getElementById("error-message");
const errorClose = document.getElementById("error-close");
const responseTimeEl = document.getElementById("response-time");
const timeValue = document.getElementById("time-value");
const narrativeContent = document.getElementById("narrative-content");
const trendsContent = document.getElementById("trends-content");
const sqlContent = document.getElementById("sql-content");

// ===== State =====
let currentBase64 = null;

// ===== File Handling =====
dropZone.addEventListener("click", () => fileInput.click());

dropZone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropZone.classList.add("drag-over");
});

dropZone.addEventListener("dragleave", () => {
    dropZone.classList.remove("drag-over");
});

dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("drag-over");
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith("image/")) {
        handleFile(file);
    }
});

fileInput.addEventListener("change", () => {
    if (fileInput.files[0]) {
        handleFile(fileInput.files[0]);
    }
});

clearBtn.addEventListener("click", () => {
    resetUpload();
});

function handleFile(file) {
    const reader = new FileReader();
    reader.onload = (e) => {
        const dataUrl = e.target.result;
        imagePreview.src = dataUrl;
        // Extract base64 portion (remove data:image/...;base64, prefix)
        currentBase64 = dataUrl.split(",")[1];
        dropZone.classList.add("hidden");
        previewContainer.classList.remove("hidden");
        analyzeBtn.disabled = false;
    };
    reader.readAsDataURL(file);
}

function resetUpload() {
    currentBase64 = null;
    imagePreview.src = "";
    fileInput.value = "";
    previewContainer.classList.add("hidden");
    dropZone.classList.remove("hidden");
    analyzeBtn.disabled = true;
    responseTimeEl.classList.add("hidden");
}

// ===== Error Handling =====
function showError(msg) {
    errorMessage.textContent = msg;
    errorBanner.classList.remove("hidden");
}

function hideError() {
    errorBanner.classList.add("hidden");
}

errorClose.addEventListener("click", hideError);

// ===== Analysis =====
analyzeBtn.addEventListener("click", () => {
    if (!currentBase64) return;
    runAnalysis();
});

async function runAnalysis() {
    hideError();
    loadingOverlay.classList.remove("hidden");
    analyzeBtn.disabled = true;
    responseTimeEl.classList.add("hidden");

    const startTime = performance.now();

    // Detect MIME type from the data URL
    const mimeMatch = imagePreview.src.match(/^data:(image\/\w+);/);
    const mimeType = mimeMatch ? mimeMatch[1] : "image/png";

    const payload = {
        model: MODEL_NAME,
        messages: [
            {
                role: "user",
                content: [
                    {
                        type: "text",
                        text: SYSTEM_PROMPT,
                    },
                    {
                        type: "image_url",
                        image_url: {
                            url: `data:${mimeType};base64,${currentBase64}`,
                        },
                    },
                ],
            },
        ],
        max_tokens: MAX_TOKENS,
        temperature: TEMPERATURE,
        stream: false,
    };

    try {
        const response = await fetch(API_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });

        if (!response.ok) {
            const errBody = await response.text();
            throw new Error(`LM Studio returned ${response.status}: ${errBody}`);
        }

        const data = await response.json();
        const elapsed = Math.round(performance.now() - startTime);

        const text =
            data.choices?.[0]?.message?.content ?? "No response received.";

        populatePanels(text);

        timeValue.textContent = elapsed.toLocaleString();
        responseTimeEl.classList.remove("hidden");
    } catch (err) {
        if (
            err.message.includes("Failed to fetch") ||
            err.message.includes("NetworkError")
        ) {
            showError(
                "Cannot reach LM Studio. Make sure it is running at " +
                    API_URL +
                    " with the model loaded."
            );
        } else {
            showError(err.message);
        }
    } finally {
        loadingOverlay.classList.add("hidden");
        analyzeBtn.disabled = false;
    }
}

// ===== Response Parsing =====
function populatePanels(raw) {
    const { narrative, trends, sql } = parseResponse(raw);

    // Narrative
    narrativeContent.innerHTML = narrative
        ? `<p>${escapeHtml(narrative)}</p>`
        : `<p class="placeholder-text">No narrative found in response.</p>`;

    // Trends
    if (trends.length > 0) {
        trendsContent.innerHTML =
            "<ul>" +
            trends.map((t) => `<li>${escapeHtml(t)}</li>`).join("") +
            "</ul>";
    } else {
        trendsContent.innerHTML = `<p class="placeholder-text">No trends found in response.</p>`;
    }

    // SQL
    if (sql.length > 0) {
        sqlContent.innerHTML = sql
            .map((q) => `<div class="sql-block">${highlightSQL(q)}</div>`)
            .join("");
    } else {
        sqlContent.innerHTML = `<p class="placeholder-text">No SQL queries found in response.</p>`;
    }
}

function parseResponse(raw) {
    let narrative = "";
    let trends = [];
    let sql = [];

    // Try to split into sections by common headers
    const sections = raw.split(
        /(?:^|\n)#+\s*|(?:^|\n)\*\*|(?:^|\n)(?:\d+[\.\)]\s*)/
    );

    // Heuristic: find sections by keywords
    const lines = raw.split("\n");
    let currentSection = "";
    let narrativeLines = [];
    let trendLines = [];
    let sqlLines = [];
    let inSqlBlock = false;
    let currentSqlBlock = [];

    for (const line of lines) {
        const lower = line.toLowerCase();

        // Detect section headers
        if (
            lower.includes("insight narrative") ||
            lower.includes("narrative") ||
            (lower.includes("insight") && lower.includes("summary"))
        ) {
            currentSection = "narrative";
            continue;
        }
        if (
            lower.includes("key trends") ||
            lower.includes("trends and anomalies") ||
            lower.includes("anomalies")
        ) {
            currentSection = "trends";
            continue;
        }
        if (
            lower.includes("follow-up sql") ||
            lower.includes("sql queries") ||
            lower.includes("suggested sql") ||
            lower.includes("follow up sql")
        ) {
            currentSection = "sql";
            continue;
        }

        // Track SQL code blocks
        if (line.trim().startsWith("```")) {
            if (inSqlBlock) {
                // End of block
                if (currentSqlBlock.length > 0) {
                    sqlLines.push(currentSqlBlock.join("\n"));
                    currentSqlBlock = [];
                }
                inSqlBlock = false;
            } else {
                inSqlBlock = true;
            }
            continue;
        }

        if (inSqlBlock) {
            currentSqlBlock.push(line);
            continue;
        }

        const trimmed = line.trim();
        if (!trimmed) continue;

        switch (currentSection) {
            case "narrative":
                // Skip markdown formatting chars
                narrativeLines.push(trimmed.replace(/^\*\*.*?\*\*\s*:?\s*/, ""));
                break;
            case "trends":
                // Collect bullet points
                if (/^[-*•▸]\s*/.test(trimmed) || /^\d+[\.\)]\s*/.test(trimmed)) {
                    trendLines.push(
                        trimmed.replace(/^[-*•▸]\s*/, "").replace(/^\d+[\.\)]\s*/, "")
                    );
                } else if (trimmed.length > 10) {
                    trendLines.push(trimmed);
                }
                break;
            case "sql":
                // Collect SQL outside of code blocks too
                if (
                    trimmed.toUpperCase().startsWith("SELECT") ||
                    trimmed.toUpperCase().startsWith("WITH") ||
                    trimmed.toUpperCase().startsWith("INSERT") ||
                    trimmed.toUpperCase().startsWith("UPDATE") ||
                    trimmed.toUpperCase().startsWith("CREATE")
                ) {
                    // Start accumulating a new SQL statement
                    if (currentSqlBlock.length > 0) {
                        sqlLines.push(currentSqlBlock.join("\n"));
                    }
                    currentSqlBlock = [line];
                } else if (currentSqlBlock.length > 0) {
                    currentSqlBlock.push(line);
                }
                break;
        }
    }

    // Flush any remaining SQL block
    if (currentSqlBlock.length > 0) {
        sqlLines.push(currentSqlBlock.join("\n"));
    }

    narrative = narrativeLines.join(" ").trim();
    trends = trendLines.filter((t) => t.length > 0);
    sql = sqlLines.filter((s) => s.trim().length > 0);

    // Fallback: if parsing found nothing, dump raw text into narrative
    if (!narrative && trends.length === 0 && sql.length === 0) {
        narrative = raw.trim();
    }

    return { narrative, trends, sql };
}

// ===== SQL Syntax Highlighting =====
function highlightSQL(code) {
    let escaped = escapeHtml(code);

    // Keywords
    const keywords = [
        "SELECT", "FROM", "WHERE", "JOIN", "LEFT", "RIGHT", "INNER", "OUTER",
        "FULL", "ON", "AND", "OR", "NOT", "IN", "BETWEEN", "LIKE", "IS",
        "NULL", "AS", "ORDER", "BY", "GROUP", "HAVING", "LIMIT", "OFFSET",
        "UNION", "ALL", "INSERT", "INTO", "VALUES", "UPDATE", "SET",
        "DELETE", "CREATE", "TABLE", "INDEX", "ALTER", "DROP", "WITH",
        "CASE", "WHEN", "THEN", "ELSE", "END", "DISTINCT", "TOP", "DESC",
        "ASC", "OVER", "PARTITION", "EXISTS", "CAST", "COALESCE", "ISNULL",
    ];

    // Functions
    const functions = [
        "COUNT", "SUM", "AVG", "MIN", "MAX", "ROUND", "COALESCE",
        "DATE_TRUNC", "DATE_DIFF", "DATEDIFF", "DATEADD", "NOW",
        "CURRENT_DATE", "EXTRACT", "LAG", "LEAD", "ROW_NUMBER",
        "RANK", "DENSE_RANK", "NTILE", "PERCENTILE_CONT",
        "STRING_AGG", "CONCAT", "UPPER", "LOWER", "TRIM",
        "SUBSTRING", "LENGTH", "REPLACE", "ABS", "CEIL", "FLOOR",
    ];

    // Comments (-- single line)
    escaped = escaped.replace(
        /(--.*?)$/gm,
        '<span class="sql-comment">$1</span>'
    );

    // Strings
    escaped = escaped.replace(
        /&#39;(.*?)&#39;/g,
        '<span class="sql-string">&#39;$1&#39;</span>'
    );

    // Numbers
    escaped = escaped.replace(
        /\b(\d+(?:\.\d+)?)\b/g,
        '<span class="sql-number">$1</span>'
    );

    // Keywords (word boundary match, case-insensitive)
    for (const kw of keywords) {
        const re = new RegExp(`\\b(${kw})\\b`, "gi");
        escaped = escaped.replace(
            re,
            '<span class="sql-keyword">$1</span>'
        );
    }

    // Functions
    for (const fn of functions) {
        const re = new RegExp(`\\b(${fn})\\s*(?=\\()`, "gi");
        escaped = escaped.replace(
            re,
            '<span class="sql-function">$1</span>'
        );
    }

    // Operators
    escaped = escaped.replace(
        /([<>=!]+)/g,
        '<span class="sql-operator">$1</span>'
    );

    return escaped;
}

// ===== Utilities =====
function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
}
