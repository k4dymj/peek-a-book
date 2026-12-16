# Peek-a-Book community source

An invitation-only, self-hosted family book exchange. Children browse books and pick a possible exchange; adults approve both books and an organiser confirms the supervised handoff. Only invited families can see their own circle's shelf.

The community UI uses the name **Book Exchange** and neutral placeholder artwork. This export is not the hosted service. It intentionally has no live accounts, invitations, shelf data, book photos, site credentials, deployment configuration, or production artwork/fonts. Test accounts are generated locally on demand.

## Run the tests

Use Node.js 24.15 or later in the Node 24 release series:

```sh
npm ci
npm test
```

The tests run on loopback and create and remove their own synthetic data. They cover invitation redemption, family-only access, listings with photos and stripped metadata, the exchange, restart durability and backup recovery.

## Run locally

Start in this directory. Choose a new private data directory outside the checkout; never point a local instance at a real installation's data. These example settings apply only to a loopback test:

```sh
export PEEK_LOCAL_TEST=1
export PEEK_ORIGIN=http://127.0.0.1:3000
export PEEK_DATA_DIR="$HOME/book-exchange-local"
node ops/storage.mjs init
printf 'Choose an organiser password (16–72 bytes): '
IFS= read -rs PASS; printf '\n'
printf '%s' "$PASS" | node ops/storage.mjs organiser 'Adult Alias' 'Reading Circle'
unset PASS
npm start
```

Open http://127.0.0.1:3000. Sign in as the organiser to generate a single-use invitation. To exercise the family-facing listing flow, use the invitation in a separate browser session to create a family account with an invented family alias. Use photos with no actual family, school or location information when testing.

## Host your own instance

Use HTTPS and run a Node process behind a properly configured HTTPS reverse proxy. Bind the app privately; don't expose the Node listener outside the proxy. Set `PEEK_ORIGIN` to the public HTTPS origin, `PEEK_DOCROOT` to the absolute public document root, and `PEEK_DATA_DIR` to a separate private absolute path outside both the public root and this code checkout. Do not set `PEEK_LOCAL_TEST` in a hosted instance. Give the data directory only to the application user (mode 0700). Never copy a database, backups or session key to a document root.

Only initialise the state once. Retain that data directory on upgrades. `node ops/storage.mjs snapshot` creates a private checked backup; `node ops/storage.mjs migrate` takes a backup before a schema change. Recovery via `node ops/storage.mjs restore-to /absolute/path/to/snapshot.sqlite3` must target a new empty `PEEK_DATA_DIR`. Verify recovery on an isolated instance before any switch. Recovered sessions require a fresh sign-in.

This is small-circle software, not an assurance that a deployment is legally compliant or ready for public children's accounts. Use a made-up family alias; don't put children's names, school details or identifying photos in listings. Keep accounts invite-only, establish moderation and a backup retention policy, and verify access controls before enrolling families. Book and account deletion remains intentional; older private backups may retain deleted content until their retention expires.

## Licence

The application source is licensed under the GNU Affero General Public License, version 3 only (SPDX: `AGPL-3.0-only`). See [LICENSE](LICENSE). If you run a modified version for users over a network, follow the corresponding-source requirements in section 13 of the licence.

The neutral geometric placeholders were made for this source edition. No third-party font, original logo, brand illustration or book image is included. Dependencies keep their own licences. The licence does not grant rights to the original production artwork or imply the production service endorses a fork.
