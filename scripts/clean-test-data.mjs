// Delete everything in the live CRM that is not part of the seed in
// supabase/seed-data/test_data.sql, so the CRM goes back to the seed data.
//
// Usage:
//   npm run clean-test-data              # delete the leftovers
//   npm run clean-test-data -- --dry-run # only list them
//
// Signs in with ATOMIC_CRM_EMAIL / ATOMIC_CRM_PASSWORD from .env.local.txt
// (or the environment) and reads the Supabase URL and key from the deployed
// config.js (APP_URL, default: the GitHub Pages site). Notes on seed contacts
// and seed deals are kept, since they may have been added by hand.
import { existsSync, readFileSync } from "node:fs";

const APP_URL = (
  process.env.APP_URL || "https://derekli-tr.github.io/atomic-crm/"
).replace(/\/?$/, "/");
const ENV_FILE = ".env.local.txt";
const log = (line) => process.stdout.write(`${line}\n`);
const IS_DRY_RUN = process.argv.includes("--dry-run");

// Id ranges reserved by supabase/seed-data/test_data.sql.
const SEED_IDS = {
  companies: [9001, 9010],
  contacts: [9001, 9015],
  deals: [9001, 9010],
  tasks: [9001, 9005],
};
const isSeed = (table, id) =>
  id >= SEED_IDS[table][0] && id <= SEED_IDS[table][1];

const readEnvFile = () => {
  if (!existsSync(ENV_FILE)) return {};
  return Object.fromEntries(
    readFileSync(ENV_FILE, "utf8")
      .split(/\r?\n/)
      .filter((line) => line.includes("="))
      .map((line) => {
        const at = line.indexOf("=");
        return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
      }),
  );
};

const readRuntimeConfig = async () => {
  const response = await fetch(`${APP_URL}config.js`);
  if (!response.ok) {
    throw new Error(`Could not load ${APP_URL}config.js (${response.status})`);
  }
  const source = await response.text();
  const read = (key) => source.match(new RegExp(`"${key}"\\s*:\\s*"([^"]+)"`));
  const url = read("supabaseUrl");
  const key = read("supabasePublishableKey");
  if (!url || !key) throw new Error("Supabase settings not found in config.js");
  return { url: url[1], key: key[1] };
};

const signIn = async ({ url, key }, email, password) => {
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const body = await response.json();
  if (!body.access_token) {
    throw new Error(`Sign-in failed: ${body.error_description || body.msg}`);
  }
  return body.access_token;
};

const main = async () => {
  const fileEnv = readEnvFile();
  const email = process.env.ATOMIC_CRM_EMAIL || fileEnv.ATOMIC_CRM_EMAIL;
  const password =
    process.env.ATOMIC_CRM_PASSWORD || fileEnv.ATOMIC_CRM_PASSWORD;
  if (!email || !password) {
    throw new Error(
      `Set ATOMIC_CRM_EMAIL and ATOMIC_CRM_PASSWORD (in ${ENV_FILE} or the environment)`,
    );
  }

  const config = await readRuntimeConfig();
  const token = await signIn(config, email, password);
  const headers = {
    apikey: config.key,
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  const list = async (path) => {
    const response = await fetch(`${config.url}/rest/v1/${path}`, { headers });
    if (!response.ok) throw new Error(`GET ${path}: ${response.status}`);
    return response.json();
  };

  const remove = async (table, rows, describe) => {
    log(`${table}: ${rows.length}`);
    rows.forEach((row) => log(`  ${row.id} ${describe(row)}`));
    if (IS_DRY_RUN || rows.length === 0) return;
    const ids = rows.map((row) => row.id).join(",");
    const response = await fetch(
      `${config.url}/rest/v1/${table}?id=in.(${ids})`,
      { method: "DELETE", headers },
    );
    if (!response.ok) {
      throw new Error(
        `DELETE ${table}: ${response.status} ${await response.text()}`,
      );
    }
  };

  const dealNotes = (await list("deal_notes?select=id,deal_id,text")).filter(
    (note) => !isSeed("deals", note.deal_id),
  );
  const contactNotes = (
    await list("contact_notes?select=id,contact_id,text")
  ).filter((note) => !isSeed("contacts", note.contact_id));
  const tasks = (await list("tasks?select=id,text")).filter(
    (task) => !isSeed("tasks", task.id),
  );
  const deals = (await list("deals?select=id,name")).filter(
    (deal) => !isSeed("deals", deal.id),
  );
  const contacts = (
    await list("contacts?select=id,first_name,last_name")
  ).filter((contact) => !isSeed("contacts", contact.id));
  const companies = (await list("companies?select=id,name")).filter(
    (company) => !isSeed("companies", company.id),
  );

  // Children first, so no delete is blocked by a reference.
  await remove("deal_notes", dealNotes, (note) => note.text);
  await remove("contact_notes", contactNotes, (note) => note.text);
  await remove("tasks", tasks, (task) => task.text);
  await remove("deals", deals, (deal) => deal.name);
  await remove("contacts", contacts, (c) => `${c.first_name} ${c.last_name}`);
  await remove("companies", companies, (company) => company.name);

  log(IS_DRY_RUN ? "Dry run: nothing deleted." : "Done.");
};

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
