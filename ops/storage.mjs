import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { dataPaths, initialise, openState, snapshot, verifySnapshot } from "../lib/storage.mjs";

process.umask(0o077);
const [command, arg, other, ...extra] = process.argv.slice(2);
const local = process.env.PEEK_LOCAL_TEST === "1";
try {
  if (extra.length) throw Error("Unexpected arguments.");
  if (command === "init" && !arg && !other) {
    initialise(dataPaths({ create: true, allowLoopback: local }));
    console.log("Created an empty, private database and persistent session key.");
  } else if (command === "snapshot" && !arg && !other) {
    const paths = dataPaths({ allowLoopback: local });
    const folder = path.join(paths.dir, "snapshots");
    if (!fs.existsSync(folder)) fs.mkdirSync(folder, { mode: 0o700 });
    const file = path.join(folder, "peek-" + new Date().toISOString().replace(/[:.]/g, "-") +
      "-" + randomBytes(4).toString("hex") + ".sqlite3");
    await snapshot(paths, file);
    console.log(file);
  } else if (command === "restore-to" && arg && !other) {
    if (!path.isAbsolute(arg)) throw Error("Use an absolute path to the verified snapshot.");
    verifySnapshot(arg);
    const target = dataPaths({ create: true, allowLoopback: local });
    if (fs.existsSync(target.db) || fs.existsSync(target.key) || fs.readdirSync(target.dir).length)
      throw Error("Restore requires a new empty directory. Never overwrite running data.");
    fs.copyFileSync(arg, target.db, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(target.db, 0o600);
    verifySnapshot(target.db);
    // Intentionally force fresh sign-in on recovery. Account passwords, listings,
    // photo pixels, offers and decisions are held in the database, not the key.
    fs.writeFileSync(target.key, randomBytes(48).toString("hex") + "\n", { mode: 0o600, flag: "wx" });
    console.log("Verified recovery copy. Existing live state was not touched.");
  } else if (["organiser", "migrate", "check"].includes(command)) {
    const paths = dataPaths({ allowLoopback: local });
    if (command === "migrate" && !arg && !other) {
      const folder = path.join(paths.dir, "snapshots");
      if (!fs.existsSync(folder)) fs.mkdirSync(folder, { mode: 0o700 });
      const file = path.join(folder, "before-migrate-" + Date.now() + "-" + randomBytes(4).toString("hex") + ".sqlite3");
      await snapshot(paths, file);
      const current = openState(paths, { upgrade: true });
      current.db.close();
      console.log("Verified a backup, then applied pending migrations.");
    } else {
      const { db } = openState(paths);
      try {
        if (command === "check" && !arg && !other) {
          const safe = Object.fromEntries(["members", "books", "photos", "swaps", "invitations"].map((t) =>
            [t, db.prepare("SELECT COUNT(*) n FROM " + t).get().n]));
          console.log(JSON.stringify(safe));
        } else if (command === "organiser" && [arg, other].every((x) =>
            typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9 -]{0,39}$/.test(x))) {
          if (process.stdin.isTTY) throw Error("Pipe a unique password from a hidden shell prompt.");
          const password = fs.readFileSync(0, "utf8").replace(/\r?\n$/, "");
          if (password.length < 16 || Buffer.byteLength(password) > 72 || /[\r\n]/.test(password))
            throw Error("Choose a password of 16–72 bytes.");
          const hash = await bcrypt.hash(password, 10);
          if (db.prepare("INSERT INTO members(id,grade,role,hash) SELECT ?,?,'organiser',? WHERE NOT EXISTS (SELECT 1 FROM members)").run(arg, other, hash).changes !== 1)
            throw Error("Organiser setup only works in an empty installation.");
          console.log("Organiser account created. No invitations were sent.");
        } else throw Error("Use: organiser <adult alias> <group alias>, check, or migrate.");
      } finally { db.close(); }
    }
  } else throw Error("Use: init | organiser <adult alias> <group alias> | snapshot | migrate | check | restore-to <snapshot>");
} catch (e) {
  console.error("Storage command stopped:", e.message);
  process.exitCode = 1;
}
