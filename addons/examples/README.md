# Example add-on manifests

These are **documentation examples**, not add-ons to install. Each sets
`"example": true`: the community registry refuses them, and
`joinery addons install` installs one only with `--allow-example`, to try the
flow on a scratch project.

| File | Kind | Shows |
|---|---|---|
| `cc0-textures.addon.json` | library | A FOSS texture library you import from in the Add-ons hub (`origin: human-import`). |
| `generative-3d.addon.json` | generative | A made-up generative 3D service (`api.example-3d.invalid`): labelled Generative, what it sends where, cost, and the tools that stop for your approval on every call. |
| `local-tool.addon.json` | tool | A program already on your computer, run as a command, no network (`origin: custom-tool`). |

No example holds a real API key, package hash or endpoint for a generative
service. The format is described in `docs/addons/manifest.md`; the schema is
`addons/schema/addon.schema.json`.
