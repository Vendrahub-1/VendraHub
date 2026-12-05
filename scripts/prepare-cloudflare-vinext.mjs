import { readFileSync, writeFileSync } from "node:fs";

// Keep the generated admin service binding aligned with the existing production Worker.
const configPath = "cloudflare.config.ts";
const workerName = process.env.CF_WORKER_NAME;

if (!workerName || !["vendrahub", "vendrahub-customer"].includes(workerName)) {
  throw new Error("CF_WORKER_NAME must identify the intended VendraHub Worker.");
}

let config = readFileSync(configPath, "utf8");

function ensureOnce(source, pattern, replacement, label) {
  if (source.includes(replacement)) return source;
  if (!pattern.test(source)) {
    throw new Error(`Unexpected vinext config: missing ${label}; refusing to deploy with incomplete bindings.`);
  }
  return source.replace(pattern, (match) => `${match}\n    ${replacement}`);
}

config = ensureOnce(
  config,
  /ASSETS:\s*bindings\.assets\(\),?/,
  'IMAGES: bindings.images(),',
  "ASSETS binding",
);

if (workerName === "vendrahub-customer") {
  config = ensureOnce(
    config,
    /IMAGES:\s*bindings\.images\(\),?/,
    'SHOPIFY_STORE_URI_DOMAIN: bindings.text("vendrahub.myshopify.com"),',
    "Images binding",
  );
}

if (!config.includes("WORKER_SELF_REFERENCE:")) {
  config = config.replace(
    /IMAGES:\s*bindings\.images\(\),?/,
    (match) => `${match}\n      WORKER_SELF_REFERENCE: bindings.worker({ worker: "vendrahub" }),`,
  );
  if (!config.includes("WORKER_SELF_REFERENCE:")) {
    throw new Error("Unexpected vinext config: unable to add the VendraHub service binding.");
  }
}

// Match the existing production service binding environment so Wrangler does not
// interpret this as a destructive remote-configuration change.
const serviceBindingWithOptionalEnvironment = /WORKER_SELF_REFERENCE:\s*bindings\.worker\(\{\s*worker:\s*"vendrahub"(?:\s*,\s*environment:\s*"production")?\s*\}\)/;
if (!serviceBindingWithOptionalEnvironment.test(config)) {
  throw new Error("Unexpected vinext config: unable to verify the admin production service binding.");
}
config = config.replace(
  serviceBindingWithOptionalEnvironment,
  'WORKER_SELF_REFERENCE: bindings.worker({ worker: "vendrahub", environment: "production" })',
);

if (workerName === "vendrahub" && !config.includes("OPENAI_MODEL:")) {
  const serviceBinding = /WORKER_SELF_REFERENCE:\s*bindings\.worker\(\{\s*worker:\s*"vendrahub"(?:\s*,\s*environment:\s*"production")?\s*\}\),?/;
  if (!serviceBinding.test(config)) {
    throw new Error("Unexpected vinext config: unable to add the admin AI model binding.");
  }
  config = config.replace(
    serviceBinding,
    (match) => match + "\n      OPENAI_MODEL: bindings.text(\"gpt-6.2-astra\"),",
  );
}
const compatibilityDate = /compatibilityDate\s*:\s*["'][^"']+["']\s*,?/;
if (!compatibilityDate.test(config)) {
  throw new Error("Unexpected vinext config: missing compatibility date; refusing to deploy with incomplete bindings.");
}
config = config.replace(compatibilityDate, 'compatibilityDate: "2026-12-05",');

const additions = [
  !config.includes("compatibilityFlags:") ? 'compatibilityFlags: ["global_fetch_strictly_public", "nodejs_compat"],' : null,
  !config.includes("observability:") ? 'observability: { enabled: true, headSamplingRate: 1, redactQueryString: true, logs: { enabled: true, headSamplingRate: 1, invocationLogs: true, persist: true }, traces: { enabled: true, headSamplingRate: 1, persist: true }, issues: { enabled: false } },' : null,
  workerName === "vendrahub" && !config.includes("placement:") ? 'placement: { mode: "smart" },' : null,
].filter(Boolean);

if (additions.length) {
  config = config.replace(compatibilityDate, (match) => `${match}\n    ${additions.join("\n    ")}`);
}

writeFileSync(configPath, config);
console.log(`Prepared Cloudflare config for ${workerName}, preserving Images, service binding, compatibility, and observability settings.`);
