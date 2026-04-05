const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = 3000;
const LM_STUDIO_URL = "http://localhost:1234";

const MIME_TYPES = {
    ".html": "text/html",
    ".css": "text/css",
    ".js": "application/javascript",
    ".json": "application/json",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".svg": "image/svg+xml",
};

const server = http.createServer((req, res) => {
    // Proxy API requests to LM Studio
    if (req.url.startsWith("/v1/")) {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
            const options = {
                hostname: "localhost",
                port: 1234,
                path: req.url,
                method: req.method,
                headers: {
                    "Content-Type": "application/json",
                    "Content-Length": Buffer.byteLength(body),
                },
            };

            const proxy = http.request(options, (proxyRes) => {
                res.writeHead(proxyRes.statusCode, proxyRes.headers);
                proxyRes.pipe(res);
            });

            proxy.on("error", () => {
                res.writeHead(502, { "Content-Type": "application/json" });
                res.end(JSON.stringify({ error: "Cannot reach LM Studio at " + LM_STUDIO_URL }));
            });

            proxy.write(body);
            proxy.end();
        });
        return;
    }

    // Serve static files
    let filePath = req.url === "/" ? "/index.html" : req.url;
    filePath = path.join(__dirname, filePath);

    const ext = path.extname(filePath);
    const contentType = MIME_TYPES[ext] || "application/octet-stream";

    fs.readFile(filePath, (err, data) => {
        if (err) {
            res.writeHead(404);
            res.end("Not found");
            return;
        }
        res.writeHead(200, { "Content-Type": contentType });
        res.end(data);
    });
});

server.listen(PORT, () => {
    console.log(`Offline BI Analyst running at http://localhost:${PORT}`);
    console.log(`Proxying API requests to ${LM_STUDIO_URL}`);
});
