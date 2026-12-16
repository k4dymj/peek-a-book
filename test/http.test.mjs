import {currentUi} from "./current-ui.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import jpeg from "jpeg-js";

const origins = new Set();
async function newPort() {
  const net = createServer().listen(0, "127.0.0.1");
  await once(net, "listening");
  const port = net.address().port;
  await new Promise((done) => net.close(done));
  assert.ok(!origins.has(port));
  origins.add(port);
  return port;
}

test("HTTP entry point preserves real accounts and sanitized four-photo listings across restart and restore", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "pab-node-test-"));
  const docroot = path.join(root, "document-root");
  mkdirSync(docroot, { mode: 0o700 });
  const port = await newPort();
  const origin = "http://127.0.0.1:" + port;
  const env = { ...process.env, PORT: String(port), PEEK_ORIGIN: origin, PEEK_LOCAL_TEST: "1",
    PEEK_DOCROOT: docroot, PEEK_DATA_DIR: path.join(root, "private") };
  let child;
  const stop = async () => {
    if (!child || child.exitCode !== null) return;
    const done = once(child, "exit");
    child.kill("SIGTERM");
    await done;
  };
  t.after(async () => { await stop(); rmSync(root, { recursive: true, force: true }); });
  function tool(args, { input, e = env, expected = 0 } = {}) {
    const r = spawnSync(process.execPath, ["ops/storage.mjs", ...args], { env: e, input, encoding: "utf8" });
    assert.equal(r.status, expected, "storage " + args[0] + ": " + r.stderr);
    return r.stdout.trim();
  }
  tool(["init"], { e: { ...env, PEEK_DATA_DIR: path.join(docroot, "bad") }, expected: 1 });
  tool(["init"]);
  assert.equal(JSON.parse(tool(["check"])).members, 0);
  tool(["init"], { expected: 1 });
  const pw = "fictional-integration-password-2026";
  tool(["organiser", "Maple", "Reading Circle"], { input: pw });
  tool(["organiser", "Second", "Reading Circle"], { input: pw, expected: 1 });
  async function start(options) {
    child = spawn(process.execPath, ["app.js"], { env: options, stdio: "pipe" });
    let errors = "";
    child.stderr.on("data", (chunk) => { errors += chunk; });
    for (let i = 0; i < 80; i++) {
      try {
        if ((await fetch(origin + "/healthz")).ok) return;
      } catch {}
      if (child.exitCode !== null) break;
      await new Promise((done) => setTimeout(done, 25));
    }
    assert.fail("App did not start: " + errors);
  }
  await start(env);
  const home = await fetch(origin);
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /Trade books/);
  assert.doesNotMatch(html, /demo|pretend|fictional/i);
  assert.match(home.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(home.headers.get("x-robots-tag"), /noindex/);
  for (const filename of ["/peek.sqlite3", "/session-key", "/worker.mjs", "/package.json", "/stage/test.mjs"]) {
    assert.equal((await fetch(origin + filename)).status, 404);
  }
  const accounts = { Maple: { password: pw },
    Fern: { password: "fictional-input-password-a" }, Wren: { password: "fictional-input-password-b" } };
  async function call(id, action, data, status = 200, givenOrigin = origin) {
    const a = accounts[id];
    const response = await fetch(origin + "/api/" + action,
      { method: data === undefined ? "GET" : "POST",
        headers: { cookie: a?.cookie || "", origin: givenOrigin, "content-type": "application/json" },
        ...(data === undefined ? {} : { body: JSON.stringify({ password: a?.password, ...data }) }) });
    assert.equal(response.status, status, id + " " + action + " " + response.status);
    const cookie = response.headers.get("set-cookie");
    if (cookie && a) a.cookie = cookie.split(";")[0];
    return { ...(await response.json()), cookie };
  }
  await call("Guest", "state", undefined, 401);
  await call("Guest", "join", { id: "Stranger", token: "fake", password: pw }, 403);
  await call("Maple", "login", { id: "Maple" }, 403, "https://unrelated.invalid");
  assert.match((await call("Maple", "login", { id: "Maple" })).cookie, /HttpOnly; SameSite=Strict/);
  const seed=(await call("Maple", "list", {title:"First shelf book, no invitations",condition:"Good"})).book;
  assert.equal((await call("Maple","state")).books.find(b=>b.id===seed).title,"First shelf book, no invitations");
  await call("Maple","remove",{book:seed});
  for (const id of ["Fern", "Wren"]) {
    const { token } = await call("Maple", "invite", { id });
    await call(id, "join", { id, token });
    await call(id, "join", { id, token }, 403);
  }
  assert.deepEqual((await call("Fern", "state")).books, []);
  const side = 960;
  const photo = jpeg.encode({ width: side, height: side, data: Buffer.alloc(side * side * 4, 190),
    exifBuffer: Buffer.from("fake-GPS") }, 80).data.toString("base64");
  const photos = ["Front", "Back", "Inside", "Wear"].map((label, i) => ({ label, cover: i === 0, data: photo }));
  const title = "Integration-test title";
  const {"book": id} = await call("Fern", "list", { title, condition: "Like new", photos });
  const {"book": next} = await call("Wren", "list", { title: "Another integration-test title", condition: "Good" });
  const listing = (await call("Wren", "state")).books.find((b) => b.id === id);
  assert.equal(listing.photos.length, 4);
  const imagePath = origin + "/api/photo/" + listing.photos[0].id;
  assert.equal((await fetch(imagePath)).status, 401);
  const withSession = async () => Buffer.from(await (await fetch(imagePath, { headers: { cookie: accounts.Wren.cookie } })).arrayBuffer());
  const pixels = await withSession();
  assert.equal(jpeg.decode(pixels).width, 960);
  assert.ok(!pixels.includes("fake-GPS"));
  assert.equal((await fetch(imagePath, { headers: { cookie: accounts.Wren.cookie } })).headers.get("cache-control"), "private, no-store");
  const catalog = (await call("Wren", "state")).books;
  const a = catalog.find((b) => b.id === id), b = catalog.find((b) => b.id === next);
  await call("Wren", "offer", { want: id, give: next, wantRevision: a.revision, giveRevision: b.revision });
  const backup = tool(["snapshot"]);
  assert.match(backup, /\/snapshots\/peek-/);
  await stop();
  tool(["migrate"]);
  await start(env);
  assert.equal((await call("Wren", "state")).swaps[0].status, "pending");
  assert.equal((await call("Wren", "state")).books.find((b) => b.id === id).title, title);
  assert.deepEqual(await withSession(), pixels);
  const restored = { ...env, PEEK_DATA_DIR: path.join(root, "restore") };
  tool(["restore-to", backup], { e: restored });
  assert.equal(JSON.parse(tool(["check"], { e: restored })).photos, 4);
  tool(["restore-to", backup], { e: env, expected: 1 });
  await stop();
  await start(restored);
  await call("Wren", "state", undefined, 401);
  await call("Wren", "login", { id: "Wren" });
  assert.deepEqual(await withSession(), pixels);
  assert.equal((await call("Wren", "state")).swaps[0].status, "pending");
  await call("Fern", "login", { id: "Fern" });
  await call("Maple", "login", { id: "Maple" });
  const swap = (await call("Fern", "state")).swaps[0].id;
  await call("Fern", "accept", { swap });
  await call("Maple", "handoff", { swap, adultsPresent: true, conditionMatches: true, permanent: true });
  assert.equal((await call("Wren", "state")).swaps[0].status, "completed");
  assert.equal((await fetch(imagePath, { headers: { cookie: accounts.Wren.cookie } })).status, 404);
  await call("Fern", "invite", {id:"Another"}, 403);
  const x=(await call("Fern", "list",{title:"New Fern book",condition:"Well loved",language:"Tamil"})).book;
  const y=(await call("Wren", "list",{title:"New Wren book",condition:"Good",language:"Sinhala"})).book;
  await call("Fern","report",{book:y,reason:"Test-only issue"});
  assert.deepEqual((await call("Wren","state")).reports,[]);
  assert.equal((await call("Maple","state")).reports[0].reason,"Test-only issue");
  const shelf=(await call("Fern","state")).books;
  const details={give:x,want:y,giveRevision:shelf.find(b=>b.id===x).revision,wantRevision:shelf.find(b=>b.id===y).revision};
  let active=async()=> (await call("Fern","state")).swaps.find(s=>["pending","reserved"].includes(s.status)).id;
  await call("Fern","offer",details);
  await call("Fern","cancel",{swap:await active()});
  assert.ok((await call("Fern","state")).books.find(b=>b.id===x).available);
  await call("Fern","offer",details);
  let s2=await active();
  await call("Wren","accept",{swap:s2});
  await call("Maple","no-show",{swap:s2});
  assert.ok((await call("Fern","state")).books.find(b=>b.id===x).available);
  await call("Fern","offer",details);
  await call("Wren","decline",{swap:await active()});
  assert.ok((await call("Fern","state")).books.find(b=>b.id===x).available);
  await call("Wren","remove",{book:y});
  assert.ok(!(await call("Fern","state")).books.find(b=>b.id===y).available);
  console.log("API QA: private reports, family role restrictions, cancel, decline, no-show and listing removal passed.");
  const open = (await call("Maple","invite",{})).token;
  const another = (await call("Maple","invite",{})).token;
  assert.notEqual(open,another);
  await call("Guest","join",{id:"fern",token:open,password:pw},409);
  await call("Guest","join",{id:"My Own Username",token:open,password:pw});
  await call("Guest","join",{id:"Second Username",token:open,password:pw},403);
  await call("Guest","join",{id:"Another Free Choice",token:another,password:pw});
  const legacy=(await call("Maple","invite",{id:"From Old Invite"})).token;
  await call("Guest","join",{id:"Different Username",token:legacy,password:pw},403);
  await call("Guest","join",{id:"From Old Invite",token:legacy,password:pw});
  const ownerBook=(await call("Maple","list",{title:"Organiser starter book",condition:"Good"})).book;
  const own=(await call("Maple","state")).books;
  const find=(k)=>own.find(b=>b.id===k).revision;
  await call("Maple","offer",{give:ownerBook,want:ownerBook,giveRevision:find(ownerBook),wantRevision:find(ownerBook)},409);
  await call("Maple","offer",{give:ownerBook,want:x,giveRevision:find(ownerBook),wantRevision:find(x)});
  const mSwap=(await call("Maple","state")).swaps.find(s=>s.status==="pending").id;
  await call("Maple","handoff",{swap:mSwap,adultsPresent:true,conditionMatches:true,permanent:true},409);
  await call("Fern","accept",{swap:mSwap});
  await call("Maple","handoff",{swap:mSwap,adultsPresent:true,conditionMatches:true,permanent:true});
  await call("Maple","delete",{},403);
  await currentUi(origin,pw);
});
