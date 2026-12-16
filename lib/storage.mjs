import { DatabaseSync, backup } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = fileURLToPath(new URL("../", import.meta.url));
const migrationsPath = path.join(app, "migrations");
const applicationId = 0x5041424b; // PABK
const isInside = (base, other) => base === other || other.startsWith(base + path.sep);

export function dataPaths({ create = false, allowLoopback = false } = {}) {
  const candidate = process.env.PEEK_DATA_DIR;
  if (!candidate || !path.isAbsolute(candidate))
    throw Error("Set PEEK_DATA_DIR to an absolute private directory.");
  const p = path.resolve(candidate);
  const rawDocroot = process.env.PEEK_DOCROOT;
  if (!allowLoopback && (!rawDocroot || !path.isAbsolute(rawDocroot)))
    throw Error("Set PEEK_DOCROOT to the absolute website document root.");
  const doc = rawDocroot && path.resolve(rawDocroot);
  const declaredPublic = doc && (fs.existsSync(doc) ? fs.realpathSync(doc) : doc);
  const forbidden = (d) =>
    d === path.parse(d).root ||
    isInside(fs.realpathSync(app), d) ||
    (declaredPublic && isInside(declaredPublic, d)) ||
    /(?:^|\/)public_html(?:\/|$)/.test(d);
  if (forbidden(p)) throw Error("The data directory must be outside web and release roots.");
  const nearest = (d) => fs.existsSync(d) ? d : nearest(path.dirname(d));
  if (create) {
    const ancestor = nearest(path.dirname(p));
    const mapped = path.join(fs.realpathSync(ancestor), path.relative(ancestor, p));
    if (forbidden(mapped)) throw Error("The data directory cannot resolve into a web root.");
    fs.mkdirSync(p, { recursive: true, mode: 0o700 });
  }
  const stat = fs.lstatSync(p);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0)
    throw Error("PEEK_DATA_DIR must be a real directory with mode 0700.");
  const dir = fs.realpathSync(p);
  if (forbidden(dir)) throw Error("The data directory cannot resolve into a web root.");
  return { dir, db: path.join(dir, "peek.sqlite3"), key: path.join(dir, "session-key") };
}

function verifyFile(file) {
  const st = fs.lstatSync(file);
  if (!st.isFile() || st.isSymbolicLink() || (st.mode & 0o077))
    throw Error("An app state file is not private or is a symlink.");
}

function migrations() {
  return fs.readdirSync(migrationsPath).filter((name) => /^\d{4}\.sql$/.test(name))
    .sort().map((name, i) => {
      if (Number(name.slice(0, 4)) !== i + 1) throw Error("Non-contiguous migration sequence.");
      const sql = fs.readFileSync(path.join(migrationsPath, name), "utf8");
      return { name, sql, checksum: createHash("sha256").update(sql).digest("hex") };
    });
}

export function migrate(db) {
  const plan = migrations();
  db.exec("BEGIN IMMEDIATE");
  try {
    const applied = db.prepare("SELECT name, checksum FROM app_migrations ORDER BY name").all();
    for (const [i, migration] of applied.entries()) {
      if (plan[i]?.name !== migration.name || plan[i]?.checksum !== migration.checksum)
        throw Error("Database migration history differs. Use the matching or a newer release.");
    }
    for (const row of plan.slice(applied.length)) {
      db.exec(row.sql);
      db.prepare("INSERT INTO app_migrations(name,checksum) VALUES (?,?)").run(row.name, row.checksum);
    }
    db.exec("COMMIT");
    return plan.length;
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

export function initialise(paths) {
  if (fs.existsSync(paths.key) || fs.existsSync(paths.db))
    throw Error("State already exists. Never run init on an existing installation.");
  const fd = fs.openSync(paths.db, "wx", 0o600);
  fs.closeSync(fd);
  const db = new DatabaseSync(paths.db, { timeout: 8000 });
  try {
    db.exec("PRAGMA application_id=" + applicationId +
      "; CREATE TABLE app_migrations(name TEXT PRIMARY KEY, checksum TEXT NOT NULL);");
    migrate(db);
    fs.writeFileSync(paths.key, randomBytes(48).toString("hex") + "\n", { mode: 0o600, flag: "wx" });
  } catch (e) {
    // Leave any interrupted initialisation intact for operator diagnosis. Fail closed.
    throw e;
  } finally { db.close(); }
}

export function openState(paths, { upgrade = false } = {}) {
  verifyFile(paths.db);
  verifyFile(paths.key);
  const secret = fs.readFileSync(paths.key, "utf8").trim();
  if (!/^[0-9a-f]{96}$/.test(secret)) throw Error("Invalid session key. Do not replace it during upgrades.");
  const db = new DatabaseSync(paths.db, { timeout: 8000, enableForeignKeyConstraints: true });
  try {
    if (db.prepare("PRAGMA application_id").get().application_id !== applicationId)
      throw Error("Unexpected database identity. Refusing to start.");
    if (upgrade) migrate(db);
    else {
      const schedule = migrations();
      const active = db.prepare("SELECT name,checksum FROM app_migrations ORDER BY name").all();
      if (active.length !== schedule.length ||
        active.some((m, i) => m.name !== schedule[i].name || m.checksum !== schedule[i].checksum))
        throw Error("Schema not current. Back up the database and run the explicit migration command.");
    }
    db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
    return { db, secret };
  } catch (e) { db.close(); throw e; }
}

export function adapter(db) {
  const query = (sql, args, mode) => {
    const stmt = db.prepare(sql);
    if (mode === "first") return stmt.get(...args) || null;
    if (stmt.columns().length) return { success: true, results: stmt.all(...args), meta: { changes: 0 } };
    const { changes } = stmt.run(...args);
    return { success: true, results: [], meta: { changes: Number(changes) } };
  };
  const members = new WeakMap();
  const make = (sql, args) => {
    const statement = {
      bind: (...values) => make(sql, values),
      first: async () => query(sql, args, "first"),
      all: async () => query(sql, args, "all"),
      run: async () => query(sql, args, "run"),
    };
    members.set(statement, [sql, args]);
    return statement;
  };
  return {
    prepare: (sql) => make(sql, []),
    async batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results = statements.map((statement) => query(...members.get(statement), "batch"));
        db.exec("COMMIT");
        return results;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
  };
}

export function verifySnapshot(snapshot) {
  verifyFile(snapshot);
  const reader = new DatabaseSync(snapshot, { readOnly: true });
  try {
    if (reader.prepare("PRAGMA application_id").get().application_id !== applicationId ||
        reader.prepare("PRAGMA integrity_check").get().integrity_check !== "ok" ||
        reader.prepare("PRAGMA foreign_key_check").all().length !== 0)
      throw Error("Database identity, integrity or foreign key verification failed.");
  } finally { reader.close(); }
}

export async function snapshot(paths, target) {
  if (!path.isAbsolute(target)) throw Error("Use an absolute private snapshot path.");
  const parent = fs.realpathSync(path.dirname(target));
  if (!isInside(paths.dir, parent) || parent === paths.dir)
    throw Error("Use a private snapshots subfolder of PEEK_DATA_DIR.");
  if ((fs.statSync(parent).mode & 0o077) !== 0)
    throw Error("The snapshot directory must have mode 0700.");
  const fd = fs.openSync(target, "wx", 0o600);
  fs.closeSync(fd);
  const db = new DatabaseSync(paths.db, { readOnly: true, timeout: 8000 });
  try { await backup(db, target); verifySnapshot(target); }
  catch (e) { fs.unlinkSync(target); throw e; }
  finally { db.close(); }
}
