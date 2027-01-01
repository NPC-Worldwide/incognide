<p align="center">
  <img src="https://raw.githubusercontent.com/npc-worldwide/incognide/main/levi.PNG" alt="Incognide logo with Levi the dog howling at the moon" width="400" height="400">
</p>

<h1 align="center">Incognide</h1>

<p align="center">
  <strong>Explore the unknown and build the future.</strong>
</p>

<p align="center">
  <a href="https://github.com/npc-worldwide/incognide/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License"></a>
  <a href="https://enpisi.com/incognide"><img src="https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-lightgrey.svg" alt="Platforms"></a>
  <a href="https://github.com/npc-worldwide/incognide/releases"><img src="https://img.shields.io/github/v/release/npc-worldwide/incognide?include_prereleases" alt="Release"></a>
</p>

<p align="center">
  <a href="https://enpisi.com/incognide"><strong>Download for Linux, macOS, and Windows</strong></a>
</p>

---

Incognide unifies chat, code, documents, web browsing, and media into a tileable workspace with intelligent context and composable automations.

Built for seamless workflows, Incognide eliminates distractions and context switching. A path-based organization keeps your work structured naturally, while auto-saving workspaces let you resume any project exactly where you left off. No more juggling desktops, drowning in browser tabs, or hunting for scattered files.


### Highlights

- Write and run code, use terminals, build reusable workflows and tools that chain together natural language and templateable code through jinja execution templates.
- Browse the web, read and annotate PDFs, view 3D STL models, analyze data and create dashboards, compile LaTeX.
- Edit DOCX, XLSX, PPTX.
- Arrange chats, editors, PDFs, browsers, terminals, 3D viewers as your work evolves — each tab maintains independent state.
- Manage agents, have them run on scheduled jobs, edit team context, integrate with MCP Servers, approve or reject suggested memories, prune and evolve knowledge graphs.
- Schedule automated memory extraction, knowledge graph evolution, and context compression.
- Fine-tune text models using curated data from your conversations and memories.
- Built-in Pomodoro timer with programmable schedules and break enforcement.
---

## Setup

### 1. Install

Download the installer for your platform from [enpisi.com/incognide](https://enpisi.com/incognide), run it, and launch Incognide. Linux, macOS, and Windows are supported.

### 2. First launch — setup wizard

On first launch the wizard walks you through five steps:

1. **Welcome** — intro screen.
2. **Preferences** — theme (dark/light) and the data directory for teams, models, and configs (default `~/.incognide`).
3. **Defaults** — default web search engine, default terminal shell (auto-detected per platform: `system`/`zsh`/`bash` on mac/linux, `powershell` on Windows), and activity tracking opt-in (local only, used for next-action predictions).
4. **Usage path** — pick one of:
   - **No AI** — workspace only (files, code, browsers, terminals, docs, maps). No model calls.
   - **Cloud AI** — OpenAI / Anthropic / Gemini / etc. via API keys.
   - **Local AI** — Ollama / LM Studio / llama.cpp / oMLX running on your machine.
5. **Cloud keys** (cloud-ai path) or **Local models** (local-ai path). See step 3 below for details.

The wizard writes preferences to `localStorage` (theme, fonts, shortcuts, UI defaults) and settings to `~/.incogniderc` .

### 3. Connect a model provider

#### Local providers

The setup wizard (Local Models step) and the in-app Model Manager both probe these endpoints and binary locations:

<details>
<summary><b>Ollama</b> &nbsp;·&nbsp; port <code>11434</code></summary>

- **Detected by:** `ollama` in PATH; `/Applications/Ollama.app` on macOS
- **Start:** `open -a Ollama` (macOS) or `ollama serve` (Linux)
- **Stop:** `pkill -f 'ollama serve'`, or kill from the Windows system tray

</details>

<details>
<summary><b>LM Studio</b> &nbsp;·&nbsp; port <code>1234</code></summary>

- **Detected by:** `lms` in PATH; `/Applications/LM Studio.app` on macOS
- **Start:** `lms server start` if the `lms` CLI is present; otherwise the app launches and you start the server from the Developer tab
- **Stop:** `lms server stop`

</details>

<details>
<summary><b>llama.cpp</b> &nbsp;·&nbsp; port <code>8080</code></summary>

- **Detected by:** `llama-server`, `llama-cli`, or `koboldcpp` in PATH
- **Start:** requires a model path, so Incognide prints the exact command (`llama-server -m <model.gguf> --port 8080`) for you to run in a terminal
- **Stop:** `pkill -f llama-server`

</details>

<details>
<summary><b>oMLX</b> &nbsp;·&nbsp; port <code>8000</code> &nbsp;·&nbsp; macOS only</summary>

- **Detected by:** `omlx` in PATH; `/Applications/oMLX.app` on macOS
- **Start:** `open -a oMLX` launches the menu-bar app
- **Stop:** stop/start the server from its menu-bar icon

</details>

Each tile shows one of three states: **Running** (server responds), **Installed (not running)** (binary or app found but port is dead), or **Not found**. The Model Manager has Start/Stop buttons when the binary is installed; the exact command for each provider is listed in its chip above.

GGUF / GGML model files can be loaded directly without a server, but only if **llama.cpp or koboldcpp is installed** — the Model Manager's GGUF tab depends on that engine and shows "Not found" otherwise.

#### Cloud providers

Add API keys on the **Cloud keys** step of the wizard, or later in **Settings → Global Settings** or **Team Management → API keys**. Keys are stored in `~/.incogniderc` as `export <PROVIDER>_API_KEY=...`. The variable each provider reads is shown on its chip.

<details>
<summary><b>OrcaRouter</b> &nbsp;·&nbsp; <code>ORCAROUTER_API_KEY</code> &nbsp;·&nbsp; API key or OAuth</summary>

Try out almost 200 different models from 15 different providers with OrcaRouter using our [referral link](https://www.orcarouter.ai/ref/ref_900cb60d234853be6842)!

[OrcaRouter](https://www.orcarouter.ai) is a first-class provider, so it appears in the provider list and the model selector like any other. It offers two independent ways to connect, both shown in the OrcaRouter card in **Model Manager**:

| Choice | How it works | Credential |
|--------|--------------|------------|
| **OrcaRouter - API** | Paste an existing `sk-orca-…` key, or set `ORCAROUTER_API_KEY` in `~/.incogniderc`. | A key you already own. No network call is made to validate it; the first request settles it. |
| **OrcaRouter - Auth** | Click **Connect with OrcaRouter** — your browser opens the consent screen and the key comes back automatically (OAuth 2.0 + PKCE, S256, loopback redirect, no client secret). | A durable key issued to your own account. Reused until you revoke it; there is no refresh grant. |

Both paths produce the same durable API key, stored encrypted with Electron `safeStorage` in `$INCOGNIDE_HOME/orcarouter_credentials` (the same mechanism used for saved browser passwords). Revoke your access at any time from the [OrcaRouter console](https://www.orcarouter.ai/console/authorized-apps).

**Endpoints.** Inference and model discovery use `https://api.orcarouter.ai/v1` with the OpenAI wire format. Authentication uses a different origin, `https://www.orcarouter.ai`, at `/auth` and `/api/v1/auth/keys`. Self-hosted deployments can set `ORCA_BASE_URL` (shared origin, `/v1` is appended for inference) or the explicit `ORCA_AUTH_BASE_URL` / `ORCA_API_BASE_URL` overrides, which take precedence. Remote origins must be HTTPS; plain HTTP is accepted only for loopback.

</details>

<details>
<summary><b>API Route</b> &nbsp;·&nbsp; <code>API_ROUTE_API_KEY</code></summary>

Get your own key from [API Route](https://api-route.com) and save it as `API_ROUTE_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects API Route and uses `https://global.api-route.com/v1` for its OpenAI-compatible API. Add the detected provider, then expand its card to load the models available to your key; `gpt-6.1-sol` is the default model. API usage is billed separately by API Route.

</details>

<details>
<summary><b>cheapaimodel</b> &nbsp;·&nbsp; <code>CHEAPAIMODEL_API_KEY</code></summary>

Get your own key from [cheapaimodel](https://console.cheapaimodel.ai/keys) and save it as `CHEAPAIMODEL_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects cheapaimodel and uses `https://api.cheapaimodel.ai/v1` for its OpenAI-compatible API. Add the detected provider, then expand its card to load the models available to your key; `deepseek-v4-1-flash` is the default model. API usage is billed separately by cheapaimodel.

</details>

<details>
<summary><b>Standard Compute</b> &nbsp;·&nbsp; <code>STANDARDCOMPUTE_API_KEY</code></summary>

Get your own key from [Standard Compute](https://standardcompute.com) and save it as `STANDARDCOMPUTE_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects Standard Compute and uses `https://api.stdcmpt.com/v1` for its OpenAI-compatible API. Add the detected provider, then expand its card to load the models available to your key. The default model `StandardCompute` sends each request to the cheapest enabled model that can handle it, with automatic fallback; you can also pin a specific model id from the list.

</details>

<details>
<summary><b>Runcrate</b> &nbsp;·&nbsp; <code>RUNCRATE_API_KEY</code></summary>

Get your own key from the [Runcrate dashboard](https://runcrate.ai/dashboard/api-keys) and save it as `RUNCRATE_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects Runcrate and uses `https://api.runcrate.ai/v1` for its OpenAI-compatible API to open-weight models. Add the detected provider, then expand its card to load the models available to your key; `deepseek-ai/DeepSeek-V4.1-Flash` is the default model. API usage is billed separately by Runcrate ([docs](https://runcrate.ai/docs/models/overview)).

</details>

<details>
<summary><b>Synap</b> &nbsp;·&nbsp; <code>SYNAP_API_KEY</code></summary>

Get your own key from [Synap](https://synap402.com) and save it as `SYNAP_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects Synap and uses `https://synap402.com/v1` for its OpenAI-compatible API; the default model `synap-v1` auto-routes each request to whichever model Synap serves can handle it, billed at that model's price. Synap is operated by Linkrra and is independent of Incognide; your prompts and key go directly to Synap under its own terms, the same as any other cloud provider listed here. API usage is billed separately by Synap.

</details>

<details>
<summary><b>MartLLM</b> &nbsp;·&nbsp; <code>UBERLLM_API_KEY</code></summary>

Get your own key from [MartLLM](https://martllm.com/signup?ref=agent:incognide) and save it as `UBERLLM_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects MartLLM and uses `https://api.martllm.com/v1` for its OpenAI-compatible API to models from many vendors (DeepSeek, Google, Qwen, Mistral and others). Add the detected provider, then expand its card to load the models available to your key; `deepseek/deepseek-v4-flash` is the default model. API usage is billed separately by MartLLM ([models and prices](https://martllm.com/models)).

</details>

<details>
<summary><b>onomeo</b> &nbsp;·&nbsp; <code>ONOMEO_API_KEY</code></summary>

Get your own key from [onomeo](https://onomeo.com/dashboard) and save it as `ONOMEO_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects onomeo and uses `https://onomeo.com/v1` for its OpenAI-compatible API to models from several vendors (DeepSeek, Anthropic, OpenAI and others). Add the detected provider, then expand its card to load the models available to your key; `deepseek-v4.1-flash` is the default model. API usage is billed separately by onomeo ([pricing](https://onomeo.com/pricing)).

</details>

<details>
<summary><b>Impact Relay</b> &nbsp;·&nbsp; <code>IMPACT_RELAY_API_KEY</code></summary>

Get your own key from [Impact Relay](https://impact-relay.com/api-keys) and save it as `IMPACT_RELAY_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects Impact Relay and uses `https://api.impact-relay.com/v1` for its OpenAI-compatible API to models from several vendors (OpenAI, Anthropic, Google, xAI and others). Add the detected provider, then expand its card to load the models available to your key; `deepseek-v4.1-flash-free` is the default model. API usage is billed separately by Impact Relay ([models and prices](https://impact-relay.com/models)).
<summary><b>Requesty</b> &nbsp;·&nbsp; <code>REQUESTY_API_KEY</code></summary>

Get your own key from [Requesty](https://app.requesty.ai/api-keys) and save it as `REQUESTY_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects Requesty and uses `https://router.requesty.ai/v1` for its OpenAI-compatible API to models from many vendors (OpenAI, Anthropic, Google, DeepSeek and others), routed to the first party providers. Add the detected provider, then expand its card to load the models available to your key; `openai/gpt-4o-mini` is the default model. For EU data residency, add a custom provider with `https://router.eu.requesty.ai/v1` and the same key. API usage is billed separately by Requesty ([docs](https://docs.requesty.ai)).

</details>

<details>
<summary><b>AIGROW</b> &nbsp;·&nbsp; <code>AIGROW_API_KEY</code></summary>

Get your own key from [AIGROW](https://aigrow.gg/dashboard/api) and save it as `AIGROW_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects AIGROW and uses `https://aigrow.gg/v1`, an OpenAI-compatible API to Claude, GPT, Gemini, Grok, Qwen and Kimi models from an independent reseller. Add the detected provider, then expand its card to load the models; `claude-haiku-5.5` is the default model. API usage is prepaid, with no free tier, and billed separately by AIGROW ([docs](https://aigrow.gg/ai-api/guide)).

</details>

<details>
<summary><b>Atlara</b> &nbsp;·&nbsp; <code>ATLARA_API_KEY</code></summary>

Get your own key from [Atlara](https://cloud.atlara.ai) and save it as `ATLARA_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects Atlara and uses `https://api.atlara.ai/v1`, a local-first, OpenAI-compatible API: the Atlara desktop app runs open models on your own computer, and the same API serves open models (DeepSeek, GLM, Qwen) and Claude, GPT and Gemini in the cloud with one key. Add the detected provider, then expand its card to load the models available to your key; `DeepSeek-V4.1-Flash` is the default model (model IDs are case-sensitive). API usage is billed separately by Atlara ([docs](https://cloud.atlara.ai/docs)).

</details>

<details>
<summary><b>Straitly</b> &nbsp;·&nbsp; <code>STRAITLY_API_KEY</code></summary>

Get your own key from [Straitly](https://straitly.ai/app/keys) and save it as `STRAITLY_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects Straitly and uses `https://api.straitly.ai/v1` for its OpenAI-compatible API to 100+ models from several vendors (Anthropic, OpenAI, Google, xAI, DeepSeek and others). Add the detected provider, then expand its card to load the models available to your key; `openai/gpt-4o-mini` is the default model. API usage is billed separately by Straitly ([models](https://straitly.ai/models) · [docs](https://straitly.ai/docs)).

</details>

<details>
<summary><b>WorldRouter</b> &nbsp;·&nbsp; <code>WORLDROUTER_API_KEY</code></summary>

Get your own key from [WorldRouter](https://worldrouter.ai/dashboard/api-keys) and save it as `WORLDROUTER_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects WorldRouter and uses `https://inference-api.worldrouter.ai/v1` for its OpenAI-compatible API to models from multiple vendors (Anthropic, OpenAI, Google, DeepSeek, Zhipu, Moonshot, MiniMax and others). Add the detected provider, then expand its card to load the models available to your key; `claude-sonnet-5-5` is the default model. API usage is billed separately on a pay-as-you-go basis by WorldRouter ([models](https://worldrouter.ai/models) · [docs](https://worldrouter.ai/docs/quickstart)).

</details>

<details>
<summary><b>bf16.ai</b> &nbsp;·&nbsp; <code>BF16_API_KEY</code></summary>

Get your own key from [bf16.ai](https://bf16.ai) and save it as `BF16_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects bf16.ai and uses `https://api.bf16.ai/v1` for its OpenAI-compatible API serving open-weight models (DeepSeek, Qwen, GLM, Kimi) and smart-router aliases (`bf16/auto`). Add the detected provider, then expand its card to load the available models; `deepseek/deepseek-v4.1-flash-uncensored` is the default model. API usage is billed separately by bf16.ai ([models](https://bf16.ai/models) · [docs](https://bf16.ai/docs)).

</details>

<details>
<summary><b>TrustedRouter</b> &nbsp;·&nbsp; <code>TRUSTEDROUTER_API_KEY</code></summary>

Get your own key from [TrustedRouter](https://trustedrouter.com/console/api-keys?utm_source=incognide) and save it as `TRUSTEDROUTER_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects TrustedRouter and uses `https://api.trustedrouter.com/v1` for its OpenAI-compatible API to models from many vendors (Anthropic, OpenAI, Google, xAI, DeepSeek, Qwen, Moonshot, Z.ai, Mistral, Meta, MiniMax and others). Add the detected provider, then expand its card to load the live chat model list; `deepseek/deepseek-v4-flash` is the default model. API usage is billed separately by TrustedRouter ([models](https://api.trustedrouter.com/v1/models) · [docs](https://trustedrouter.com/docs?utm_source=incognide)).
<summary><b>Hopscotch</b> &nbsp;·&nbsp; <code>HOPSCOTCH_API_KEY</code></summary>

Get your own key from [Hopscotch](https://platform.hopscotchlabs.ai/keys) and save it as `HOPSCOTCH_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects Hopscotch and uses `https://api.hopscotchlabs.ai/v1` for its OpenAI-compatible API to 500+ models from several vendors (Anthropic, Google, Moonshot, Z.ai and others). Model ids name the serving provider, such as `z-ai/glm-5.3` or `anthropic/claude-sonnet-5-5`. Add the detected provider, then expand its card to load the models available to your key; `z-ai/glm-5.3` is the default model. This entry covers chat models; Hopscotch also serves embeddings at `/v1/embeddings` (for example `cohere/embed-english-v3.0`), but this entry does not set Hopscotch up for embeddings. API usage is billed separately by Hopscotch ([docs](https://docs.hopscotchlabs.ai/integrations/overview)).
<summary><b>Infer</b> &nbsp;·&nbsp; <code>INFER_API_KEY</code></summary>

Get your own key from [Infer](https://infer.flow7.org/app#/keys) and save it as `INFER_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects Infer and uses `https://infer.flow7.org/v1` for its OpenAI-compatible API to models from several labs (Anthropic, OpenAI, Google, xAI and others). Each model ID ends in the route it uses: `:low-cost`, `:balanced`, `:stable` or `:official` (for example `infer/claude-opus-5-5:low-cost`). Add the detected provider, then expand its card to load the chat models available to your key (image and video generation models are left out); `infer/gpt-6.2-sol:low-cost` is the default model. API usage is billed separately by Infer ([models and prices](https://infer.flow7.org/models) · [docs](https://infer.flow7.org/docs)).

</details>

<details>
<summary><b>Nodecode</b> &nbsp;·&nbsp; <code>NODECODE_API_KEY</code></summary>

Get your own key from [Nodecode](https://nodecode.ai/account/keys) and save it as `NODECODE_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects Nodecode and uses `https://api.nodecode.ai/v1` for its OpenAI-compatible API. Add the detected provider, then expand its card to load the chat model; `nodecode-cyber-v1`, an uncensored DeepSeek V4.1 Flash for coding and authorized security testing, is the default model. API usage is billed separately by Nodecode ([docs](https://nodecode.ai/docs/cyber)).

</details>

<details>
<summary><b>Voight</b> &nbsp;·&nbsp; <code>VOIGHT_API_KEY</code></summary>

Get your own key from [Voight](https://dashboard.voight.xyz/keys) and save it as `VOIGHT_API_KEY` in Global Settings or `~/.incogniderc`. Restart Incognide after changing environment variables. Model Manager detects Voight and uses `https://gateway.voight.xyz/v1` for its OpenAI-compatible API to open and commercial models. Add the detected provider, then expand its card to load the models; model ids have the form `<maker>/<model>`, such as `qwen/qwen4-35b-a3b`.

</details>

**Models.** The model dropdown is populated from `GET /v1/models` with your own key, so it reflects what your workspace can actually call. Each AI input filters that catalog by capability: text chat keeps only models advertising a text endpoint, attaching an image narrows the list to models that declare image input, and embeddings, image generation, video and rerank use their own dedicated filters. A model that does not declare a required capability is never offered, and a selection that stops being compatible is cleared rather than kept. If discovery fails, a small verified fallback list is shown and labelled as degraded.


### 4. Data directory

Incognide stores teams, NPCs, jinxes, memories, knowledge graphs, and model configs under the data directory you picked in step 2 (default `~/.incognide`). Changing it in **Settings → Global Settings → Default Directory** updates `~/.incogniderc`'s `INCOGNIDE_DATA_DIRECTORY`.

### 5. Troubleshooting

- Click on the window manager icon in the bottom left (in between the dark/light mode theme toggle and the incognide icon that launches a new window) and you will be able to see the window manager. From there, you can access the frontend and backend logs . Reviewing these may help you diagnose your issue, and when submitting issues to this repo, including directly from these logs will be most helpful to isolate and provide fixes.


---

## Table of Contents

- [Office & Productivity](#office--productivity)
- [Development](#development)
- [3D & Media](#stl--viewer)
- [Research & Knowledge Management](#research--knowledge-management)
- [Model Training & Fine-tuning](#model-training--fine-tuning)
- [AI Chat & Agents](#ai-chat--agents)
- [Focus & Productivity](#focus--productivity)
- [Settings & Customization](#settings--customization)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [Setup](#setup)
- [Development Setup](#development-setup)
- [Community](#community)
- [License](#license)

---

## Office & Productivity

### Document Editing

Create and edit Office documents directly in Incognide without needing external applications or cloud services.

**Word Documents (DOCX)** - Full rich text editing with formatting, tables, and images:

![DOCX and XLSX Editing](https://raw.githubusercontent.com/npc-worldwide/incognide/main/gh_images/docx.png)

**Spreadsheets (XLSX & CSV)** - Edit data with formula support and cell formatting:

![CSV Editing](https://raw.githubusercontent.com/npc-worldwide/incognide/main/gh_images/csv.png)

**Presentations (PPTX)** - View and edit PowerPoint presentations:

![PPTX Editing](https://raw.githubusercontent.com/npc-worldwide/incognide/main/gh_images/pptx.png)

### PDF Management

Read, annotate, and analyze PDF documents with AI assistance.

**Highlight & Annotate** - Mark up PDFs with highlights that persist across sessions:

![PDF Highlighting](https://raw.githubusercontent.com/npc-worldwide/incognide/main/gh_images/pdf_highlight.png)


### File Management

**Folder Explorer** - Drag any folder from the sidebar into a pane to open a dedicated file browser:

![Folder contents](https://raw.githubusercontent.com/npc-worldwide/incognide/main/gh_images/folder_explorer.png)

**Disk Usage Analyzer** - Visualize what's taking up space on your drives:

![Disk usage open by clicking on the folder option drop down](https://raw.githubusercontent.com/npc-worldwide/incognide/main/gh_images/disk_usage_1.png)
![Disk usage pane showing usage breakdown](https://raw.githubusercontent.com/npc-worldwide/incognide/main/gh_images/disk_usage_2.png)

### Web Browsing

Browse the web alongside your documents and chat with AI about what you're viewing.

**Integrated Browser** - No need to switch to a separate browser window:

![AI Web Browsing](https://raw.githubusercontent.com/npc-worldwide/incognide/main/gh_images/browse_and_chat.png)

---

## Development

### Code Editing

Write code with syntax highlighting, run scripts, and compile documents.

**Code Editor and script execution** - Syntax highlighting for Python, JavaScript, TypeScript, and more. Vim, Emacs, and Nano keybinding modes with a toggleable cheat sheet. Run Python scripts directly and see output inline:

![script execution](https://raw.githubusercontent.com/npc-worldwide/incognide/main/gh_images/script_execution.png)

**LaTeX Compilation** - Write and compile LaTeX documents with PDF generation launching a pane.

![latex compilation](https://raw.githubusercontent.com/npc-worldwide/incognide/main/gh_images/latex.png)


### Git Integration

**Git Manager** - Stage, commit, and manage branches without leaving Incognide:

![git manager](https://raw.githubusercontent.com/npc-worldwide/incognide/main/gh_images/git_manager.png)

---


## STL Viewer

View 3D models directly in Incognide.

*Features:*
- Orbit, pan, and zoom with mouse controls
- Wireframe, axes, and grid toggles in the pane header
- Quick axis views (X, Y, Z) for front/side/top perspectives
- Adjustable mesh color and opacity
- Screenshot export of the current viewport
- Model info: triangle count, vertex count, and bounding box dimensions

![git manager](https://raw.githubusercontent.com/npc-worldwide/incognide/main/gh_images/stl_viewer.png)


### Cloud Sync & Account

**Sign In** - Create an account to sync your conversations and settings.

**End-to-End Encryption** - All synced data is encrypted with your passphrase before leaving your device. Your passphrase never leaves your machine.

### macOS Permissions

On macOS, manage permissions for camera, microphone, and screen capture from Settings. Required for voice input and screenshot features.


---

## Development Setup

Incognide is an Electron + React frontend with a Python Flask backend powered by [npcpy](https://github.com/npc-worldwide/npcpy). The UI uses [npcts](https://github.com/npc-worldwide/npcts), a React component library.

### Prerequisites

- [npcpy](https://github.com/npc-worldwide/npcpy) - Core Python library
- [npcts](https://github.com/npc-worldwide/npcts) - React component library (installed via npm)
- Node.js 16+ and npm
- Ollama (optional, for local models)

### Setup

**Option 1: Manual setup**
```bash
git clone https://github.com/npc-worldwide/incognide.git
cd incognide
npm install
```

**Option 2: Via npcsh** (installs to `~/.incognide`)
```bash
npcsh> /incognidev
```

### Running

```bash
python incognide_serve.py   # Backend
npm run dev                   # Frontend (Vite)
npm start                     # Electron
```

---

## Community

- **Discord**: [Join us](https://discord.gg/XrjTFmDAna)
- **Issues & Bugs**: [GitHub Issues](https://github.com/npc-worldwide/incognide/issues)
- **Discussions**: [GitHub Discussions](https://github.com/npc-worldwide/incognide/discussions)
- **NPC Ecosystem**: [npcpy](https://github.com/npc-worldwide/npcpy) | [npcsh](https://github.com/npc-worldwide/npcsh) | [npcts](https://github.com/npc-worldwide/npcts)

---

## License

Incognide is licensed under the MIT License. See the [LICENSE](LICENSE) file for details.
