# Reviewing an add-on (template for the registry repo)

Joinery maintainers review every pull request. Library, tool and MCP add-ons
need **one** maintainer approval. Generative add-ons need **two**. CI checks
the count and refuses to merge without it. A maintainer never approves their
own add-on.

## CI checks (the pull request fails if one fails)

- [ ] The manifest passes `addons/schema/addon.schema.json` and Joinery's
      `problems()`. That covers the denylist cross-checks, credential-shaped
      values, and server name clashes.
- [ ] `example` is absent or false.
- [ ] The id is new, or the author is listed in `addons/<id>/OWNERS`.
- [ ] The version is higher than every published version of that id.
- [ ] `entry.package` is present and pinned. CI downloads it in a sandbox and
      checks its sha256.
- [ ] The icon is a local SVG or PNG under 64 KB. An SVG has no scripts and no
      external references.
- [ ] A generative add-on has two approvals from `@joinery/maintainers`.

## Maintainer checks

- [ ] **The kind is honest.** Nothing calls a generative model unless `kind`
      is `generative`, and every MCP tool that generates is listed in
      `generative.tools`.
- [ ] **The hosts are complete.** Read the source for URLs, and run the add-on
      once in the sandbox with network logging. Every host it contacts is
      declared.
- [ ] **It writes only where it says.** Writes stay inside the declared globs,
      and nothing writes outside the project, `.joinery/` or `.git/`.
- [ ] **Secrets stay out of sight.** They arrive only through the declared
      environment variables and are never logged or put in argv.
- [ ] **No undeclared telemetry, and no self-update.**
- [ ] **Libraries:** the adapter exists in Joinery. `library.licences` matches
      the library's terms. Attribution is right: CC-BY means `some` or
      `always`.
- [ ] **Generative:** `sends`, `to` and `cost` are accurate and in plain words,
      and `retention` links to the service's terms. The description doesn't
      claim to replace the tools.

## After merge

CI rebuilds `index.json`, signs it with Sigstore, and publishes both files. If
a published version later turns out to break these rules, add it to
`withdrawn` with the reason. Joinery then shows the version as withdrawn and
turns it off in projects on next open.
