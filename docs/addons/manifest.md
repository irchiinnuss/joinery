# Add-on manifest

An add-on is one JSON file, `addon.json`, checked against
`addons/schema/addon.schema.json` (JSON Schema 2020-12). On top of the schema,
`joinery/addons.py` (`problems()`) enforces the rules that need the policy. The
decision record is ADR 0097.

Validate a manifest locally:

```sh
uv run joinery addons info path/to/addon.json --project path/to/game
```

## Fields

| Field | Required | Notes |
|---|---|---|
| `schema` | yes | Always `1`. |
| `example` | no | `true` marks a documentation example. The registry refuses examples. |
| `id` | yes | Lower case with dots and dashes, 3–64 characters. Stable and never reused. |
| `name` | yes | Up to 48 characters, sentence case. |
| `version` | yes | Semver. A new version is a new review. |
| `author` | yes | `{ "name", "url"? }`. The URL must be https. |
| `homepage` | yes | https only. |
| `licence` | yes | The SPDX licence of the add-on's own code. |
| `kind` | yes | `tool`, `mcp`, `library` or `generative` (below). |
| `summary` | yes | One line, up to 140 characters, shown on the hub card. |
| `description` | no | Shown on the detail page. |
| `icon` | no | A relative `.svg` or `.png` path inside the add-on's folder. Never a URL. |
| `permissions` | yes | Below. All five keys are always present, so nothing is implied. |
| `generative` | generative only | What it sends, to whom, the cost model, retention, and which tools generate. |
| `library` | library only | The licences items carry, whether credit is needed, and item kinds. |
| `entry` | yes | How it runs: `mcp`, `cli` or `library`. |
| `config` | no | Settings the user fills in. Secrets are allowed, and kept privately. |
| `outputs` | yes | `origin` (`custom-tool` or `human-import`) and `domains`. |

### Kinds

- **`tool`**: a local program run by a `cli` entry. Its outputs are
  `origin: custom-tool`.
- **`mcp`**: a non-generative MCP server, `mcp` entry. Its outputs are
  `custom-tool`.
- **`generative`**: anything that runs a generative model, local or remote.
  It needs the `generative` block. An MCP entry must list each generating tool
  in `generative.tools`. The user's install is their approval for that
  project (ADR 0097): while the add-on stays installed, turned on and its
  reviewed manifest intact, Journeyman may call those tools, and reach exactly
  the hosts in `permissions.network.hosts`, without a stop. Turning it off,
  removing it or editing the manifest ends that at once; its tools and hosts
  then stop again, and only the user's own
  `joinery approve generation <server>/<tool> --by <name>` releases one call
  (ADR 0095). Its outputs are `custom-tool`, with the add-on id and
  `generative = true` in `joinery.lock`.
- **`library`**: a FOSS asset library. It must use a `library` entry with no
  MCP and `imports_assets: true`, and its outputs are `origin: human-import`.
  Only the user imports from it, in the Add-ons hub. Its hosts become asset
  sites for agents in that project.

The schema ties these together. A non-generative kind can't set
`permissions.generative` or carry a `generative` block. Only libraries import
assets. An `mcp` entry means `permissions.mcp: true` and nothing else does.

### Permissions

```json
"permissions": {
  "network": { "hosts": ["api.example-3d.invalid"] },
  "mcp": true,
  "writes": ["art/generated/example-3d/**"],
  "generative": true,
  "imports_assets": false
}
```

- `network.hosts`: exact host names, lower case. No wildcards, IPs or ports.
  An empty list means the add-on works offline. A non-generative add-on may not
  list a host on the generative denylist, and only a library may list an asset
  site.
- `mcp`: whether agents can call it as an MCP server.
- `writes`: project-relative globs. Absolute paths, `..`, `.joinery/` and
  `.git/` are refused.
- `generative`: must be `true` exactly when `kind` is `generative`.
- `imports_assets`: must be `true` exactly for libraries.

### Entry

```json
"entry": {
  "type": "mcp",
  "server": "example-3d",
  "command": "uvx",
  "args": ["example-3d-mcp==0.1.0"],
  "package": { "registry": "pypi", "name": "example-3d-mcp", "version": "0.1.0", "sha256": "<64 hex>" }
}
```

- `mcp`: `server` (the name agents see, which must not clash with a preferred
  tool's server), `command`, `args`, and an optional pinned `package`. The
  registry requires `package` for anything it distributes.
- `cli`: `command`, `args`, and an optional pinned `package`. A program the
  user already has (Aseprite, say) needs no package.
- `library`: `api.base_url`, `api.search`, `api.item`, and `api.adapter`, the
  name of an importer adapter that ships with Joinery. Libraries never ship
  code of their own.

Never put a secret in `args`. Settings reach the entry only as the environment
variables named in `config[].env`.

### Config

```json
"config": [
  { "key": "api_key", "label": "API key", "kind": "secret", "required": true, "env": "EXAMPLE_3D_API_KEY" },
  { "key": "style", "label": "Default style", "kind": "choice", "choices": ["realistic", "low-poly"], "default": "low-poly" }
]
```

- `kind` is `secret`, `text`, `choice` or `bool`. A `secret` must name `env`
  and may not have a `default`. A `choice` needs `choices`.
- The user sets values in the hub or with
  `joinery addons configure <id> --project P`, which reads one JSON object on
  stdin. Secrets go to a private file outside the project
  (`~/.config/joinery/addon-secrets.json`, mode 0600). Plain values go to
  `.joinery/addons/<id>/config.json`. Neither goes to `joinery.toml`.
- A manifest containing anything shaped like a credential is refused.

### Outputs

`origin` is `custom-tool` for tool, mcp and generative add-ons, and
`human-import` for libraries. It is never `tool-created`. `domains` uses the
setup menu's domains (`engine`, `3d`, `materials`, `2d`, `audio`).

## What the hub shows before install

Everything in `joinery addons info` (`addons.summary`):

- kind and the "Generative" label;
- author, homepage and licence;
- hosts contacted, files written, the MCP server name;
- for generative add-ons: what it sends, to whom, the cost model, and the tools
  that generate. The hub's review says "Installing lets Journeyman use <name>
  to generate in this project without asking each time" above its one Install
  button: installing is the approval;
- for libraries: the item licences and whether credit is needed;
- what the outputs are recorded as, and the manifest hash.

## Examples

`addons/examples/`: a CC0 texture library, a made-up generative 3D service and
a local Aseprite tool. All are marked `"example": true`.
