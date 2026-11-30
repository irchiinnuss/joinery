# 0101. A custom endpoint for the agent: a local or self-hosted LLM, per project or for every project

Status: accepted by the user (2026-11-30), with the goal "you can connect Ollama or other stuff". Builds on the API profiles of `joinery connect configure`
(`joinery/api_profiles.py`) and the agent-agnostic gate of [0006](0006-agent-agnostic-enforcement.md).

## Context

Users want the agent to think with a model they run themselves (a local server, a
LiteLLM or vLLM proxy, a company gateway) instead of the provider's own. API profiles
already let Codex and opencode use an OpenAI-compatible API, but only globally and not
for Claude Code, and only from the start screen.

This is an LLM for the coding agent, not asset generation: Rule Zero is unaffected.
Assets are still made in the project's tools, and the gate judges every call the same
way whatever model the agent thinks with.

## Decision

- **One endpoint per project, or one for every project** (`joinery endpoint
  show|set|clear --project P --scope project|global`, `joinery/custom_endpoint.py`). The
  project's wins over the global one. It names the API shape it speaks
  (`anthropic` or `openai`), its base URL and the model; a key is optional.
- **Keys live in the keychain only** (`joinery/secret_store.py`, accounts
  `endpoint:global` and `endpoint:project:<hash>`). The settings file
  (`~/.config/joinery/endpoints.json`, 0600) holds no key. A key reaches the CLI on
  stdin and the agent through its environment, never argv. Without a keychain a key
  can't be saved (nothing is written).
- **Every session of a host uses it** when `joinery chat` runs without an explicit
  `--profile` (`bridge/provider_process.endpoint_for`): the main turn, chat tasks,
  roles and the reviewer alike.
  - Claude Code (anthropic kind): `ANTHROPIC_BASE_URL`, the model in
    `ANTHROPIC_MODEL` and its family defaults, `ANTHROPIC_AUTH_TOKEN` (the key or a
    placeholder). The user's real credentials (`ANTHROPIC_API_KEY`,
    `CLAUDE_CODE_OAUTH_TOKEN`, cloud switches) are unset for that session, and the
    user's settings `env` / `apiKeyHelper` aren't passed, so they never go to the
    custom endpoint.
  - Codex (openai kind): the same provider config as an API profile.
  - opencode (either kind): a `joinery` provider in `OPENCODE_CONFIG_CONTENT`.
  - Gemini CLI can't use one: the connection says so in plain words.
- **The model list is the endpoint's model**, with the hint "Custom endpoint · host".
- **The app edits it in Settings → Agent → Custom endpoint**
  (`app/src/views/settings/AgentSessions.svelte`, `app/src-tauri/src/agent_config.rs`).
  It takes effect from the agent's next start.

- **Presets for the servers people run**: Ollama, LM Studio, llama.cpp server, vLLM,
  OpenRouter, LiteLLM proxy, and Other (OpenAI- or Anthropic-compatible). Settings shows
  plainly what the project's agent can do with each: opencode and Codex use
  OpenAI-compatible servers (Ollama included); Claude Code needs the Anthropic format
  (Ollama 0.14 and newer, or a proxy such as LiteLLM); Gemini CLI can't use one.
- **Local servers are found**: `joinery endpoint detect` asks Ollama (`/api/tags`) and
  LM Studio (`/v1/models`) on this computer; `joinery endpoint models` lists any
  endpoint's models; `joinery endpoint test` sends one tiny request and says the
  latency and model, or why it failed (`joinery/endpoint_probe.py`). No retries, no
  redirects, no proxies, and never a credential but the endpoint's own.
- **All the endpoint's models are offered**: a session lists them (the configured one
  the default) and the composer's picker groups them under the endpoint's name.
- **Plain http only nearby**: loopback and private networks need no TLS; plain http to
  any other host is saved with a warning. Local servers need no key.

## Consequences

- A project's own Claude settings (`.claude/settings.local.json` `env`) still load and
  could override the endpoint's variables; that is the project's choice.
- Changing the address keeps no stored key: the key is entered again (or none), so a
  key never follows a new address.
