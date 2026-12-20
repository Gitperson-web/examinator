// Address of the AI relay (worker/ folder, deployed to Cloudflare). It holds the Groq key;
// this address is public and safe to commit. On localhost the app can use a relay on port 8787 (npx wrangler dev).
const DEPLOYED_RELAY = "https://examinator-ai.lohitaksha-business.workers.dev";
const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).has("localrelay");
export const RELAY_URL = local ? "http://localhost:8787" : DEPLOYED_RELAY;
