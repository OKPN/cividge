# Repository Privacy Rules

The repository operator is a regular user of this software, not a public brand identity. Never commit personal or live deployment details to GitHub:

1. **No live deployment configs**: Keep `wrangler.toml` and `HANDOFF.md` untracked (`.gitignore`). Maintain only generic `wrangler.toml.example` templates.
2. **No real domains or relay names**: Use RFC 2606 / example placeholders (`example.com`, `example.org`, `relay-a.pages.dev`, `relay-b.pages.dev`, `your-worker.your-subdomain.workers.dev`) in docs, skills, templates, and tests.
3. **No real uploaded filenames or hashes**: Use generic fixtures such as `sample.webp`, `sample.mp4`, `sample.jpg`.
4. **No local paths or usernames**: Use `<workspace>/cividge` and `<workspace>/cividge-kv-worker` instead of machine-specific paths.
5. **No personal email addresses or secrets**: Never commit tokens, KV/Zone/Account IDs, private keys, or personal email addresses. Use GitHub `noreply` addresses for commits.

# Architectural Principles (Minimal Primitives & Equivalence)

Before adding any field, flag, storage key, endpoint, or branch, enforce these rules:

1. **Keep the 3 primitives closed (`Object`, `Link`, `Placement`)**: Express new features through existing primitives or dependent representations (e.g. `?preview=1`) first. Propose a new primitive only when existing ones provably cannot express the domain fact, and state why before implementing.
2. **One authority, derived projections**: `LinkBinding` and `ObjectLifecycle` DOs are the sole lifecycle authorities; Delivery KV and `localStorage` are disposable projections/caches. Never store two fields or keys encoding the same state—derive state in one place.
3. **No exceptions or hardcoded name lists**: Do not add short-name fallbacks, domain-suffix allowlists (e.g. hardcoding `.pages.dev`), implicit default-host fallbacks, or manual sync checkboxes. Classify behavior from observable protocol facts and explicit configuration.
4. **Treat equivalent elements equivalently**: Peer Links have no primary/alias hierarchy; Worker-verified delivery domains belong to `Link` (shared across storages), not to a specific storage backend; static relays follow one canonical `/r/<full-public-host>/<file>` rule.
5. **Retire legacy branches cleanly**: Always write a single canonical schema. Keep read-only compatibility shims at a single boundary function only while live data requires them, and delete dead fallbacks once verified unused.
