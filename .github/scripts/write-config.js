// Writes site/config.js from the API_URL secret, after checking that the relay answers there.
const { writeFileSync } = require("node:fs");

function fail(message) {
  console.log(`::error::${message}`);
  process.exit(1);
}

async function main() {
  // Accepts an address pasted with quotes, without https://, or with a path.
  const raw = (process.env.API_URL ?? "").trim().replace(/^["']+|["']+$/g, "");
  if (!raw) fail("The API_URL repository secret is missing.");
  let origin;
  try {
    origin = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).origin;
  } catch {
    fail("The API_URL repository secret is not a valid address.");
  }

  let games;
  for (let attempt = 0; attempt < 4 && !games; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 3000));
    try {
      const response = await fetch(`${origin}/state`, { signal: AbortSignal.timeout(8000) });
      games = (await response.json()).games;
    } catch { /* try again */ }
  }
  if (!Array.isArray(games)) {
    fail("The relay does not answer at API_URL. Check the address, and the database secrets in Bunny.");
  }
  writeFileSync("site/config.js", `export const API_URL = ${JSON.stringify(origin)};\n`);
  console.log("The relay answers; config.js is ready.");
}

main();
