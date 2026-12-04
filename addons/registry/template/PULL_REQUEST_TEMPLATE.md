<!-- Template for the registry repo's .github/PULL_REQUEST_TEMPLATE.md -->

## Add-on

- id and version:
- kind (tool / mcp / library / generative):
- What it does, and why the tools in Joinery can't do it:

## Source and pinning

- Where the pinned package's source lives:
- How to reproduce `entry.package.sha256`:

## Generative add-ons only

- When would someone reach for this only as a last resort?
- What it sends, to whom, and the cost model (as in the manifest):
- Link to the service's data and retention terms:

## Library add-ons only

- Link to the library's licence page:
- Does the library's API give each item's own licence? (Joinery records it per file.)
- Which Joinery importer adapter does `entry.api.adapter` name?

## Checklist

- [ ] I ran `joinery addons info addons/<id>/<version>/addon.json --project <a game>` and it validates.
- [ ] `example` is absent or false.
- [ ] Every host the code contacts is in `permissions.network.hosts`.
- [ ] Secrets are read only from the declared environment variables, never argv.
- [ ] I read REVIEWING.md.
