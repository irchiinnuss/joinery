# Joinery Asset Factory

Optional generative asset add-on for Joinery powered by your own **Google Colab GPU runtime**.

## Install (user-only)

From your own terminal (never by an agent):

```sh
uv run joinery addons install addons/asset_factory/addon.json --project ~/games/my-game --by "Your Name"
```

Then start [Joinery_Asset_Factory_Colab.ipynb](colab/Joinery_Asset_Factory_Colab.ipynb) on Google Colab, copy the printed HTTPS URL and bearer token, and configure the add-on (secrets are stored in your OS keychain, never in `joinery.toml`):

```sh
echo '{"endpoint_url":"https://<your-tunnel>.trycloudflare.com","auth_token":"<token>"}' \
  | uv run joinery addons configure joinery.asset-factory --project ~/games/my-game
```

## Capabilities

- **2D & textures**: `generate_image`, `generate_texture` (FLUX.1 via ComfyUI; alpha & seamless edge validation).
- **3D meshes**: `generate_mesh` (TRELLIS.2 / Hunyuan3D / TripoSR; GLB triangle & material budget checks).
- **Rigging & animation**: `rig_character` (UniRig / Mesh2Motion / Rigify for quadrupeds, birds, humanoids) and `generate_animation` (Mesh2Motion / UniMate; skeleton + named clip checks).
- **Audio**: `generate_music` (ACE-Step) and `generate_sfx` (Stable Audio Open; clipping, RMS loudness & loop-boundary checks).
- **Refinement & job control**: `refine_asset`, `factory_status`, `job_status`, `job_cancel`, `job_result`.

## Provenance, licensing & offline safety

- Every downloaded asset writes a `<asset>.provenance.json` sidecar recording `origin: "custom-tool"`, model version, licence, commercial-use posture, seed, reference SHA-256s, GPU tier, and compute time.
- Disabling (`joinery addons disable joinery.asset-factory`) or removing (`joinery addons remove joinery.asset-factory`) revokes generation permissions immediately in `joinery/hook.py` while keeping all accepted assets and provenance intact offline.
