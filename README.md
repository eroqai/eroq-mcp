# eroq MCP server: AI video and image generation from Claude, Cursor and ChatGPT

[![eroqai/eroq-mcp MCP server](https://glama.ai/mcp/servers/eroqai/eroq-mcp/badges/score.svg)](https://glama.ai/mcp/servers/eroqai/eroq-mcp)

**eroq (eroq.ai) is a private, uncensored AI image and video generator with its own engines; free to start with 40 credits, no card.**

<p align="center">
  <img src="assets/eroq-video.gif" width="560" alt="A fast cut of videos made on eroq, under the eroq VIDEO title">
</p>

This repository documents eroq's **MCP server for AI video and image generation**: a hosted, remote server at **`https://eroq.ai/mcp`** (Streamable HTTP) that lets Claude, Cursor, Claude Code, VS Code or ChatGPT make videos, images, speech and songs from a chat. Sign in with OAuth (no key to paste) or send an API key. It is listed in the [official MCP Registry](https://registry.modelcontextprotocol.io/v0/servers?search=ai.eroq/eroq) as `ai.eroq/eroq` and on [Glama](https://glama.ai/mcp/connectors/ai.eroq/eroq).

Prices and the tool list below were read from eroq's live API on **18 December 2026**.

- [Connect it](#connect-it): [Claude](#claude-and-claude-desktop) · [Claude Code](#claude-code) · [Cursor](#cursor) · [VS Code](#vs-code) · [ChatGPT](#chatgpt) · [any MCP client](#any-other-mcp-client)
- [Tools](#tools) · [What it makes](#what-it-makes) · [What it costs](#what-it-costs) · [Other AI video MCP servers](#other-ai-video-mcp-servers-compared) · [FAQ](#faq)

## Connect it

| Client | Fastest way |
| --- | --- |
| Claude (web and Desktop) | Settings → Connectors → Add custom connector → `https://eroq.ai/mcp`, or [this link](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=eroq&connectorUrl=https%3A%2F%2Feroq.ai%2Fmcp) |
| Claude Code | `claude mcp add --transport http eroq https://eroq.ai/mcp` |
| Cursor | [`configs/cursor-mcp.json`](configs/cursor-mcp.json) in `~/.cursor/mcp.json` |
| VS Code | [`configs/vscode-mcp.json`](configs/vscode-mcp.json) in `.vscode/mcp.json` |
| ChatGPT | Developer mode → new app → `https://eroq.ai/mcp`, OAuth |
| Local (stdio), with a key | `npx -y @eroq/cli mcp` with `EROQ_API_KEY` set |

You need an eroq account: [create one free](https://eroq.ai), 40 credits to start, no card. With OAuth, each app gets its own revocable key, listed as `<App> (connected)` under [your API keys](https://eroq.ai/dashboard/keys).

### Claude and Claude Desktop

**Remote, no key.** Settings → Connectors → Add custom connector, URL `https://eroq.ai/mcp` (or open [the prefilled link](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=eroq&connectorUrl=https%3A%2F%2Feroq.ai%2Fmcp)). Click Add, then Connect, sign in to eroq and Allow. In a chat, switch eroq on from the tools menu.

**Local, with a key.** Needs Node 18 or later. Copy [`configs/claude_desktop_config.json`](configs/claude_desktop_config.json) into Claude Desktop's config file with your key, then restart Claude Desktop:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "eroq": {
      "command": "npx",
      "args": ["-y", "@eroq/cli", "mcp"],
      "env": { "EROQ_API_KEY": "eroq_sk_YOUR_KEY" }
    }
  }
}
```

The local server also saves every image, clip and song as a file in its working folder. The file holds your key: keep it out of any repository.

### Claude Code

```bash
# Remote, OAuth: then /mcp → eroq → Authenticate
claude mcp add --transport http eroq https://eroq.ai/mcp

# Remote, with your key
claude mcp add --transport http eroq https://eroq.ai/mcp --header "Authorization: Bearer $EROQ_API_KEY"

# Local through the CLI (media saved as files in your project)
claude mcp add eroq --env EROQ_API_KEY=$EROQ_API_KEY -- npx -y @eroq/cli mcp
```

When you sign in, eroq shows what the app may do and creates a key just for it, which you can revoke at any time:

<p align="center"><img src="assets/mcp-consent.webp" width="520" alt="The eroq page that opens for Claude Code: generate images, video clips and speech billed to the workspace, see the balance, models, voices and characters, then Allow Claude Code or Cancel"></p>

### Cursor

[`configs/cursor-mcp.json`](configs/cursor-mcp.json) in `~/.cursor/mcp.json` (every project) or `.cursor/mcp.json` (one project):

```json
{ "mcpServers": { "eroq": { "url": "https://eroq.ai/mcp" } } }
```

Then Cursor Settings → MCP: eroq shows "Needs login"; click it, sign in to eroq and Allow. To use a key instead, [`configs/cursor-mcp-with-key.json`](configs/cursor-mcp-with-key.json) reads it from `EROQ_API_KEY`. One-click buttons for each app are on [eroq.ai/mcp](https://eroq.ai/mcp).

### VS Code

[`configs/vscode-mcp.json`](configs/vscode-mcp.json) in `.vscode/mcp.json`, then Start on the eroq entry and sign in when VS Code asks:

```json
{ "servers": { "eroq": { "type": "http", "url": "https://eroq.ai/mcp" } } }
```

### ChatGPT

On a ChatGPT plan with developer mode (Plus, Pro, Business, Enterprise, Edu): switch on Developer mode in the settings, create a new app with the URL `https://eroq.ai/mcp` and Authentication set to OAuth, sign in to eroq, then pick eroq from the developer-mode tools in a chat. Step by step: [use eroq in ChatGPT](https://eroq.ai/blog/use-eroq-in-chatgpt).

### Any other MCP client

- Remote: `https://eroq.ai/mcp`, Streamable HTTP, stateless. OAuth 2.1 with discovery (the server answers `401` with the metadata your client needs), or `Authorization: Bearer eroq_sk_…`.
- Local: `npx -y @eroq/cli mcp` (stdio), key in `EROQ_API_KEY`.
- Registry entry: [`server.json`](server.json), the same file published to the MCP Registry.

Check what your key gets, for free: `./scripts/list-tools.sh` (needs `curl` and `jq`).

## Tools

| Tool | What it does | Cost |
| --- | --- | --- |
| `generate_video` | Starts a clip from a prompt or a start image on any of eroq's video engines | Credits per second (below) |
| `get_video_status` | Polls a clip until it is ready; a failed render refunds itself | Free |
| `generate_image` | Renders an image from a prompt or reference images and returns it | Credits per image |
| `get_image_status` | Polls an image job when a slow render hands back a job id | Free |
| `generate_speech` | Text to speech (MP3): catalog voices, your cloned voices, a character's voice | Credits per 100 characters |
| `generate_music` | A song with vocals from one sentence, or your style and lyrics | Credits per 30 s |
| `get_music_status` | Polls a song until the MP3 is ready | Free |
| `enhance_prompt` | Turns a rough draft into an engine-grade prompt | Free |
| `make_edit` | Cuts your clips on a song's beats in a style and answers a studio link | Free |
| `list_models` | Every model with its price and the plan it needs | Free |
| `list_voices`, `list_characters`, `get_account` | Voices, your characters, your balance | Free |
| `list_flows`, `create_flow`, `edit_flow`, `run_flow`, `get_flow_run` | Your saved automations | Free, except the renders a run makes |
| `gpu` | Rents a cloud GPU machine prepared with Blender, billed by the second | Credits per hour, said before launch |

Every tool is a thin client of eroq's public API ([docs](https://eroq.ai/docs/mcp)): same prices, same limits, same credits as the studio. Video and songs are asynchronous: the assistant starts the job, then polls until the file is ready.

Things to ask once it is connected:

- "Make a 5-second vertical clip of a red kite over the dunes at sunset, with eroq Motion One at 480p."
- "List eroq's video models with their price per second and pick the cheapest one that does 1080p."
- "Write a 30-second voiceover for this product and say it with a warm female voice."

## What it makes

The same engines as the eroq studio, called from your assistant. A few renders made on eroq:

<table>
<tr>
<td align="center" valign="top"><img src="assets/motion-one-fpv-dive.gif" width="260" alt="An FPV dive down between skyscrapers"><br><sub>eroq Motion One: an FPV dive between towers</sub></td>
<td align="center" valign="top"><img src="assets/motion-one-jellyfish.gif" width="260" alt="A glowing jellyfish drifting over a desert road at sunset"><br><sub>eroq Motion One: a jellyfish over a desert road</sub></td>
<td align="center" valign="top"><img src="assets/motion-phone-rooftop.gif" width="150" alt="Two friends dancing on a rooftop, filmed on a phone"><br><sub>eroq Motion Phone: a rooftop dance</sub></td>
<td align="center" valign="top"><img src="assets/seedance-2-5-lighthouse.gif" width="150" alt="A lighthouse bursting into fireworks at night"><br><sub>Seedance 2.5 on eroq</sub></td>
</tr>
</table>

`list_models` returns the same catalogue the studio's model picker shows, with each price:

<p align="center"><img src="assets/studio-video-engines.webp" width="640" alt="The eroq studio's video model picker: eroq Motion Phone, HappyWan, Flux 3.1 Video, eroq Motion One, Seedance 2.5, Veo 3.1, Seedance 2.0, Hailuo 3, Runway Gen-4.5 and more, each with its resolution and credits per second"></p>

## What it costs

Prices are in credits, read from [`GET https://eroq.ai/v1/models`](https://eroq.ai/v1/models) (public, no key) on 18 December 2026. Credits cost from $9.99 for 1,000 (Starter pack) to $99.99 for 12,000 (Scale pack); plans lower the rate further. The dollar figures below use those two packs.

| Engine | Credits per second | $ per second (Starter → Scale pack) | Plan |
| --- | --- | --- | --- |
| eroq Motion One (eroq's own engine, uncensored, sound) | 10 at 480p · 29 at 768p · 40 at 1080p · 47 at 2K | $0.10 → $0.083 at 480p | Every account (2K: Creator) |
| eroq Motion Phone (phone-style clips, uncensored) | 20 at 768p · 31 at 1080p · 38 at 2K | $0.20 → $0.17 at 768p | Every account |
| Seedance 2.0 Mini | 15 at 480p · 32 at 720p | $0.15 → $0.125 at 480p | Every account |
| Veo 3.1 Lite (no audio / with audio) | 13 / 22 at 720p · 22 / 34 at 1080p | $0.13 → $0.11 at 720p | Every account |
| Seedance 2.0 Fast | 23 at 480p · 52 at 720p | $0.23 → $0.19 at 480p | Hobby |
| Wan 3 | 22 at 480p · 43 at 720p · 85 at 1080p | $0.22 → $0.18 at 480p | Hobby |
| Veo 3.1 Fast (no audio / with audio) | 34 / 43 at 720p · 43 / 51 at 1080p | $0.34 → $0.28 at 720p | Hobby |
| Seedance 2.0 | 29 at 480p · 64 at 720p · 158 at 1080p · 329 at 4K | $0.29 → $0.24 at 480p | Creator |
| Seedance 2.5 (up to 30 s) | 44 at 480p · 98 at 720p | $0.44 → $0.37 at 480p | Creator |
| Veo 3.1 (no audio / with audio) | 85 / 169 at 720p and 1080p · 169 / 254 at 4K | $0.85 → $0.71 at 720p | Creator |

Images: 10 credits on eroq's own engines (`eroq-uncensored`, `eroq-one`), 20 on `eroq-phone-uncensored`, 31 to 124 on named models such as Nano Banana Pro, GPT Image 2.5 and Seedream 5.0 Pro. `list_models` gives the full, current list with prices, so the assistant can choose by price; models come and go, and that list is the source of truth.

A failed or abandoned render refunds itself. Credits never expire.

## Other AI video MCP servers, compared

Read on each maker's own page on 18 December 2026. We make eroq, so read our row with that in mind, and check the others' pages before you choose.

| Server | Endpoint or install | Sign-in | Billing |
| --- | --- | --- | --- |
| **eroq** | `https://eroq.ai/mcp`, or `npx -y @eroq/cli mcp` | OAuth, or an API key | Prepaid credits, no plan needed; ~20 video engines plus images, speech and songs |
| Runway | `https://mcp.runwayml.com/mcp` | Runway account | Runway credits; Standard plan $15 a month |
| Higgsfield | `https://mcp.higgsfield.ai/mcp` | Higgsfield account | Plan credits; Starter $19 a month |
| fal.ai | `https://mcp.fal.ai/mcp-relay` | OAuth | Each model's API price |
| Black Forest Labs | `https://mcp.bfl.ai` | BFL account | Credits at $0.01 |
| VideoGen | `https://mcp.videogen.io/mcp`, or `npx -y @videogen/mcp` | OAuth, or a key | Pro $19 a month, billed yearly |
| Pictory | `https://mcp.pictory.ai/mcp` | Pictory account | AI credits per video minute |
| Replicate | `https://mcp.replicate.com`, or `npx -y replicate-mcp` | API token | Each model's price |
| Shotstack | `https://mcp.shotstack.io/` | OAuth, or a key | Pay as you go per render minute |

The full comparison, with prices per second and community servers for Kling and Luma, is [Best AI video MCP servers (December 2026)](https://eroq.ai/blog/best-ai-video-mcp-servers).

## Content and privacy, plainly

- eroq's own engines (eroq Motion One, eroq Motion Phone, `eroq-uncensored`…) follow one written policy rather than a blanket content filter: fiction only; nothing involving minors, no real identifiable people without consent, nothing illegal ([policy](https://eroq.ai/legal/aup)). Named third-party engines (Seedance, Veo, Wan…) keep their providers' moderation.
- Private mode (`private: true`) on eroq's own engines keeps no file and no library entry of the render: an image comes back once, inline; a clip through a temporary link whose file is deleted 30 minutes after upload. The assistant you call eroq from keeps its own usage policy and its own chat history.
- A refused request answers before anything is charged.

## FAQ

### Is there an MCP server for AI video generation?

Yes. eroq runs one at `https://eroq.ai/mcp`: add the URL to Claude, Cursor, VS Code or ChatGPT, sign in, and ask for a clip. Runway, Higgsfield, fal and Replicate run their own (see the table above).

### Do I need an API key?

No. Claude, Claude Code, Cursor, VS Code and ChatGPT sign you in with OAuth. A key (`eroq_sk_…`, from [eroq.ai/dashboard/keys](https://eroq.ai/dashboard/keys)) is only for the local stdio server or clients without OAuth.

### Is it free?

New accounts get 40 credits with no card: four images on eroq's own engines, for example. A 5-second clip costs more (50 credits on eroq Motion One at 480p), so video starts with a pack, from $9.99 for 1,000 credits. Listing models, polling jobs and enhancing prompts are free.

### Which video models can it use?

All of eroq's video engines: its own (eroq Motion One, eroq Motion Phone) and named ones such as Seedance 2.5, Seedance 2.0, Veo 3.1 and Wan 3. Ask the assistant to run `list_models` for the current list with prices.

### Can it make images, voice and music too?

Yes: `generate_image`, `generate_speech` and `generate_music`, on the same credits.

## Links

- eroq: [eroq.ai](https://eroq.ai) · MCP page: [eroq.ai/mcp](https://eroq.ai/mcp) · Docs: [eroq.ai/docs/mcp](https://eroq.ai/docs/mcp) · Pricing: [eroq.ai/pricing](https://eroq.ai/pricing)
- Guide: [Generate AI video in Claude with MCP](https://eroq.ai/blog/generate-ai-video-in-claude-with-mcp)
- API examples in curl, Python and Node: [eroqai/eroq-api-examples](https://github.com/eroqai/eroq-api-examples)
- Seedance 2.0 and 2.5 API prices and examples: [eroqai/seedance-2-api](https://github.com/eroqai/seedance-2-api)
- n8n nodes: [eroqai/n8n-nodes-eroq](https://github.com/eroqai/n8n-nodes-eroq)

## License

The configs, the scripts and the local server (`bin/eroq.mjs`, the same file as [`@eroq/cli`](https://www.npmjs.com/package/@eroq/cli) on npm) are [MIT](LICENSE). The remote server at `https://eroq.ai/mcp` is eroq's hosted service.
