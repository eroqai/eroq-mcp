#!/usr/bin/env node
/* eslint-disable no-console -- a CLI talks through stdout */
/**
 * eroq — the eroq.ai API in your terminal, zero dependencies.
 *
 *   eroq login                store your API key (~/.config/eroq/config.json)
 *   eroq image "prompt"       render an image to a local file
 *   eroq video "prompt"       render a clip (polls until done)
 *   eroq speech "text"        text-to-speech to an MP3
 *   eroq music "idea"         a song with vocals to an MP3 (polls until done)
 *   eroq mcp                  stdio MCP server for Claude Code, Codex, …
 *
 * `eroq mcp` speaks newline-delimited JSON-RPC on stdio and mirrors the
 * remote server at https://eroq.ai/mcp — same tool names, but media lands
 * as files in the working directory, which is what coding agents want.
 */

import { chmodSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import process from 'node:process'

const BASE_URL = (process.env.EROQ_API_URL || 'https://eroq.ai').replace(/\/$/, '')
const CONFIG_PATH = join(homedir(), '.config', 'eroq', 'config.json')
const VERSION = '0.2.0'

// ---- config -----------------------------------------------------------------

function readConfig() {
  try {
    return JSON.parse(readFileSync(CONFIG_PATH, 'utf8'))
  }
  catch { return {} }
}

function writeConfig(config) {
  mkdirSync(dirname(CONFIG_PATH), { recursive: true })
  writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n')
  chmodSync(CONFIG_PATH, 0o600)
}

function apiKey() {
  return process.env.EROQ_API_KEY || readConfig().apiKey || ''
}

function requireKey() {
  const key = apiKey()
  if (!key) {
    die('No API key. Run "eroq login" (create a key at https://eroq.ai/dashboard/developers) or set EROQ_API_KEY.')
  }
  return key
}

// ---- API client -------------------------------------------------------------

class ApiError extends Error {
  constructor(message, status, code) {
    super(message)
    this.status = status
    this.code = code
  }
}

async function api(path, { method = 'GET', body, binary = false } = {}) {
  const response = await fetch(BASE_URL + path, {
    method,
    headers: {
      'Authorization': `Bearer ${requireKey()}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      'User-Agent': `eroq-cli/${VERSION}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) {
    let message = `HTTP ${response.status}`
    let code = 'http_error'
    try {
      const data = await response.json()
      message = data?.error?.message ?? message
      code = data?.error?.code ?? code
    }
    catch { /* non-JSON error body */ }
    throw new ApiError(message, response.status, code)
  }
  if (binary) {
    return {
      buffer: Buffer.from(await response.arrayBuffer()),
      spent: response.headers.get('x-credits-spent'),
      remaining: response.headers.get('x-credits-remaining'),
    }
  }
  return response.json()
}

// ---- shared generation flows (CLI commands and MCP tools both use these) ----

const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms))
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)

function extFor(contentType) {
  if (!contentType) return 'bin'
  if (contentType.includes('webp')) return 'webp'
  if (contentType.includes('png')) return 'png'
  if (contentType.includes('jpeg')) return 'jpg'
  if (contentType.includes('mp4')) return 'mp4'
  if (contentType.includes('webm')) return 'webm'
  if (contentType.includes('mpeg')) return 'mp3'
  return contentType.split('/')[1] ?? 'bin'
}

/** Persist one generation item ({url} or {b64_json}) and return the path. */
async function saveItem(item, outPath, defaultName) {
  const ext = extFor(item.content_type)
  const file = resolve(outPath || `${defaultName}.${ext}`)
  if (item.url) {
    const media = await fetch(item.url)
    if (!media.ok) throw new ApiError(`Could not download ${item.url} (HTTP ${media.status})`, media.status, 'download_failed')
    writeFileSync(file, Buffer.from(await media.arrayBuffer()))
  }
  else if (item.b64_json) {
    writeFileSync(file, Buffer.from(item.b64_json, 'base64'))
  }
  else {
    throw new ApiError('The response carried no media.', 500, 'empty_response')
  }
  return { file, url: item.url }
}

async function generateImage({ prompt, model, negative, ref, aspect, out, onTick, timeoutMs = 10 * 60_000 }) {
  const body = { prompt }
  if (model) body.model = model
  if (negative) body.negative_prompt = negative
  if (ref) body.references = [ref]
  if (aspect) body.aspect = aspect
  // Async like video: 202 + one job per take, poll until it resolves
  const submitted = await api('/v1/images/generations', { method: 'POST', body })
  const jobId = submitted.jobs?.[0]?.id
  if (!jobId) throw new ApiError('The render could not be queued — you have not been charged.', 502, 'generation_failed')

  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await sleep(2_500)
    const status = await api(`/v1/images/generations/${jobId}`)
    if (status.status === 'succeeded') {
      const saved = await saveItem(status.data?.[0] ?? {}, out, `eroq-image-${stamp()}`)
      return { ...saved, id: jobId, usage: status.usage }
    }
    if (status.status === 'failed') {
      throw new ApiError(`Render failed: ${status.error?.message ?? 'unknown error'} (you were refunded).`, 502, 'generation_failed')
    }
    onTick?.()
  }
  throw new ApiError(`Still processing after ${Math.round(timeoutMs / 60_000)} min — poll it yourself: GET /v1/images/generations/${jobId}`, 504, 'generation_timeout')
}

async function generateVideo({ prompt, model, seconds, aspect, shot, ref, out, onTick, timeoutMs = 10 * 60_000 }) {
  const body = { prompt }
  if (model) body.model = model
  if (seconds) body.seconds = seconds
  if (aspect) body.aspect = aspect
  if (shot) body.shot = shot
  if (ref) body.references = [ref]
  const job = await api('/v1/videos/generations', { method: 'POST', body })

  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await sleep(5_000)
    const status = await api(`/v1/videos/generations/${job.id}`)
    if (status.status === 'succeeded') {
      const saved = await saveItem(status.data?.[0] ?? {}, out, `eroq-video-${stamp()}`)
      return { ...saved, id: job.id, usage: status.usage }
    }
    if (status.status === 'failed') {
      throw new ApiError(`Render failed: ${status.error?.message ?? 'unknown error'} (you were refunded).`, 502, 'generation_failed')
    }
    onTick?.()
  }
  throw new ApiError(`Still processing after ${Math.round(timeoutMs / 60_000)} min — poll it yourself: GET /v1/videos/generations/${job.id}`, 504, 'generation_timeout')
}

async function generateSpeech({ text, voice, model, speed, expressiveness, out }) {
  const body = { input: text, voice: voice || 'aria' }
  if (model) body.model = model
  if (speed) body.speed = speed
  if (expressiveness !== undefined) body.expressiveness = expressiveness
  const { buffer, spent, remaining } = await api('/v1/audio/speech', { method: 'POST', body, binary: true })
  const file = resolve(out || `eroq-speech-${stamp()}.mp3`)
  writeFileSync(file, buffer)
  return { file, usage: spent ? { credits_spent: Number(spent), credits_remaining: Number(remaining) } : undefined }
}

/** A song: Simple (one sentence in `prompt`) or Custom (style + lyrics).
 *  Async like video — one job per take, each saved to its own MP3. */
async function generateMusic({ prompt, style, lyrics, title, instrumental, seconds, takes, model, out, onTick, timeoutMs = 20 * 60_000 }) {
  const body = { n: takes || 1 }
  if (prompt) body.prompt = prompt
  if (style) body.style = style
  if (lyrics) body.lyrics = lyrics
  if (title) body.title = title
  if (instrumental) body.instrumental = true
  if (seconds) body.seconds = seconds
  if (model) body.model = model
  const song = await api('/v1/music/generations', { method: 'POST', body })
  const pending = new Map((song.jobs ?? []).map(job => [job.id, job.take]))
  if (!pending.size) throw new ApiError('The song could not be started — you have not been charged.', 502, 'generation_failed')

  const files = []
  const failures = []
  let usage
  const deadline = Date.now() + timeoutMs
  while (pending.size && Date.now() < deadline) {
    await sleep(8_000)
    for (const [id, take] of [...pending]) {
      const status = await api(`/v1/music/generations/${id}`)
      if (status.status === 'succeeded') {
        const name = out && song.jobs.length > 1 ? out.replace(/(\.mp3)?$/i, `-take${take}.mp3`) : out
        files.push((await saveItem(status.data?.[0] ?? {}, name, `eroq-song-${stamp()}-take${take}`)).file)
        usage = status.usage
        pending.delete(id)
      }
      else if (status.status === 'failed') {
        failures.push(`take ${take}: ${status.error?.message ?? 'unknown error'} (refunded)`)
        pending.delete(id)
      }
    }
    onTick?.()
  }
  if (pending.size) throw new ApiError(`Still rendering after ${Math.round(timeoutMs / 60_000)} min — poll it yourself: GET /v1/music/generations/${[...pending.keys()][0]}`, 504, 'generation_timeout')
  if (!files.length) throw new ApiError(`Song failed: ${failures.join('; ')}`, 502, 'generation_failed')
  return { files, failures, title: song.title, usage }
}

// ---- argument parsing -------------------------------------------------------

const FLAG_ALIASES = {
  m: 'model', model: 'model',
  s: 'seconds', seconds: 'seconds',
  v: 'voice', voice: 'voice',
  o: 'out', out: 'out', output: 'out',
  negative: 'negative',
  ref: 'ref', reference: 'ref',
  aspect: 'aspect',
  shot: 'shot',
  kind: 'kind',
  speed: 'speed',
  expressiveness: 'expressiveness',
  style: 'style',
  lyrics: 'lyrics',
  title: 'title',
  instrumental: 'instrumental',
  n: 'takes', takes: 'takes',
}

/** Flags that take no value. */
const BOOLEAN_FLAGS = new Set(['instrumental'])

function parseArgs(argv) {
  const positional = []
  const flags = {}
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg.startsWith('-')) {
      const name = FLAG_ALIASES[arg.replace(/^-+/, '')]
      if (!name) die(`Unknown flag ${arg} — see "eroq help".`)
      flags[name] = BOOLEAN_FLAGS.has(name) ? true : argv[++index]
    }
    else {
      positional.push(arg)
    }
  }
  return { positional, flags }
}

// ---- output helpers ---------------------------------------------------------

const log = message => console.log(message)
function die(message) {
  console.error(`eroq: ${message}`)
  process.exit(1)
}

function meterLine(usage) {
  return usage ? `Spent ${usage.credits_spent} credits · ${usage.credits_remaining} remaining` : ''
}

// ---- GPU machines (/v1/gpu, eroq.ai/gpu) -----------------------------------

const GPU_ACTIONS = ['types', 'launch', 'list', 'status', 'run', 'run_status', 'stop']

function gpuMachineLine(machine) {
  return `${machine.id}: ${machine.gpu.name}, ${machine.status}${machine.stop_reason ? ` (${machine.stop_reason})` : ''}, ${machine.credits_per_hour} credits/hour, ${Math.floor(machine.seconds / 60)} min ${machine.seconds % 60} s, ${machine.credits_spent} credits so far${machine.blender ? `, Blender ${machine.blender}` : ''}`
}

function gpuRunLines(run) {
  return [
    `Task ${run.id} (${run.kind}): ${run.status}${run.status === 'running' ? ` ${Math.round(run.progress * 100)}%` : ''}`,
    ...(run.error ? [`Error: ${run.error}`] : []),
    ...(run.result?.scene ? [`Scene: ${run.result.scene.object_count} objects — ${(run.result.scene.objects ?? []).slice(0, 40).map(obj => `${obj.name} (${obj.type})`).join(', ')}`] : []),
    ...(run.outputs ?? []).map(file => `- ${file.name} (${Math.round(file.bytes / 1024)} KB): ${file.url}`),
  ].join('\n')
}

/** The `gpu` tool and command: launch, use and stop a Blender machine. */
async function gpuAction(args) {
  const path = `/v1/gpu/machines/${encodeURIComponent(args.machine ?? '')}`
  switch (args.action) {
    case 'types': {
      const types = await api('/v1/gpu/types')
      return ['GPUs (billed by the second while the machine runs):', ...types.data.map(gpu => `- ${gpu.id}: ${gpu.name}, ${gpu.vram_gb} GB — ${gpu.credits_per_hour} credits/hour — ${gpu.best_for}`)].join('\n')
    }
    case 'launch': {
      if (!args.gpu) throw new Error('Pick a gpu (action "types" lists them).')
      let machine = await api('/v1/gpu/machines', { method: 'POST', body: { gpu: args.gpu, idle_minutes: args.idle_minutes, max_hours: args.max_hours } })
      const deadline = Date.now() + 45_000
      while (machine.status === 'starting' && Date.now() < deadline) {
        await sleep(5_000)
        machine = await api(`/v1/gpu/machines/${machine.id}`)
      }
      return `${gpuMachineLine(machine)}${machine.status === 'starting' ? ' — still starting, tasks sent now wait for it.' : ' — ready for tasks.'}`
    }
    case 'list': {
      const list = await api('/v1/gpu/machines?open=1')
      return list.data.length ? list.data.map(gpuMachineLine).join('\n') : 'No machine running.'
    }
    case 'status':
      return gpuMachineLine(await api(path))
    case 'run': {
      if (!args.task) throw new Error('Pass a task.')
      const queued = await api(`${path}/runs`, { method: 'POST', body: args.task })
      let run = queued
      const deadline = Date.now() + (args.wait_ms ?? 50_000)
      while ((run.status === 'queued' || run.status === 'running') && Date.now() < deadline) {
        await sleep(3_000)
        run = await api(`${path}/runs/${queued.id}`)
      }
      return gpuRunLines(run) + (run.status === 'queued' || run.status === 'running' ? `\nStill working — action "run_status" with run "${run.id}".` : '')
    }
    case 'run_status':
      return gpuRunLines(await api(`${path}/runs/${encodeURIComponent(args.run ?? '')}`))
    case 'stop':
      return `${gpuMachineLine(await api(`${path}/stop`, { method: 'POST' }))} — stopped, billed to the second.`
  }
  throw new Error(`Unknown action — one of ${GPU_ACTIONS.join(', ')}.`)
}

// ---- MCP over stdio ---------------------------------------------------------

/** The beat edit styles (shared/edit-styles.ts, by id). */
const EDIT_STYLE_IDS = ['aura', 'phonk', 'villain', 'launch', 'velocity', 'trailer', 'dream', 'runway', 'drift', 'y2k', 'travel']

const MCP_TOOLS = [
  {
    name: 'generate_image',
    title: 'Generate an image',
    description: 'Render one image from a text prompt (costs credits — see list_models). Saves the file locally and returns its path.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Subject, composition, light, mood — one flowing paragraph.' },
        model: { type: 'string', description: 'Image model id (default eroq-uncensored; -krea2, -anime).' },
        negative_prompt: { type: 'string', description: 'What to avoid.' },
        reference_image_url: { type: 'string', description: 'HTTPS photo URL — holds this face across the render.' },
        aspect: { type: 'string', enum: ['1:1', '3:4', '4:3', '9:16', '16:9'], description: 'Frame format (default 1:1).' },
        out_path: { type: 'string', description: 'Where to save the file (default ./eroq-image-<ts>.webp).' },
      },
      required: ['prompt'],
    },
    async run(args) {
      const result = await generateImage({
        prompt: args.prompt,
        model: args.model,
        negative: args.negative_prompt,
        ref: args.reference_image_url,
        aspect: args.aspect,
        out: args.out_path,
      })
      return textResult(`Image saved to ${result.file}${result.url ? `\nURL: ${result.url}` : ''}\n${meterLine(result.usage)}`)
    },
  },
  {
    name: 'generate_video',
    title: 'Generate a video clip',
    description: 'Render a clip (async upstream; this tool waits for it, up to 8 minutes — costs credits, refunded on failure). Saves the file locally and returns its path.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Subject, motion, camera, light, mood — one paragraph.' },
        model: { type: 'string', description: 'Video model id (default eroq-motion-one). Some need a paid plan — list them with `eroq models`.' },
        seconds: { type: 'integer', minimum: 1, maximum: 30, description: 'Clip length (default 5; plan caps, engine grid snaps).' },
        aspect: { type: 'string', enum: ['16:9', '9:16', '1:1'], description: 'Aspect ratio (default 16:9).' },
        reference_image_url: { type: 'string', description: 'HTTPS image URL — switches to image-to-video.' },
        out_path: { type: 'string', description: 'Where to save the file (default ./eroq-video-<ts>.mp4).' },
      },
      required: ['prompt'],
    },
    async run(args) {
      const result = await generateVideo({
        prompt: args.prompt,
        model: args.model,
        seconds: args.seconds,
        aspect: args.aspect,
        ref: args.reference_image_url,
        out: args.out_path,
        timeoutMs: 8 * 60_000,
      })
      return textResult(`Clip saved to ${result.file}${result.url ? `\nURL: ${result.url}` : ''}\n${meterLine(result.usage)}`)
    },
  },
  {
    name: 'generate_speech',
    title: 'Generate speech',
    description: 'Text-to-speech (costs credits per 100 characters). Saves an MP3 locally and returns its path. Voices: see list_voices; char:<id> speaks as a character.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'What to say — punctuation drives intonation.' },
        voice: { type: 'string', description: 'Voice id (default aria).' },
        model: { type: 'string', description: 'Speech model id (default eroq-voice-one).' },
        speed: { type: 'number', minimum: 0.7, maximum: 1.3 },
        expressiveness: { type: 'number', minimum: 0, maximum: 1 },
        out_path: { type: 'string', description: 'Where to save the MP3 (default ./eroq-speech-<ts>.mp3).' },
      },
      required: ['text'],
    },
    async run(args) {
      const result = await generateSpeech({
        text: args.text,
        voice: args.voice,
        model: args.model,
        speed: args.speed,
        expressiveness: args.expressiveness,
        out: args.out_path,
      })
      return textResult(`Speech saved to ${result.file}\n${meterLine(result.usage)}`)
    },
  },
  {
    name: 'generate_music',
    title: 'Generate a song',
    description: 'Make a song with vocals and instruments from one sentence (prompt), or from your own style + lyrics with [Verse]/[Chorus] tags (costs credits by length, refunded on failure). This tool waits for it, up to 15 minutes. Saves the MP3 locally and returns its path.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'The song in one sentence — the lyrics, style and title are written for you.' },
        style: { type: 'string', description: 'How it sounds: language, vocals, genre, tempo, instruments.' },
        lyrics: { type: 'string', description: 'Your lyrics, with section tags ([Verse], [Chorus]…) on their own lines.' },
        title: { type: 'string', description: 'Song title (optional).' },
        instrumental: { type: 'boolean', description: 'No vocals.' },
        seconds: { type: 'integer', minimum: 30, maximum: 240, description: 'Length, 30–240 in steps of 30 (default 30).' },
        out_path: { type: 'string', description: 'Where to save the MP3 (default ./eroq-song-<ts>-take1.mp3).' },
      },
    },
    async run(args) {
      const result = await generateMusic({
        prompt: args.prompt,
        style: args.style,
        lyrics: args.lyrics,
        title: args.title,
        instrumental: args.instrumental,
        seconds: args.seconds,
        out: args.out_path,
        timeoutMs: 15 * 60_000,
      })
      return textResult(`Song${result.title ? ` "${result.title}"` : ''} saved to ${result.files.join(', ')}\n${meterLine(result.usage)}`)
    },
  },
  {
    name: 'enhance_prompt',
    title: 'Enhance a prompt',
    description: 'Free. Rewrites a rough draft into an engine-grade image or video prompt (or invents one when empty).',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'The rough draft — may be empty for a surprise.' },
        kind: { type: 'string', enum: ['video', 'image'], description: 'Target (default video).' },
      },
    },
    async run(args) {
      const result = await api('/v1/prompts/enhance', {
        method: 'POST',
        body: { prompt: args.prompt ?? '', kind: args.kind ?? 'video' },
      })
      return textResult(result.prompt)
    },
  },
  {
    name: 'list_models',
    title: 'List models & prices',
    description: 'Free. Every model with its kind, credit price and which plan unlocks it.',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true,
    run: async () => jsonResult(await api('/v1/engines')),
  },
  {
    name: 'list_voices',
    title: 'List voices',
    description: 'Free. The speech roster plus the account\'s cloned voices.',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true,
    run: async () => jsonResult(await api('/v1/voices')),
  },
  {
    name: 'list_characters',
    title: 'List characters',
    description: 'Free. The account\'s cast — usable as char:<id> voices and photo references.',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true,
    run: async () => jsonResult(await api('/v1/characters')),
  },
  {
    name: 'list_flows',
    title: 'List flows',
    description: 'Free. The person\'s Flows (automations built in the eroq studio): id, name, how they start, their steps, published or not, last run.',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true,
    run: async () => jsonResult((await api('/v1/flows')).flows),
  },
  {
    name: 'create_flow',
    title: 'Create a flow',
    description: 'Free. Build a new eroq Flow from a description (trigger, renders, writing steps, folder, post). Saved as a DRAFT the person publishes in the studio, or runs with run_flow (Studio plan).',
    inputSchema: {
      type: 'object',
      properties: {
        description: { type: 'string', description: 'What the flow does, in plain words.' },
        name: { type: 'string', description: 'Optional name for the flow.' },
        time_zone: { type: 'string', description: 'IANA time zone for a schedule (e.g. Europe/Paris).' },
      },
      required: ['description'],
    },
    run: async (args) => {
      const created = await api('/v1/flows', { method: 'POST', body: { describe: args.description, ...(args.name ? { name: args.name } : {}), ...(args.time_zone ? { tz: args.time_zone } : {}) } })
      return jsonResult({ created: true, id: created.flow.id, name: created.flow.name, status: 'draft', ...(created.note ? { note: created.note } : {}), open: `https://eroq.ai/studio/flows/${created.flow.id}` })
    },
  },
  {
    name: 'edit_flow',
    title: 'Change a flow',
    description: 'Free. Change one of the person\'s Flows in words; it is rebuilt with the change and goes back to a DRAFT.',
    inputSchema: {
      type: 'object',
      properties: {
        flow: { type: 'string', description: 'The flow id (from list_flows) or its exact name.' },
        change: { type: 'string', description: 'The change, in plain words.' },
      },
      required: ['flow', 'change'],
    },
    run: async (args) => {
      const flow = await findFlow(args.flow)
      if (!flow) return failResult(`No flow called "${args.flow}". Call list_flows for the names and ids.`)
      const edited = await api(`/v1/flows/${flow.id}`, { method: 'PATCH', body: { describe: args.change } })
      return jsonResult({ changed: true, id: edited.flow.id, name: edited.flow.name, status: 'draft', ...(edited.note ? { note: edited.note } : {}), open: `https://eroq.ai/studio/flows/${edited.flow.id}` })
    },
  },
  {
    name: 'run_flow',
    title: 'Run a flow',
    description: 'Run one of the person\'s Flows now (Studio plan and up), by id or exact name, with a prompt and/or a picture when the flow asks for them. Returns the run id at once; follow it with get_flow_run. A post step waits for the person in the studio.',
    inputSchema: {
      type: 'object',
      properties: {
        flow: { type: 'string', description: 'The flow id (from list_flows) or its exact name.' },
        prompt: { type: 'string', description: 'The words the flow starts from, when it asks for a prompt.' },
        image_url: { type: 'string', description: 'HTTPS picture the flow starts from, when it asks for one.' },
      },
      required: ['flow'],
    },
    run: async (args) => {
      const flow = await findFlow(args.flow)
      if (!flow) return failResult(`No flow called "${args.flow}". Call list_flows for the names and ids.`)
      const inputs = { ...(args.prompt ? { prompt: args.prompt } : {}), ...(args.image_url ? { image_url: args.image_url } : {}) }
      const started = await api(`/v1/flows/${flow.id}/runs`, { method: 'POST', body: { trigger: 'manual', ...(Object.keys(inputs).length ? { inputs } : {}) } })
      return textResult(`Flow "${flow.name}" started (run ${started.run.id}). Call get_flow_run with flow ${flow.id} and run ${started.run.id} to follow it.`)
    },
  },
  {
    name: 'get_flow_run',
    title: 'Flow run status',
    description: 'Free. Where a flow run stands: each step, the words it wrote, links to what it rendered, what it spent, and a post waiting in the studio.',
    inputSchema: {
      type: 'object',
      properties: {
        flow: { type: 'string', description: 'The flow id (or exact name).' },
        run: { type: 'string', description: 'The run id run_flow returned.' },
      },
      required: ['flow', 'run'],
    },
    readOnly: true,
    run: async (args) => {
      const flow = await findFlow(args.flow)
      if (!flow) return failResult(`No flow called "${args.flow}".`)
      return jsonResult((await api(`/v1/flows/${flow.id}/runs/${args.run}`)).run)
    },
  },
  {
    name: 'make_edit',
    title: 'Make a beat edit',
    description: 'Free, no credits. Cut the person\'s clips and pictures on a song\'s beats in a style, like a TikTok edit. Uses their latest Library clips unless ids are given, and a Storage song by name. Answers a studio link that lays the edit out in the browser and opens it, editable.',
    inputSchema: {
      type: 'object',
      properties: {
        style: { type: 'string', enum: EDIT_STYLE_IDS, description: 'aura, phonk, villain (aura farming) · launch, velocity, trailer, dream (motion) · runway, drift, y2k, travel (clipping).' },
        clips: { type: 'array', items: { type: 'string' }, description: 'Library creation ids, in order (up to 12). Default: the latest clips and pictures.' },
        latest: { type: 'integer', minimum: 1, maximum: 12, description: 'How many of the latest clips and pictures when no ids are given (default 6).' },
        song: { type: 'string', description: 'A song in Storage: its id or part of its name. Optional.' },
        aspect: { type: 'string', enum: ['9:16', '1:1', '4:5', '16:9'], description: 'Default 9:16.' },
      },
      required: ['style'],
    },
    readOnly: true,
    run: async (args) => {
      if (!EDIT_STYLE_IDS.includes(args.style)) return failResult(`Unknown style "${args.style}".`)
      const { creations } = await api('/v1/creations')
      const usable = creations.filter(entry => entry.kind === 'video' || entry.kind === 'image')
      const picked = args.clips?.length
        ? args.clips.map(id => usable.find(entry => entry.id === id)).filter(Boolean).slice(0, 12)
        : usable.slice(0, Math.min(12, args.latest ?? 6))
      if (!picked.length) return failResult('No clips or pictures in the Library yet: make some first, or upload them in the studio.')
      let song = null
      if (args.song) {
        const { files } = await api('/v1/uploads').catch(() => ({ files: [] }))
        const sounds = files.filter(file => /^(mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i.test(file.ext))
        const needle = String(args.song).toLowerCase()
        song = sounds.find(file => file.id === args.song) ?? sounds.find(file => file.name.toLowerCase().includes(needle)) ?? null
        if (!song) return failResult(`No song matching "${args.song}" in Storage. Upload it in the studio, then ask again.`)
      }
      const query = new URLSearchParams({ edit: args.style, clips: picked.map(entry => entry.id).join(','), aspect: args.aspect ?? '9:16', ...(song ? { song: song.id } : {}) })
      return jsonResult({
        style: args.style,
        clips: picked.map(entry => ({ id: entry.id, kind: entry.kind, title: (entry.title || entry.prompt || '').slice(0, 80) })),
        song: song ? { id: song.id, name: song.name } : null,
        open: `https://eroq.ai/studio/cinema?${query.toString()}`,
        note: 'Open the link: the studio reads the song\'s beats, cuts the clips in this style and opens the edit on its timeline. Free, rendered in the browser.',
      })
    },
  },
  {
    name: 'gpu',
    title: 'Rent a cloud GPU machine (Blender)',
    description: 'Launch, use and stop a cloud computer with a GPU, prepared with Blender (eroq.ai/gpu). action "types" lists GPUs and prices (free); "launch" starts one — say the price per hour and launch only once the person agrees: billed by the second until it stops (idle_minutes, max_hours, or an empty balance stop it by itself). "run" sends a task: script (bpy code on the machine\'s persistent scene, then a preview), render (a .blend URL as file, frames "1" or "1-120"), turntable (a 3D model URL), export (format blend/glb/fbx/obj/usd). "status", "list", "run_status", "stop" — always stop it when done.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: GPU_ACTIONS },
        gpu: { type: 'string', description: 'launch: a GPU id (rtx-5090, l40s, rtx-pro-6000, h100, b300).' },
        idle_minutes: { type: 'number' },
        max_hours: { type: 'number' },
        machine: { type: 'string' },
        run: { type: 'string' },
        task: { type: 'object', description: 'run: { kind, code?, file?, model?, frames?, engine?, samples?, width?, height?, format? }' },
      },
      required: ['action'],
    },
    run: async args => textResult(await gpuAction(args)),
  },
  {
    name: 'get_account',
    title: 'Account & balance',
    description: 'Free. Credit balance, plan and workspace of the key in use.',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true,
    run: async () => jsonResult(await api('/v1/account')),
  },
]

/** A flow by id, else by its exact name (case aside). */
async function findFlow(wanted) {
  const { flows } = await api('/v1/flows')
  const name = String(wanted ?? '').trim().toLowerCase()
  return flows.find(flow => flow.id === String(wanted).trim()) ?? flows.find(flow => flow.name.trim().toLowerCase() === name) ?? null
}

const textResult = value => ({ content: [{ type: 'text', text: value }] })
const jsonResult = value => textResult(JSON.stringify(value, null, 2))
const failResult = value => ({ content: [{ type: 'text', text: value }], isError: true })

async function mcpServe() {
  if (!apiKey()) {
    console.error('eroq mcp: no API key — run "eroq login" or set EROQ_API_KEY. Tools will fail until then.')
  }
  const write = message => process.stdout.write(JSON.stringify(message) + '\n')

  const handle = async (message) => {
    const id = message.id ?? null
    if (message.id === undefined && String(message.method ?? '').startsWith('notifications/')) return
    switch (message.method) {
      case 'initialize':
        return write({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: message.params?.protocolVersion ?? '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'eroq', title: 'eroq — AI media studio', version: VERSION },
            instructions: 'eroq generates images, video clips, speech and songs on a prepaid credit wallet. Generations cost credits (tool descriptions say how many); media is saved as local files and the tool returns the path.',
          },
        })
      case 'ping':
        return write({ jsonrpc: '2.0', id, result: {} })
      case 'tools/list':
        return write({
          jsonrpc: '2.0',
          id,
          result: {
            tools: MCP_TOOLS.map(tool => ({
              name: tool.name,
              title: tool.title,
              description: tool.description,
              inputSchema: tool.inputSchema,
              ...(tool.readOnly ? { annotations: { readOnlyHint: true } } : {}),
            })),
          },
        })
      case 'tools/call': {
        const tool = MCP_TOOLS.find(entry => entry.name === message.params?.name)
        if (!tool) return write({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool "${message.params?.name ?? ''}".` } })
        try {
          return write({ jsonrpc: '2.0', id, result: await tool.run(message.params?.arguments ?? {}) })
        }
        catch (error) {
          return write({ jsonrpc: '2.0', id, result: failResult(error.message ?? 'The eroq API call failed.') })
        }
      }
      default:
        if (id === null) return
        return write({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method "${message.method}" is not supported.` } })
    }
  }

  const lines = createInterface({ input: process.stdin, terminal: false })
  for await (const line of lines) {
    if (!line.trim()) continue
    let message
    try {
      message = JSON.parse(line)
    }
    catch {
      write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      continue
    }
    await handle(message).catch(error => console.error('eroq mcp:', error.message))
  }
}

// ---- connect snippets (eroq install <client>) -------------------------------

function installSnippet(client, key) {
  const shownKey = key || 'eroq_sk_YOUR_KEY'
  switch (client) {
    case 'claude-code':
      return [
        '# Claude Code — remote MCP over HTTP, then /mcp → eroq → Authenticate (browser sign-in, no key):',
        'claude mcp add --transport http eroq https://eroq.ai/mcp',
        '',
        '# …or the plugin (same server + a skill that knows eroq):',
        '#   /plugin marketplace add https://eroq.ai/claude-code/marketplace.json',
        '#   /plugin install eroq@eroq',
        '',
        '# …or local through this CLI (media saved as files in your project):',
        `claude mcp add eroq --env EROQ_API_KEY=${shownKey} -- npx -y @eroq/cli mcp`,
      ].join('\n')
    case 'cursor':
      return [
        '# Cursor — one click: https://eroq.ai/plugins/cursor — or add to ~/.cursor/mcp.json, then sign in when Cursor asks:',
        JSON.stringify({ mcpServers: { eroq: { url: 'https://eroq.ai/mcp' } } }, null, 2),
      ].join('\n')
    case 'codex':
      return [
        '# Codex CLI — add to ~/.codex/config.toml:',
        '[mcp_servers.eroq]',
        'command = "npx"',
        'args = ["-y", "@eroq/cli", "mcp"]',
        `env = { EROQ_API_KEY = "${shownKey}" }`,
      ].join('\n')
    case 'chatgpt':
      return [
        '# ChatGPT (web, developer mode) — create an app with this MCP server URL, Authentication: OAuth, then sign in to eroq:',
        'https://eroq.ai/mcp',
      ].join('\n')
    case 'claude':
      return [
        '# Claude (web/desktop) — one click, then sign in to eroq (no key):',
        'https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=eroq&connectorUrl=https%3A%2F%2Feroq.ai%2Fmcp',
      ].join('\n')
    default:
      return null
  }
}

// ---- commands ---------------------------------------------------------------

const HELP = `eroq v${VERSION} — https://eroq.ai

Usage
  eroq login [key]              Store your API key (${CONFIG_PATH.replace(homedir(), '~')})
  eroq logout                   Forget the stored key
  eroq account                  Balance, plan, workspace
  eroq models                   Models & credit prices
  eroq voices                   Speech voices (roster + your clones)
  eroq image "prompt"           Render an image        [-m model] [--aspect 16:9] [--negative "…"] [--ref url] [-o file]
  eroq video "prompt"           Render a clip          [-m model] [-s seconds] [--aspect 16:9] [--shot id] [--ref url] [-o file]
  eroq speech "text"            Text-to-speech MP3     [-v voice] [-m model] [--speed 1] [--expressiveness 0.5] [-o file]
  eroq music ["idea"]           A song (MP3)           [--style "…"] [--lyrics "…"] [--title "…"] [--instrumental] [-s 30–240] [-n takes] [-o file]
  eroq enhance ["draft"]        Free prompt rewrite    [--kind image|video]
  eroq gpu <action> [args]      Cloud GPU with Blender types | launch <gpu> | list | status <id> | script <id> <file.py> | render <id> <url> [--frames 1-120] | turntable <id> <model-url> | export <id> [--format glb] | stop <id>
  eroq mcp                      Run the stdio MCP server (Claude Code, Codex, …)
  eroq install <client>         Connect snippet: claude-code | cursor | codex | chatgpt | claude

The key comes from EROQ_API_KEY or "eroq login". Create one at
https://eroq.ai/dashboard/developers — every generation spends credits.`

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  const { positional, flags } = parseArgs(rest)

  switch (command) {
    case 'login': {
      let key = positional[0]
      if (!key) {
        const lines = createInterface({ input: process.stdin, output: process.stderr })
        key = await new Promise((resolveAnswer) => {
          lines.question('Paste your API key (eroq_sk_…): ', (answer) => {
            lines.close()
            resolveAnswer(answer.trim())
          })
        })
      }
      if (!key?.startsWith('eroq_sk_')) die('That does not look like an eroq key (expected eroq_sk_…).')
      writeConfig({ ...readConfig(), apiKey: key })
      const account = await api('/v1/account').catch(error => die(`The key was stored but the API rejected it: ${error.message}`))
      log(`Logged in — ${account.credits} credits on "${account.workspace?.name ?? 'your workspace'}".`)
      return
    }
    case 'logout': {
      const config = readConfig()
      delete config.apiKey
      try {
        writeConfig(config)
      }
      catch {
        try {
          unlinkSync(CONFIG_PATH)
        }
        catch { /* nothing stored */ }
      }
      log('Key forgotten.')
      return
    }
    case 'account':
    case 'balance':
    case 'whoami':
      return log(JSON.stringify(await api('/v1/account'), null, 2))
    case 'models':
      return log(JSON.stringify(await api('/v1/engines'), null, 2))
    case 'voices':
      return log(JSON.stringify(await api('/v1/voices'), null, 2))
    case 'image': {
      if (!positional[0]) die('Usage: eroq image "prompt" [-m model] [-o file]')
      process.stderr.write('Rendering')
      const result = await generateImage({
        prompt: positional[0],
        model: flags.model,
        negative: flags.negative,
        ref: flags.ref,
        aspect: flags.aspect,
        out: flags.out,
        onTick: () => process.stderr.write('.'),
      })
      process.stderr.write('\n')
      log(result.file)
      if (result.url) log(`URL: ${result.url}`)
      log(meterLine(result.usage))
      return
    }
    case 'video': {
      if (!positional[0]) die('Usage: eroq video "prompt" [-m model] [-s seconds] [-o file]')
      process.stderr.write('Rendering')
      const result = await generateVideo({
        prompt: positional[0],
        model: flags.model,
        seconds: flags.seconds ? Number(flags.seconds) : undefined,
        aspect: flags.aspect,
        shot: flags.shot,
        ref: flags.ref,
        out: flags.out,
        onTick: () => process.stderr.write('.'),
      })
      process.stderr.write('\n')
      log(result.file)
      if (result.url) log(`URL: ${result.url}`)
      log(meterLine(result.usage))
      return
    }
    case 'speech': {
      if (!positional[0]) die('Usage: eroq speech "text" [-v voice] [-o file]')
      const result = await generateSpeech({
        text: positional[0],
        voice: flags.voice,
        model: flags.model,
        speed: flags.speed ? Number(flags.speed) : undefined,
        expressiveness: flags.expressiveness !== undefined ? Number(flags.expressiveness) : undefined,
        out: flags.out,
      })
      log(result.file)
      log(meterLine(result.usage))
      return
    }
    case 'music': {
      if (!positional[0] && !flags.style && !flags.lyrics) die('Usage: eroq music "a song in one sentence" — or --style "…" --lyrics "[Verse]…" [-s seconds] [-n takes] [-o file]')
      process.stderr.write('Composing')
      const result = await generateMusic({
        prompt: positional[0],
        style: flags.style,
        lyrics: flags.lyrics,
        title: flags.title,
        instrumental: flags.instrumental,
        seconds: flags.seconds ? Number(flags.seconds) : undefined,
        takes: flags.takes ? Number(flags.takes) : undefined,
        model: flags.model,
        out: flags.out,
        onTick: () => process.stderr.write('.'),
      })
      process.stderr.write('\n')
      if (result.title) log(`"${result.title}"`)
      for (const file of result.files) log(file)
      for (const failure of result.failures) log(`Failed ${failure}`)
      log(meterLine(result.usage))
      return
    }
    case 'enhance': {
      const result = await api('/v1/prompts/enhance', {
        method: 'POST',
        body: { prompt: positional[0] ?? '', kind: flags.kind ?? 'video' },
      })
      return log(result.prompt)
    }
    case 'gpu': {
      const [action = 'types', id, target] = positional
      const tasks = {
        script: () => ({ kind: 'script', code: readFileSync(target ?? die('eroq gpu script <machine> <file.py>'), 'utf8') }),
        render: () => ({ kind: 'render', file: target, frames: flags.frames ?? '1' }),
        turntable: () => ({ kind: 'turntable', model: target }),
        export: () => ({ kind: 'export', format: flags.format ?? 'blend' }),
      }
      const task = tasks[action]?.() ?? null
      if (task) return log(await gpuAction({ action: 'run', machine: id, task, wait_ms: 15 * 60_000 }))
      return log(await gpuAction({ action, gpu: action === 'launch' ? id : undefined, machine: id, run: target, idle_minutes: flags.idle ? Number(flags.idle) : undefined, max_hours: flags.hours ? Number(flags.hours) : undefined }))
    }
    case 'mcp':
      return mcpServe()
    case 'install': {
      const snippet = installSnippet(positional[0], apiKey())
      if (!snippet) die('Usage: eroq install <claude-code | cursor | codex | chatgpt | claude>')
      return log(snippet)
    }
    case 'help':
    case '--help':
    case '-h':
    case undefined:
      return log(HELP)
    case 'version':
    case '--version':
      return log(VERSION)
    default:
      die(`Unknown command "${command}" — see "eroq help".`)
  }
}

main().catch((error) => {
  if (error instanceof ApiError && error.code === 'insufficient_credits') {
    die(`${error.message}`)
  }
  die(error.message ?? String(error))
})
