"use strict";
const el = (id) => document.getElementById(id);
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
let state,
  page = "shelf",
  want,
  give,
  pending,
  invitation,
  incoming;
const msg = (text) => {
  el("notice").textContent = text;
};
function draftKey() {
  return "peek-pilot-pick/" + state.user.grade + "/" + state.user.id;
}
function clearDraft() {
  if (state) sessionStorage.removeItem(draftKey());
  want = give = null;
}
function restoreDraft() {
  const saved = sessionStorage.getItem(draftKey());
  if (!saved || want || give) return;
  try {
    const draft = JSON.parse(saved);
    const requested = book(draft.want),
      offered = book(draft.give);
    if (
      requested?.available &&
      offered?.available &&
      requested.owner !== state.user.id &&
      offered.owner === state.user.id
    ) {
      want = requested.id;
      give = offered.id;
    } else clearDraft();
  } catch {
    clearDraft();
  }
}
const button = (label, action, id = "") =>
  '<button type="button" data-action="' +
  esc(action) +
  '" data-id="' +
  esc(id) +
  '">' +
  esc(label) +
  "</button>";
const book = (id) => state.books.find((b) => b.id === id);
const panel = (html) => '<div class="pickpanel">' + html + "</div>";
const controls = (...buttons) =>
  '<div class="actions">' + buttons.join("") + "</div>";
const pair = (id, label) => {
  const b = book(id);
  return (
    '<div class="pairbook"><span class="pairlabel">' +
    esc(label) +
    "</span>" +
    (b
      ? bookCover(b) +
        "<strong>" +
        esc(b.title) +
        "</strong><small>" +
        esc(b.condition) +
        " · " +
        esc(b.language) +
        "</small>" +
        (conditionNotes[b.condition]
          ? '<p class="condition-note">' +
            esc(conditionNotes[b.condition]) +
            "</p>"
          : "") +
        gallery(b)
      : "<strong>Removed book</strong>") +
    "</div>"
  );
};
async function api(path, data) {
  const response = await fetch(
    "/api/" + path,
    data === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok)
    throw Object.assign(
      new Error(result.error || "Something went wrong. Try again."),
      { status: response.status },
    );
  return result;
}
async function refresh() {
  try {
    state = await api("state");
  } catch (error) {
    if (error.status !== 401) throw error;
    state = null;
  }
  if (state) restoreDraft();
  render();
}
function cards(books, action) {
  return books.length
    ? '<div class="kidgrid">' +
        books
          .map(
            (b) =>
              '<article class="kidcard"><button type="button" class="coverbutton" data-action="' +
              action +
              '" data-id="' +
              esc(b.id) +
              '">' +
              bookCover(b) +
              '<span class="covertitle">' +
              esc(b.title) +
              '</span><span class="picklabel">' +
              esc(b.condition) +
              " · " +
              esc(b.language) +
              "</span></button></article>",
          )
          .join("") +
        "</div>"
    : "<p>No books here yet.</p>";
}
function authentication() {
  const joining = page === "join";
  const id = '<label>' + (joining ? 'Choose a username' : 'Username') + ' <input name="id" required maxlength="50" autocomplete="username" autocapitalize="none" spellcheck="false"></label>';
  const password = '<label>' + (joining ? 'Choose a password' : 'Password') +
    '<input type="password" name="password" ' +
    (joining ? 'minlength="12" ' : '') +
    'required autocomplete="' + (joining ? 'new-password' : 'current-password') + '"></label>';
  return panel(
    '<h2>' + (joining ? 'Join your family’s book shelf' : 'Grown-up sign-in') + '</h2>' +
    (joining
      ? '<p>Have an invitation code? Set up your family account in three steps.</p>'
      : '<p>Already joined? Use your username (not your email address) and your password.</p>') +
    '<form method="post" id="auth">' +
    (joining
      ? '<ol class="guide-steps"><li><label>Invitation code <input name="token" required autocomplete="off" autocapitalize="none" spellcheck="false"></label>' +
        '<p class="hint">Paste the single-use code from your organiser.</p></li>' +
        '<li>' + id + '<p class="hint">Pick a name you’ll remember, not an email or a child’s full name. If an older invite gave you a username, enter it exactly as shown.</p></li>' +
        '<li>' + password + '<p class="hint">Use at least 12 characters (up to 72 bytes). Keep it to yourself.</p></li></ol>'
      : id + password) +
    controls(
      '<button>' + (joining ? 'Join the shelf' : 'Sign in') + '</button>',
      button(joining ? 'Back to sign in' : 'Use an invitation', joining ? 'login' : 'join'),
    ) +
    '</form>' +
    (!joining ? '<p class="hint">First time here? Ask your organiser for an invitation code, then choose <strong>Use an invitation</strong>.</p>' : ''),
  );
}
const navIcons = {
  shelf: '<circle cx="10.7" cy="10.7" r="5.7"/><path d="m15 15 4.3 4.3"/>',
  mine: '<path d="M4 5.5h4.7c1.4 0 2.6.7 3.3 1.7.7-1 1.9-1.7 3.3-1.7H20V18h-4.7c-1.4 0-2.6.4-3.3 1.2-.7-.8-1.9-1.2-3.3-1.2H4zM12 7.5v11"/>',
  picks: '<path d="M12 19.5 5.8 13.7a4.2 4.2 0 0 1 5.9-6l.3.3.3-.3a4.2 4.2 0 0 1 5.9 6Z"/>',
  adult: '<circle cx="12" cy="8" r="3"/><path d="M5 19v-1.4a6 6 0 0 1 6-4.1h2a6 6 0 0 1 6 4.1V19"/>',
};
function mainNavButton(action, label, active, icon = false) {
  return '<button type="button" data-action="' + action + '"' +
    (active === action ? ' aria-current="page"' : '') + '>' +
    (icon ? '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + navIcons[action] + '</svg><span>' + label + '</span>' : label) +
    '</button>';
}
function render() {
  const mobile = el("mobile-nav");
  const active = ["adult", "mine", "picks"].includes(page) ? page : "shelf";
  mobile.hidden = !state;
  mobile.innerHTML = state ? [
    ["shelf", "Find books"], ["mine", "My books"], ["picks", "My picks"], ["adult", "Grown-ups"],
  ].map(([action, label]) => mainNavButton(action, label, active, true)).join("") : "";
  document.body.classList.toggle("has-bottom-nav", !!state);
  document.body.dataset.view = state ? page : "signed-out";
  el("menu").innerHTML = state
    ? controls(
        button(
          page === "adult" ? "Back to pick a book" : "Grown-ups",
          page === "adult" ? "shelf" : "adult",
        ),
        button("Sign out", "logout"),
      )
    : "";
  let html;
  if (!state) html = authentication();
  else if (page === "adult") html = adult();
  else if (page === "detail" && book(want))
    html = panel(
      pair(want, "Peek at this book") +
        "<p>" +
        esc(hooks[want] || "Would you like to read this story?") +
        "</p>" +
        controls(
          button("Hear about this book", "hear"),
          button("Ask to trade", "choose"),
          button("Maybe later", "shelf"),
        ),
    );
  else if (page === "choose") {
    const own = state.books.filter(
      (b) => b.available && b.owner === state.user.id,
    );
    html = panel(
      "<h2>Which book can you give away?</h2>" +
        (own.length
          ? cards(own, "give")
          : "<p>First, ask a grown-up to add a book you can give away.</p>" +
            button("Ask my grown-up", "adult")) +
        button("Maybe later", "shelf"),
    );
  } else if (page === "review")
    html = panel(
      '<h2>Ask your grown-up</h2><p>Your pick has not been sent. Ask a grown-up to check both books with you.</p><div class="pairview">' +
        pair(want, "You get") +
        pair(give, "You give") +
        "</div>" +
        controls(
          button("Review with my grown-up", "adult"),
          button("Choose again", "choose"),
        ),
    );
  else {
    const mine = page === "mine";
    html = '<nav class="desktop-shelf-tabs" aria-label="Book navigation">' + controls(
      mainNavButton("shelf", "Find a book", active),
      mainNavButton("mine", "My books", active),
      mainNavButton("picks", "My picks", active),
    ) + '</nav>';
    if (page === "picks") {
      html += panel(
        "<h2>My picks</h2>" +
          (give && want
            ? '<div class="pairview">' +
              pair(want, "You picked") +
              pair(give, "You chose to give") +
              "</div>" +
              button("Ask my grown-up", "review")
            : "<p>No unsent pick yet.</p>"),
      );
      for (const swap of state.swaps.filter(
        (s) => s.proposer === state.user.id || s.recipient === state.user.id,
      )) {
        const recipient = swap.recipient === state.user.id;
        const words = {
          pending: recipient
            ? "A family wants to trade."
            : "Waiting for a reply.",
          reserved: "Both grown-ups said yes. Bring both books to trade together.",
          completed: "You traded books!",
          expired: "No reply this time. You can pick another book.",
        };
        html += panel(
          '<div class="pairview">' +
            pair(recipient ? swap.give : swap.want, "You get") +
            pair(recipient ? swap.want : swap.give, "You give") +
            "</div><p>" +
            esc(words[swap.status] || "No trade this time.") +
            "</p>" +
            (recipient && swap.status === "pending"
              ? controls(
                  button("Ask my grown-up", "incoming", swap.id),
                  button("Maybe later", "shelf"),
                )
              : ""),
        );
      }
    } else {
      const available = state.books.filter(
        (b) => b.available && (mine ? b.owner === state.user.id : b.owner !== state.user.id),
      );
      html += "<h2>" + (mine ? "My books" : "Find a book") + "</h2>";
      if (mine) html += controls(button("Add a book with a grown-up", "adult"));
      if (available.length) {
        if (!mine) html += "<p>Tap a cover to peek inside. If you like it, pick a book you can trade.</p>";
        html += cards(available, mine ? "mine" : "look");
      } else if (state.user.role === "organiser") {
        html += panel("<p>No books to pick yet. Add your own books in <strong>Grown-ups</strong>, even before you invite other families.</p>");
      } else if (mine) {
        html += panel("<p>Your shelf is empty. Ask a grown-up to add a book you can trade.</p>" +
          button("Ask my grown-up", "adult"));
      } else {
        html += panel("<p>No books to pick just yet. Ask a grown-up to add a book, or look again when another family adds one.</p>" +
          button("Ask my grown-up", "adult"));
      }

    }
  }
  el("work").innerHTML = html;
  document.querySelector(".kidhero").hidden = page === "adult";
  updatePhotoEditor();
}
function inviteMessage({ token }) {
  return [
    "You're invited to join Book Exchange, our private book exchange for families.",
    "",
    "1. Open " + window.location.origin + "/ and choose Use an invitation.",
    "2. Paste this invitation code: " + token,
    "3. Choose your own username and a password of at least 12 characters, then tap Join the shelf.",
    "4. Open Grown-ups to add your first book.",
    "",
    "Keep the code private. It works once and expires 24 hours after it was created.",
  ].join("\n");
}
async function shareInvitation(action) {
  if (state?.user.role !== "organiser" || !invitation) return;
  const message = inviteMessage(invitation);
  if (action === "share-invite" && typeof navigator.share === "function") {
    try {
      await navigator.share({ text: message });
      return;
    } catch (error) {
      if (error.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(message);
    el("invite-feedback").textContent =
      "Copied. Open WhatsApp, paste it into the parent’s private chat, and send.";
  } catch {
    const field = el("invite-message");
    field.hidden = false;
    field.value = message;
    field.focus();
    field.select();
    el("invite-feedback").textContent =
      "Copy the selected message, then paste it into the parent’s private WhatsApp chat.";
  }
}
function adult() {
  const organiser = state.user.role === "organiser";
  let html =
    "<h2>Book exchange</h2><p>Signed in as " +
    esc(state.user.id) +
    " · " +
    esc(state.user.grade) +
    "</p>";
  if (organiser) {
    html += panel("<h3>Your family’s shelf</h3><p>Add a book before or after inviting families. It stays visible only to signed-in members of this group.</p>");
    html += listingEditor();
  }
  if (!organiser)
    html += panel('<h3>How a book exchange works</h3><ol class="guide-steps"><li>Add a book your family is ready to give away.</li><li>Your child picks two books: one to get and one to give. Review both books and approve the request with your own password.</li><li>The other grown-up also has to say yes. Both adults bring both books to the agreed handoff. The organiser confirms they were exchanged.</li></ol>');
  if (want && give)
    html += panel(
      '<h3>Review your child’s pick</h3><div class="pairview">' +
        pair(want, "Your family gets") +
        pair(give, "Your family gives") +
        "</div><p>Check both books and their condition. If both grown-ups approve, the books are traded for keeps at the handoff.</p>" +
        controls(
          button("Approve and send offer", "offer"),
          button("Discard this pick", "discard"),
        ),
    );
  html += "<h3>Exchanges</h3>";
  for (const s of state.swaps) {
    const actions = [];
    if (incoming === s.id) html += "<h3>Your child picked this pair</h3>";
    const proposed = s.status === "pending";
    const accepted = s.status === "reserved";
    if (s.recipient === state.user.id && proposed)
      actions.push(
        button("Approve this pair", "accept", s.id),
        button("Decline", "decline", s.id),
      );
    if (
      (s.proposer === state.user.id || s.recipient === state.user.id) &&
      (proposed || accepted)
    )
      actions.push(button("Cancel exchange", "cancel", s.id));
    if (
      (organiser ||
        s.proposer === state.user.id ||
        s.recipient === state.user.id) &&
      (proposed || accepted)
    )
      actions.push(button("Record offline cancellation", "offline", s.id));
    if (organiser && accepted)
      actions.push(
        button("Record no-show", "no-show", s.id),
        button("Confirm supervised handoff", "handoff", s.id),
      );
    html += panel(
      '<div class="pairview">' +
        pair(s.want, "Requested") +
        pair(s.give, "Offered") +
        "</div><p>" +
        esc(s.status) +
        "</p>" +
        controls(...actions),
    );
  }
  if (!state.swaps.length) html += "<p>No exchanges yet.</p>";
  if (!organiser) html += listingEditor();
  html +=
    "<h3>Manage books</h3>" +
    state.books
      .map(
        (b) =>
          "<div><strong>" +
          esc(b.title) +
          "</strong>" +
          controls(
            button("Report privately", "report", b.id),
            b.owner === state.user.id && b.available
              ? button("Edit book", "edit-book", b.id)
              : "",
            organiser || b.owner === state.user.id
              ? button("Remove book", "remove", b.id)
              : "",
          ) +
          "</div>",
      )
      .join("");
  if (organiser)
    html += panel(
      '<h3>Invite a family</h3><p>Create a single-use code. The family chooses its own username and password when they join.</p>' +
        '<form method="post" id="invite"><button>Create invitation</button></form>' +
        (invitation
          ? '<div class="invite-next"><h4 id="invitation-ready" tabindex="-1">Invitation ready</h4>' +
            '<p>Share this single-use code: <code>' + esc(invitation.token) + '</code>. It expires in 24 hours.</p>' +
                        '<p class="hint">Nothing is sent for you. Choose the parent’s private chat, not a group.</p>' +
            controls(button("Share invite via WhatsApp", "share-invite"), button("Copy invite message", "copy-invite")) +
            '<p class="hint">Choose WhatsApp in the share menu. On a computer, you can copy the message and open <a href="https://web.whatsapp.com/" target="_blank" rel="noopener noreferrer">WhatsApp Web</a>.</p>' +
            '<p id="invite-feedback" class="hint" role="status"></p>' +
            '<textarea id="invite-message" rows="6" aria-label="Invitation message to copy" readonly hidden></textarea></div>' 
          : '') +
        "<h3>Private reports</h3>" +
        (state.reports || [])
          .map(
            (r) =>
              "<p>" +
              esc(book(r.book)?.title || "Removed book") +
              " · " +
              esc(r.reason) +
              "</p>",
          )
          .join(""),
    );
  return (
    html +
    (!organiser ? controls(button("Delete my family account", "delete")) : "")
  );
}
function approve(action, data, title) {
  pending = { action, data };
  el("actionTitle").textContent = title;
  el("confirm").reset();
  el("confirm-status").textContent = "";
  const handoffChecks = el("handoffChecks");
  handoffChecks.hidden = handoffChecks.disabled = action !== "handoff";
  el("approval").showModal();
}
document.addEventListener("click", async (event) => {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const { action, id } = target.dataset;
  msg("");
  try {
    if (action === "share-invite" || action === "copy-invite") {
      await shareInvitation(action);
      return;
    }
    if (action === "edit-book" || action === "stop-editing") {
      editingBook = action === "edit-book" ? id : null;
      editorPhotos = ((editingBook && book(id)?.photos) || []).map((p) => ({
        ...p,
      }));
      render();
      document.querySelector("#list [name=title]").focus();
      return;
    }
    if (action === "logout") {
      editingBook = null;
      editorPhotos = [];
      await api("logout", {});
      clearDraft();
      invitation = incoming = null;
      page = "shelf";
      await refresh();
      return;
    }
    if (action === "hear") {
      if (!say(book(want).title + ". " + (hooks[want] || "")))
        msg(
          "No offline reading voice is available on this device. Ask a grown-up to read with you.",
        );
      return;
    }
    if (action === "discard") {
      clearDraft();
      page = "adult";
      msg("Your pick was discarded.");
    } else if (action === "incoming") {
      incoming = id;
      page = "adult";
    } else if (action === "look") {
      clearDraft();
      want = id;
      page = "detail";
    } else if (action === "give") {
      give = id;
      sessionStorage.setItem(draftKey(), JSON.stringify({ want, give }));
      page = "review";
    } else if (
      [
        "shelf",
        "mine",
        "picks",
        "choose",
        "adult",
        "review",
        "login",
        "join",
      ].includes(action)
    )
      page = action;
    else {
      const data =
        action === "offer"
          ? {
              want,
              give,
              wantRevision: book(want).revision,
              giveRevision: book(give).revision,
            }
          : ["remove", "report"].includes(action)
            ? { book: id }
            : action === "delete"
              ? {}
              : { swap: id };
      if (action === "report") {
        const reason = window.prompt(
          "Why are you reporting this book? Only the organiser can review your report.",
        );
        if (!reason?.trim()) return;
        data.reason = reason.trim();
      }
      approve(
        action,
        data,
        action === "handoff"
          ? "Confirm the two books changed hands under your supervision."
          : target.textContent,
      );
      return;
    }
    if (
      state &&
      ["shelf", "mine", "picks", "adult", "incoming"].includes(action)
    )
      await refresh();
    else render();
    el("work").focus();
  } catch (error) {
    msg(error.message);
  }
});
el("close").onclick = () => el("approval").close();
el("approval").addEventListener("cancel", (event) => {
  if (el("confirm-submit").disabled) event.preventDefault();
});
document.addEventListener("submit", async (event) => {
  if (event.target.getAttribute("method") === "dialog") return;
  event.preventDefault();
  const form = event.target,
    values = Object.fromEntries(new FormData(form));
  try {
    if (form.getAttribute("id") === "list") {
      if (readingPhotos) return;
      const { title, condition, language } = values;
      const data = {
        title,
        condition,
        language,
        photos: editorPhotos.map((p) => ({ ...p, label: p.label.trim() })),
      };
      if (editingBook) {
        data.book = editingBook;
        data.revision = book(editingBook).revision;
      }
      approve(
        editingBook ? "edit" : "list",
        data,
        (editingBook ? "Save changes to " : "Add to your shelf · ") + title,
      );
      return;
    }
    if (form.getAttribute("id") === "invite") {
      approve(
        "invite",
        {},
        "Enter your Book Exchange password to create a single-use invitation.",
      );
      return;
    }
    if (form.getAttribute("id") === "auth") {
      await api(page === "join" ? "join" : "login", values);
      page = "shelf";
      await refresh();
      if (!state) msg("Account ready. Sign in to open the shelf.");
      return;
    }
    if (form.getAttribute("id") !== "confirm" || !pending) return;
    const { action, data } = pending;
    if (action === "invite") {
      const status = el("confirm-status");
      const submit = el("confirm-submit");
      const field = form.elements.namedItem("password");
      if (submit.disabled) return;
      if (!values.password) {
        status.textContent = "Enter your Book Exchange sign-in password.";
        field.focus();
        return;
      }
      submit.disabled = el("close").disabled = true;
      status.textContent = "Creating invitation…";
      try {
        const result = await api("invite", { ...data, password: values.password });
        invitation = { token: result.token };
        pending = null;
        el("approval").close();
        form.reset();
        render();
        msg("Invitation ready. Nothing was sent.");
        const heading = el("invitation-ready");
        heading?.scrollIntoView?.({ block: "center" });
        heading?.focus();
      } catch (error) {
        field.value = "";
        status.textContent = error.status === 401
          ? "Confirmation failed. Use the password you signed in to Book Exchange with. If your session ended, sign in again."
          : error.message;
        field.focus();
      } finally {
        submit.disabled = el("close").disabled = false;
      }
      return;
    }
    pending = null;
    el("approval").close();
    form.reset();
    if (action === "handoff") {
      for (const field of ["adultsPresent", "conditionMatches", "permanent"])
        data[field] = values[field] === "on";
    }
    const result = await api(action, { ...data, password: values.password });
    if (action === "edit" || action === "list") {
      editingBook = null;
      editorPhotos = [];
    }
    if (action === "offer") clearDraft();
    if (action === "accept" || action === "decline") incoming = null;
    if (action === "delete") {
      clearDraft();
      invitation = incoming = null;
      page = "shelf";
    }
    await refresh();
    msg("Saved.");
  } catch (error) {
    msg(error.message);
  }
});
refresh().catch((error) => msg(error.message));
