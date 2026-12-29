// Tiny service for the tests. MODE decides how this version behaves.
const http = require("node:http");
const mode = process.env.MODE;
console.log(`starting ${process.env.VERSION} with token ${process.env.TOKEN}`);
if (mode === "crash") throw new Error("deliberate crash at startup");
const server = http.createServer((req, res) => {
  const healthy = !(req.url === "/health" && mode === "unhealthy");
  setTimeout(() => {
    res.writeHead(healthy ? 200 : 500);
    res.end(`${process.env.VERSION} ${process.env.TOKEN || "-"}\n`);
  }, 50);
});
server.listen(process.env.PORT, "0.0.0.0");
process.on("SIGTERM", () => server.close(() => process.exit(0)));
