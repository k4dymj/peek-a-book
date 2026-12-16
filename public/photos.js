"use strict";

const conditionNotes = {
  "Like new": "No visible wear",
  Good: "Light wear, all pages intact",
  "Well loved": "Visible wear, all pages intact and readable",
};
let editingBook = null;
let editorPhotos = [];
let readingPhotos = false;

function photoURL(photo) {
  return photo.data
    ? "data:image/jpeg;base64," + photo.data
    : "/api/photo/" + encodeURIComponent(photo.id);
}

function bookCover(b) {
  const cover = b.photos?.find((photo) => photo.cover) || b.photos?.[0];
  return cover
    ? '<span class="kidcover imagecover"><img loading="lazy" src="' +
        esc(photoURL(cover)) +
        '" alt="' +
        esc(cover.label) +
        '"></span>'
    : picture(b);
}

function gallery(b) {
  if (!b?.photos?.length) return "";
  return (
    '<div class="photo-strip">' +
    b.photos
      .map(
        (photo) =>
          '<button type="button" data-view-photo="' +
          esc(photo.id) +
          '" aria-label="View ' +
          esc(photo.label) +
          '"><img loading="lazy" src="' +
          esc(photoURL(photo)) +
          '" alt=""><span>' +
          esc(photo.label) +
          "</span></button>",
      )
      .join("") +
    "</div>"
  );
}

function options(list, current) {
  return list
    .map(
      (name) =>
        "<option" +
        (name === current ? " selected" : "") +
        ">" +
        esc(name) +
        "</option>",
    )
    .join("");
}

function listingEditor() {
  const b = editingBook && book(editingBook);
  const condition = b?.condition || "Good";
  return panel(
    "<h3>" +
      (b ? "Edit book" : "Add a book") +
      '</h3><form id="list"><label>Book title <input required maxlength="70" name="title" value="' +
      esc(b?.title) +
      '"></label>' +
      '<label>Condition <select required name="condition">' +
      options(Object.keys(conditionNotes), condition) +
      '</select></label><p id="condition-help">' +
      esc(conditionNotes[condition]) +
      "</p>" +
      '<label>Book language <select required name="language">' +
      options(["English", "Sinhala", "Tamil"], b?.language || "English") +
      "</select></label>" +
      "<fieldset><legend>Book photos</legend><p>Show the cover, spine, pages or signs of wear. Keep faces, names and school details out of the frame.</p>" +
      '<div id="photo-editor"></div><div class="photo-inputs"><label>Take a photo<input type="file" accept="image/*" capture="environment" id="camera-photo"></label>' +
      '<label>Choose photos<input type="file" accept="image/*" multiple id="choose-photos"></label></div><p id="photo-feedback" role="status">Add up to four photos.</p></fieldset>' +
      controls(
        "<button>" +
          (b ? "Save book changes" : "Add to my shelf") +
          "</button>",
        b ? button("Cancel editing", "stop-editing") : "",
      ) +
      "</form>",
  );
}

function updatePhotoEditor() {
  const target = el("photo-editor");
  if (!target) return;
  target.innerHTML = editorPhotos
    .map(
      (photo, i) =>
        '<div class="edit-photo"><img alt="" src="' +
        esc(photoURL(photo)) +
        '"><div>' +
        '<label>Photo label <input required maxlength="60" data-photo-label="' +
        i +
        '" value="' +
        esc(photo.label) +
        '"></label>' +
        '<label class="cover-radio"><input type="radio" name="display-cover" data-photo-cover="' +
        i +
        '" ' +
        (photo.cover ? "checked" : "") +
        "> Display as cover</label>" +
        '<button type="button" class="quiet" data-remove-photo="' +
        i +
        '">Remove photo</button></div></div>',
    )
    .join("");
  for (const node of document.querySelectorAll(
    "#camera-photo,#choose-photos,#list button[type=submit],#list .actions button:first-child",
  ))
    node.disabled =
      readingPhotos || (node.type === "file" && editorPhotos.length >= 4);
}

async function resizePhoto(file) {
  if (file.size > 20 * 1024 * 1024)
    throw Error("Choose a source photo smaller than 20 MiB.");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    let scale = Math.min(
      1,
      960 / Math.max(img.naturalWidth, img.naturalHeight),
    );
    const canvas = document.createElement("canvas");
    for (let attempt = 0; attempt < 5; attempt++) {
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.82),
      );
      if (!blob) throw Error();
      if (blob.size <= 180 * 1024) {
        const dataURL = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        return dataURL.split(",")[1];
      }
      scale *= Math.min(0.85, Math.sqrt((180 * 1024) / blob.size) * 0.95);
    }
    throw Error();
  } catch {
    throw Error("This photo could not be prepared. Try a smaller JPEG or PNG.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

document.addEventListener("input", (event) => {
  const input = event.target;
  if (input.matches("[data-photo-label]"))
    editorPhotos[Number(input.dataset.photoLabel)].label = input.value;
});
document.addEventListener("change", async (event) => {
  const input = event.target;
  if (input.matches("#list [name=condition]"))
    el("condition-help").textContent = conditionNotes[input.value];
  if (input.matches("[data-photo-cover]"))
    editorPhotos.forEach(
      (p, i) => (p.cover = i === Number(input.dataset.photoCover)),
    );
  if (!input.matches("#camera-photo,#choose-photos")) return;
  const files = Array.from(input.files);
  input.value = "";
  const editor = input.closest("form"),
    feedback = el("photo-feedback");
  if (!files.length || readingPhotos) return;
  if (editorPhotos.length + files.length > 4) {
    feedback.textContent = "Choose up to four photos in total.";
    return;
  }
  readingPhotos = true;
  updatePhotoEditor();
  feedback.textContent = "Preparing photos…";
  try {
    const prepared = [];
    for (const [i, file] of files.entries()) {
      const first = editorPhotos.length + i === 0;
      prepared.push({
        data: await resizePhoto(file),
        label: first ? "Front cover" : "Book detail",
        cover: first,
      });
    }
    if (editor.isConnected) editorPhotos.push(...prepared);
    feedback.textContent = "Check each photo label and choose the cover.";
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    readingPhotos = false;
    updatePhotoEditor();
  }
});
document.addEventListener("click", (event) => {
  const target = event.target.closest("[data-remove-photo],[data-view-photo]");
  if (!target) return;
  if (target.hasAttribute("data-remove-photo")) {
    const [removed] = editorPhotos.splice(
      Number(target.dataset.removePhoto),
      1,
    );
    if (removed?.cover && editorPhotos.length) editorPhotos[0].cover = true;
    updatePhotoEditor();
    return;
  }
  const found = state.books
    .flatMap((b) => b.photos || [])
    .find((p) => p.id === target.dataset.viewPhoto);
  if (!found) return;
  el("photo-large").src = photoURL(found);
  el("photo-large").alt = found.label;
  el("photo-caption").textContent = found.label;
  el("photo-view").showModal();
});
