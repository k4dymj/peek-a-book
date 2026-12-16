import { preparePhotos } from "./photos.mjs";
import bcrypt from "bcryptjs";
import { sealData, unsealData } from "iron-session";

const day = 86400,
  now = () => Math.floor(Date.now() / 1000);
const text = (x, max) =>
  typeof x === "string" && x.trim().length > 0 && x.length <= max;
function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
function reply(data, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}
const digest = async (s) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    ),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
async function limitedText(request, limit) {
  if (Number(request.headers.get("content-length")) > limit)
    fail(413, "Request too large.");
  const reader = request.body?.getReader();
  if (!reader) fail(400, "Missing request.");
  let size = 0;
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      fail(413, "Request too large.");
    }
    chunks.push(value);
  }
  return new Blob(chunks).text();
}
async function handle(req, env) {
  const url = new URL(req.url),
    action = url.pathname.slice(5);
  if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)
    fail(503, "Sign-in is temporarily unavailable.");
  const q = (sql, ...args) => env.DB.prepare(sql).bind(...args);
  if (
    req.method !==
    (action === "state" || action.startsWith("photo/") ? "GET" : "POST")
  )
    fail(405, "Unsupported method.");
  let b = {};
  if (req.method === "POST") {
    if (
      req.headers.get("origin") !== url.origin ||
      !req.headers.get("content-type")?.startsWith("application/json")
    )
      fail(403, "Open Peek-a-Book to continue.");
    const raw = await limitedText(
      req,
      ["list", "edit"].includes(action) ? 1024 * 1024 : 4096,
    );
    try {
      b = JSON.parse(raw);
    } catch {
      fail(400, "Invalid request.");
    }
    if (!b || typeof b !== "object") fail(400, "Invalid request.");
  }
  const secure = url.protocol === "https:" ? "; Secure" : "";
  const cookie = (v) =>
    "peek_session=" +
    v +
    "; HttpOnly; SameSite=Strict; Path=/; Max-Age=" +
    (v ? 28800 : 0) +
    secure;
  const token = req.headers
    .get("cookie")
    ?.match(/(?:^|; )peek_session=([^;]+)/)?.[1];
  const identity = token
    ? await unsealData(token, { password: env.SESSION_SECRET })
    : {};
  const user = identity.sid
    ? await q(
        "SELECT m.* FROM sessions s JOIN members m ON m.id=s.member WHERE s.id=? AND expires>unixepoch()",
        identity.sid,
      ).first()
    : null;
  async function limit(key) {
    const row = await q(
      "INSERT INTO attempts VALUES(?,1,unixepoch()+300) ON CONFLICT(key) DO UPDATE SET n=CASE WHEN until<=unixepoch() THEN 1 ELSE n+1 END,until=CASE WHEN until<=unixepoch() THEN unixepoch()+300 ELSE until END RETURNING n",
      key,
    ).first();
    if (row.n > 15) fail(429, "Try again in five minutes.");
  }
  async function password(member) {
    if (
      !text(b.password, 72) ||
      new TextEncoder().encode(b.password).length > 72
    )
      fail(401, "Check your adult sign-in.");
    await limit("adult/" + (member?.id ?? "unknown"));
    if (!member || !(await bcrypt.compare(b.password, member.hash)))
      fail(401, "Check your adult sign-in.");
    await q("DELETE FROM attempts WHERE key=?", "adult/" + member.id).run();
  }
  async function session(id) {
    const sid = crypto.randomUUID();
    await q("INSERT INTO sessions VALUES(?,?,?)", sid, id, now() + 28800).run();
    return reply({ ok: true }, 200, {
      "Set-Cookie": cookie(
        await sealData({ sid }, { password: env.SESSION_SECRET, ttl: 28800 }),
      ),
    });
  }
  if (action === "login") {
    const m = text(b.id, 50)
      ? await q("SELECT * FROM members WHERE id=?", b.id).first()
      : null;
    await password(m);
    return session(m.id);
  }
  if (action === "join") {
    await limit(
      "join/" +
        (await digest(
          env.SESSION_SECRET +
            "/" +
            (env.CLIENT_IP || req.headers.get("cf-connecting-ip") || "local"),
        )),
    );
    const id = typeof b.id === "string" ? b.id.trim() : "";
    if (!/^[\w -]{1,50}$/.test(id))
      fail(400, "Choose a username with letters, numbers, spaces, hyphens or underscores.");
    if (
      !text(b.token, 100) ||
      !text(b.password, 72) ||
      b.password.length < 12 ||
      new TextEncoder().encode(b.password).length > 72
    )
      fail(400, "Enter your invitation code and choose a password of at least 12 characters.");
    const key = await digest(b.token.trim());
    const available = "digest=? AND (id='' OR id=?) AND expires>unixepoch()";
    if (!(await q("SELECT 1 FROM invitations WHERE " + available, key, id).first()))
      fail(403, "Invitation unavailable. Check the code. An older invitation may require the username in its message.");
    const res = await env.DB.batch([
      q(
        "INSERT INTO members SELECT ?,grade,'family',? FROM invitations WHERE " + available +
          " AND NOT EXISTS(SELECT 1 FROM members WHERE lower(id)=lower(?))",
        id, await bcrypt.hash(b.password, 10), key, id, id,
      ),
      q("DELETE FROM invitations WHERE digest=? AND changes()=1", key),
    ]);
    if (!res[0].meta.changes) {
      if (await q("SELECT 1 FROM invitations WHERE " + available, key, id).first())
        fail(409, "That username is taken. Choose another. Your invitation code still works.");
      fail(403, "Invitation unavailable. Ask your organiser for a fresh code.");
    }
    return session(id);
  }
  if (!user) fail(401, "Sign in with an adult account.");
  if (action.startsWith("photo/")) {
    const photo = await q(
      "SELECT p.image FROM photos p JOIN books b ON b.id=p.book JOIN members m ON m.id=b.owner WHERE p.id=? AND b.listed=1 AND m.grade=?",
      action.slice(6),
      user.grade,
    ).first();
    if (!photo) fail(404, "Photo unavailable.");
    return new Response(new Uint8Array(photo.image), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  }
  if (action === "logout") {
    await q("DELETE FROM sessions WHERE id=?", identity.sid).run();
    return reply({ ok: true }, 200, { "Set-Cookie": cookie("") });
  }
  await q(
    "UPDATE swaps SET status='expired' WHERE status IN ('pending','reserved') AND expires<=unixepoch()",
  ).run();
  const org = user.role === "organiser";
  const gradeSwap = "proposer IN (SELECT id FROM members WHERE grade=?)";
  if (action === "state") {
    const [books, swaps, reports, photos] = await env.DB.batch([
      q(
        "SELECT b.id,b.title,b.condition,b.language,b.color,b.owner,b.revision,(b.listed AND h.book IS NULL) AS available FROM books b JOIN members m ON b.owner=m.id LEFT JOIN holds h ON h.book=b.id WHERE m.grade=? AND (b.listed OR b.owner=? OR EXISTS(SELECT 1 FROM swaps s WHERE (s.want=b.id OR s.give=b.id) AND (s.proposer=? OR s.recipient=? OR ?)))",
        user.grade,
        user.id,
        user.id,
        user.id,
        +org,
      ),
      q(
        "SELECT * FROM swaps WHERE " +
          gradeSwap +
          " AND (proposer=? OR recipient=? OR ?)",
        user.grade,
        user.id,
        user.id,
        +org,
      ),
      q(
        "SELECT r.id,r.book,r.reason FROM reports r JOIN books b ON b.id=r.book JOIN members m ON b.owner=m.id WHERE m.grade=? AND ?",
        user.grade,
        +org,
      ),
      q(
        "SELECT p.id,p.book,p.label,p.cover FROM photos p JOIN books b ON b.id=p.book JOIN members m ON m.id=b.owner WHERE m.grade=? AND b.listed=1 ORDER BY p.book,p.position",
        user.grade,
      ),
    ]);
    const albums = new Map();
    for (const { book, ...photo } of photos.results) {
      if (!albums.has(book)) albums.set(book, []);
      albums.get(book).push({ ...photo, cover: Boolean(photo.cover) });
    }
    return reply({
      user: { id: user.id, grade: user.grade, role: user.role },
      books: books.results.map((book) => ({
        ...book,
        photos: albums.get(book.id) ?? [],
      })),
      swaps: swaps.results,
      reports: reports.results,
    });
  }
  await password(user);
  if (action === "invite") {
    if (!org) fail(403, "Organiser access required.");
    // An empty invitation ID is code-only. Keep previous named codes valid until expiry.
    const legacyId = b.id;
    if (legacyId !== undefined && (!text(legacyId, 50) || !/^[\w -]+$/.test(legacyId)))
      fail(400, "Choose a family alias.");
    const token = crypto.randomUUID() + crypto.randomUUID();
    await env.DB.batch([
      ...(legacyId === undefined ? [] : [
        q("DELETE FROM invitations WHERE id=? AND grade=?", legacyId, user.grade),
      ]),
      q(
        "INSERT INTO invitations VALUES(?,?,?,?)",
        await digest(token), legacyId ?? "", user.grade, now() + day,
      ),
    ]);
    return reply({ token });
  }
  if (action === "offer") {
    const r = await q(
      "INSERT INTO swaps SELECT ?,?,w.owner,w.id,g.id,'pending',? FROM books w JOIN members m ON m.id=w.owner JOIN books g ON g.id=? WHERE w.id=? AND w.owner<>? AND m.grade=? AND g.owner=? AND w.listed AND g.listed AND w.revision=? AND g.revision=? AND NOT EXISTS(SELECT 1 FROM swaps past WHERE past.proposer=g.owner AND past.recipient=w.owner AND past.want=w.id AND past.status='declined')",
      crypto.randomUUID(),
      user.id,
      now() + 2 * day,
      b.give,
      b.want,
      user.id,
      user.grade,
      user.id,
      b.wantRevision ?? "",
      b.giveRevision ?? "",
    ).run();
    if (!r.meta.changes)
      fail(
        409,
        "Review the current books and their condition before making an offer.",
      );
  } else if (action === "list" || action === "edit") {
    if (
      !text(b.title, 70) ||
      !["Good", "Well loved", "Like new"].includes(b.condition) ||
      !["English", "Sinhala", "Tamil"].includes(b.language ?? "English")
    )
      fail(400, "Choose a title, language and condition.");
    const editing = action === "edit",
      id = editing ? b.book : crypto.randomUUID();
    const previous =
      editing &&
      (await q(
        "SELECT revision FROM books WHERE id=? AND owner=? AND listed=1",
        id,
        user.id,
      ).first());
    if (editing && !previous) fail(404, "Listing unavailable.");
    if (editing && b.revision !== undefined && b.revision !== previous.revision)
      fail(409, "This listing changed. Open it again.");
    const photos = await preparePhotos(b.photos ?? []);
    const revision = crypto.randomUUID(),
      language = b.language ?? "English";
    const mutation = editing
      ? q(
          "UPDATE books SET title=?,condition=?,language=?,revision=? WHERE id=? AND owner=? AND listed=1 AND revision=? AND NOT EXISTS(SELECT 1 FROM holds WHERE book=?)",
          b.title.trim(),
          b.condition,
          language,
          revision,
          id,
          user.id,
          previous.revision,
          id,
        )
      : q(
          "INSERT INTO books(id,owner,title,condition,color,listed,language,revision) SELECT ?,?,?,?,'mint',1,?,? WHERE (SELECT COUNT(*) FROM books WHERE owner=? AND listed=1)<3",
          id,
          user.id,
          b.title.trim(),
          b.condition,
          language,
          revision,
          user.id,
        );
    const statements = [mutation];
    const guard = "EXISTS(SELECT 1 FROM books WHERE id=? AND revision=?)";
    const kept = photos.filter((p) => !p.bytes).map((p) => p.id);
    if (kept.length) {
      const existing = await q("SELECT id FROM photos WHERE book=?", id).all();
      if (kept.some((photo) => !existing.results.some((p) => p.id === photo)))
        fail(400, "Choose photos from this listing.");
    }
    if (editing)
      statements.push(
        q(
          "DELETE FROM photos WHERE book=? AND " +
            guard +
            (kept.length
              ? " AND id NOT IN (" + kept.map(() => "?").join(",") + ")"
              : ""),
          id,
          id,
          revision,
          ...kept,
        ),
      );
    for (const [position, p] of photos.entries()) {
      statements.push(
        p.bytes
          ? q(
              "INSERT INTO photos SELECT ?,?,?,?,?,? WHERE " + guard,
              p.id,
              id,
              p.label,
              +p.cover,
              position,
              p.bytes,
              id,
              revision,
            )
          : q(
              "UPDATE photos SET label=?,cover=?,position=? WHERE id=? AND book=? AND " +
                guard,
              p.label,
              +p.cover,
              position,
              p.id,
              id,
              id,
              revision,
            ),
      );
    }
    const [result] = await env.DB.batch(statements);
    if (!result.meta.changes)
      fail(
        409,
        editing
          ? "This book changed or is held for an exchange."
          : "Each family can list up to three books.",
      );
    return reply({ ok: true, book: id, revision });
  } else if (action === "report" || action === "remove") {
    const book = await q(
      "SELECT b.* FROM books b JOIN members m ON m.id=b.owner WHERE b.id=? AND m.grade=?",
      b.book,
      user.grade,
    ).first();
    if (!book) fail(404, "Book unavailable.");
    if (action === "report") {
      if (!text(b.reason, 300)) fail(400, "Add a short reason.");
      await limit("report/" + user.id);
      await q(
        "INSERT INTO reports VALUES(?,?,?,?)",
        crypto.randomUUID(),
        book.id,
        user.id,
        b.reason.trim(),
      ).run();
    } else {
      if (!org && book.owner !== user.id)
        fail(403, "Owner or organiser access required.");
      const allowed =
        "SELECT id FROM books WHERE id=? AND listed=1 AND (owner=? OR ?) AND owner IN(SELECT id FROM members WHERE grade=?)";
      const args = [book.id, user.id, +org, user.grade];
      const [, removed] = await env.DB.batch([
        q(
          "UPDATE swaps SET status='offline' WHERE (want=? OR give=?) AND status IN ('pending','reserved') AND EXISTS(" +
            allowed +
            ")",
          book.id,
          book.id,
          ...args,
        ),
        q("UPDATE books SET listed=0 WHERE id IN(" + allowed + ")", ...args),
      ]);
      if (!removed.meta.changes) fail(409, "Listing is no longer available.");
    }
  } else if (action === "delete") {
    if (org) fail(403, "Organiser access must be transferred first.");
    await env.DB.batch([
      q("DELETE FROM invitations WHERE id=? AND grade=?", user.id, user.grade),
      q("DELETE FROM members WHERE id=?", user.id),
    ]);
    return reply({ ok: true }, 200, { "Set-Cookie": cookie("") });
  } else {
    const changes = {
      accept: ["reserved", "status='pending' AND recipient=?"],
      decline: ["declined", "status='pending' AND recipient=?"],
      cancel: [
        "cancelled",
        "status IN ('pending','reserved') AND (proposer=? OR recipient=?)",
      ],
      offline: [
        "offline",
        "status IN ('pending','reserved') AND (proposer=? OR recipient=? OR ?)",
      ],
      "no-show": ["no-show", "status='reserved' AND ?"],
      handoff: ["completed", "status='reserved' AND ?"],
    };
    if (!Object.hasOwn(changes, action)) fail(404, "Unknown action.");
    if (
      action === "handoff" &&
      org &&
      ![b.adultsPresent, b.conditionMatches, b.permanent].every(
        (x) => x === true,
      )
    )
      fail(400, "Confirm both adults, both conditions and the permanent swap.");
    const [status, guard] = changes[action],
      args = ["handoff", "no-show"].includes(action)
        ? [+org]
        : action === "offline"
          ? [user.id, user.id, +org]
          : action === "cancel"
            ? [user.id, user.id]
            : [user.id];
    const r = await q(
      "UPDATE swaps SET status=?,expires=? WHERE id=? AND " +
        gradeSwap +
        " AND expires>unixepoch() AND " +
        guard,
      status,
      now() + 7 * day,
      b.swap,
      user.grade,
      ...args,
    ).run();
    if (!r.meta.changes) fail(409, "This action is unavailable for this swap.");
  }
  return reply({ ok: true });
}
export default {
  async scheduled(_event, env) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE expires<=unixepoch()"),
      env.DB.prepare("DELETE FROM invitations WHERE expires<=unixepoch()"),
      env.DB.prepare("DELETE FROM attempts WHERE until<=unixepoch()"),
      env.DB.prepare(
        "UPDATE swaps SET status='expired' WHERE status IN ('pending','reserved') AND expires<=unixepoch()",
      ),
    ]);
  },
  async fetch(req, env) {
    try {
      return await handle(req, env);
    } catch (e) {
      if (e.status) return reply({ error: e.message }, e.status);
      if (/constraint/i.test(String(e)))
        return reply(
          { error: "This item or invitation is already in use." },
          409,
        );
      return reply({ error: "Request could not be completed." }, 500);
    }
  },
};
