#!/usr/bin/env node
// Admin CLI: schema migration and user management.
//
//   node bin/admin.mjs migrate
//   node bin/admin.mjs user:create <username>   (prompts for password)
//   node bin/admin.mjs user:passwd <username>   (prompts; logs out all sessions)
//   node bin/admin.mjs user:delete <username>
//   node bin/admin.mjs user:list
//
// Non-interactive: pipe the password on stdin, e.g.
//   printf '%s' "$PW" | node bin/admin.mjs user:create alice
//
// Requires DATABASE_URL.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.join(here, "..", "db", "schema.sql");

// Must match verifyPassword() in src/lib/auth.ts.
const SCRYPT = { N: 16384, r: 8, p: 1, keyLen: 64 };

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keyLen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
  });
  return [
    "scrypt",
    SCRYPT.N,
    SCRYPT.r,
    SCRYPT.p,
    salt.toString("base64"),
    hash.toString("base64"),
  ].join("$");
}

function validateUsername(name) {
  // Max 64 to match the login route. '@' allows email-style names.
  if (!name || !/^[a-zA-Z0-9_.@-]{3,64}$/.test(name)) {
    fail("Username must be 3-64 chars: letters, digits, '_', '.', '-', '@'.");
  }
  return name.toLowerCase();
}

function fail(msg) {
  console.error(`error: ${msg}`);
  process.exit(1);
}

async function readAllStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
}

/** Read a line from the terminal without echoing it (raw mode). */
function promptHidden(question) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let answer = "";
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          resolve(answer);
          return;
        }
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          process.stdout.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") answer = answer.slice(0, -1);
        else answer += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function askPassword() {
  let pw;
  if (!process.stdin.isTTY) {
    pw = await readAllStdin();
  } else {
    pw = await promptHidden("Password: ");
    const confirm = await promptHidden("Confirm password: ");
    if (pw !== confirm) fail("Passwords do not match.");
  }
  if (pw.length < 8) fail("Password must be at least 8 characters.");
  if (pw.length > 256) fail("Password too long.");
  return pw;
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  if (!cmd) {
    console.log(
      "usage: admin.mjs migrate | user:create <name> | user:passwd <name> | user:delete <name> | user:list",
    );
    process.exit(1);
  }

  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) fail("DATABASE_URL is not set.");
  const client = new pg.Client({ connectionString });
  await client.connect();

  try {
    switch (cmd) {
      case "migrate": {
        const sql = fs.readFileSync(SCHEMA_PATH, "utf8");
        await client.query(sql);
        console.log("Schema up to date.");
        break;
      }
      case "user:create": {
        const username = validateUsername(arg);
        const exists = await client.query("SELECT 1 FROM users WHERE username = $1", [username]);
        if (exists.rowCount) fail(`User '${username}' already exists.`);
        const hash = hashPassword(await askPassword());
        // ON CONFLICT: the user may have been created while we prompted.
        const res = await client.query(
          `INSERT INTO users (username, password_hash) VALUES ($1, $2)
           ON CONFLICT (username) DO NOTHING`,
          [username, hash],
        );
        if (!res.rowCount) fail(`User '${username}' already exists.`);
        console.log(`User '${username}' created.`);
        break;
      }
      case "user:passwd": {
        const username = validateUsername(arg);
        // Check first, so nobody types a password for a missing user.
        const exists = await client.query("SELECT 1 FROM users WHERE username = $1", [username]);
        if (!exists.rowCount) fail(`User '${username}' not found.`);
        const hash = hashPassword(await askPassword());
        const res = await client.query(
          "UPDATE users SET password_hash = $2 WHERE username = $1 RETURNING id",
          [username, hash],
        );
        if (!res.rowCount) fail(`User '${username}' not found.`);
        await client.query("DELETE FROM sessions WHERE user_id = $1", [res.rows[0].id]);
        console.log(`Password updated for '${username}' (all sessions revoked).`);
        break;
      }
      case "user:delete": {
        const username = validateUsername(arg);
        const res = await client.query("DELETE FROM users WHERE username = $1", [username]);
        if (!res.rowCount) fail(`User '${username}' not found.`);
        console.log(`User '${username}' deleted.`);
        break;
      }
      case "user:list": {
        const res = await client.query(
          "SELECT username, created_at FROM users ORDER BY username",
        );
        if (!res.rowCount) console.log("(no users)");
        for (const r of res.rows) {
          console.log(`${r.username}\t${r.created_at.toISOString()}`);
        }
        break;
      }
      default:
        fail(`Unknown command '${cmd}'.`);
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
