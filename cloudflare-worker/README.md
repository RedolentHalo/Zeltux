# Zeltux Transcript Worker

A tiny [Cloudflare Worker](https://developers.cloudflare.com/workers/) that hosts Zeltux **ticket transcripts**. When a ticket is closed, the bot uploads the HTML transcript to this worker, which stores it in [Workers KV](https://developers.cloudflare.com/kv/) and hands back a public link that the bot posts in your ticket log channel.

```
Ticket closed ──► Zeltux bot ──POST /──► Worker ──► Workers KV
                      ▲                    │
                      └──── { "url": … } ──┘

Staff clicks the link ──GET /<id>──► Worker ──► stored HTML transcript
```

**This worker is optional.** If you skip it, Zeltux sends the transcript as an HTML file attachment instead. Deploy it if you want clean "view in browser" links.

|                    |                                                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------- |
| **Time to deploy** | About 10 minutes                                                                                                  |
| **Cost**           | $0 for typical use. The KV free tier is 1 GB storage, 100k reads/day and 1k writes/day, with **no card required** |
| **You need**       | A free Cloudflare account, Node.js 18+, and a running Zeltux bot                                                  |

## Table of contents

1. [Prerequisites](#1-prerequisites)
2. [Install and log in](#2-install-and-log-in)
3. [Create the KV namespace](#3-create-the-kv-namespace)
4. [Deploy the worker](#4-deploy-the-worker)
5. [Set the upload token](#5-set-the-upload-token)
6. [Connect the bot](#6-connect-the-bot)
7. [Test it](#7-test-it)
8. [Optional extras](#8-optional-extras)
9. [Day-to-day operations](#9-day-to-day-operations)
10. [API reference](#10-api-reference)
11. [Security notes](#11-security-notes)
12. [Troubleshooting](#12-troubleshooting)
13. [Why KV instead of R2?](#13-why-kv-instead-of-r2)

---

## 1. Prerequisites

- A **Cloudflare account**. Sign up free at <https://dash.cloudflare.com/sign-up>.
- **Node.js 18 or newer** (you already have it for Zeltux).
- The Zeltux repository checked out locally. All commands below run from the `cloudflare-worker/` folder:

```bash
cd cloudflare-worker
```

## 2. Install and log in

Install the worker's tooling ([Wrangler](https://developers.cloudflare.com/workers/wrangler/), Cloudflare's CLI) locally:

```bash
npm install
```

Log in to Cloudflare. This opens a browser tab; click **Allow**:

```bash
npx wrangler login
```

Confirm it worked:

```bash
npx wrangler whoami
```

You should see your account name and ID.

## 3. Create the KV namespace

A KV namespace is a key-value store. The worker expects one bound under the name `TRANSCRIPTS`.

```bash
npx wrangler kv namespace create TRANSCRIPTS
```

Wrangler prints a snippet containing an `id`, similar to:

```
{
  "binding": "TRANSCRIPTS",
  "id": "abc123def456abc123def456abc123de"
}
```

> If Wrangler asks _"Would you like Wrangler to add it on your behalf?"_, answer **No**, since `wrangler.toml` already has the block and you only need to fill in the id.

Open [`wrangler.toml`](wrangler.toml) and replace the placeholder with your id:

```toml
[[kv_namespaces]]
binding = "TRANSCRIPTS"
id = "abc123def456abc123def456abc123de"   # <- your id
```

Do **not** change `binding = "TRANSCRIPTS"`; the code reads `env.TRANSCRIPTS`.

## 4. Deploy the worker

```bash
npm run deploy
```

At the end of the output Wrangler prints your worker's address:

```
Deployed zeltux-transcript-worker triggers
  https://zeltux-transcript-worker.<your-subdomain>.workers.dev
```

**Copy that URL.** You need it in step 6.

> The first time you deploy, Cloudflare may ask you to pick a free `workers.dev` subdomain. Choose any name you like.

## 5. Set the upload token

Uploads are protected by a shared secret (a bearer token). Without it, anyone who finds your worker URL could fill your KV store. The worker **rejects all uploads until the secret is set**.

Generate a long random token:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Copy the 64-character output, then store it as a Worker secret:

```bash
npx wrangler secret put TRANSCRIPT_TOKEN
```

Paste the token when prompted. Secrets are encrypted and are never written to `wrangler.toml`. A secret takes effect immediately, so there is no need to redeploy.

Keep the token handy for the next step. You can check that the secret exists (names only, never values) with:

```bash
npx wrangler secret list
```

## 6. Connect the bot

In the Zeltux project's `config.json` (the file created by `npm run setup`), fill in the `transcriptWorker` block:

```json
"transcriptWorker": {
    "url": "https://zeltux-transcript-worker.<your-subdomain>.workers.dev",
    "token": "the-same-64-character-token-from-step-5"
}
```

- `url` is the worker address **without** a trailing path.
- `token` must match `TRANSCRIPT_TOKEN` exactly.

Restart the bot to load the new config.

## 7. Test it

### 7.1 Test the worker directly

```bash
URL="https://zeltux-transcript-worker.<your-subdomain>.workers.dev"
TOKEN="your-64-character-token"

curl -i -X POST "$URL/" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: text/html" \
  -H "X-Ticket-Channel: 1234567890" \
  -H "X-Ticket-Name: ticket-test" \
  --data '<!doctype html><h1>Hello from curl</h1>'
```

Expected: `HTTP 201` and a body like

```json
{
    "url": "https://zeltux-transcript-worker.<your-subdomain>.workers.dev/k3x9q2m7ab4d",
    "id": "k3x9q2m7ab4d",
    "key": "transcripts/k3x9q2m7ab4d.html"
}
```

Open the returned `url` in a browser. You should see "Hello from curl".

Check that uploads without the token are refused:

```bash
curl -i -X POST "$URL/" -H "Content-Type: text/html" --data 'nope'
# Expected: HTTP 401  {"error":"Unauthorized"}
```

### 7.2 Test from Discord

Close a ticket in your server. The ticket log should contain a link to the transcript, and it should open in your browser. If the worker is unreachable or misconfigured, Zeltux logs a warning in the console and falls back to attaching the HTML file, so closing tickets never breaks.

## 8. Optional extras

### Custom domain

To serve transcripts from `transcripts.example.com` instead of `*.workers.dev`, the domain must be on your Cloudflare account. Uncomment the `[[routes]]` block in `wrangler.toml`, set your hostname, then redeploy:

```toml
[[routes]]
pattern = "transcripts.example.com"
custom_domain = true
```

Update `transcriptWorker.url` in the bot's `config.json` to match.

### Auto-delete old transcripts

By default transcripts are kept forever. To expire them automatically, uncomment the `expirationTtl` line in [`src/index.js`](src/index.js) (the value is in seconds; the default shown is one year) and redeploy. This only affects transcripts uploaded afterwards.

### Run locally

```bash
cp .dev.vars.example .dev.vars    # sets a throwaway local token
npm run dev                        # worker on http://localhost:8787 with a local KV simulation
```

Use `http://localhost:8787` and `local-dev-token` in the `curl` commands from step 7. Local data is separate from your deployed KV namespace.

### Run the tests

```bash
npm test
```

The tests run the worker logic against an in-memory KV stand-in and need no Cloudflare account.

## 9. Day-to-day operations

| Task                    | Command                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| Watch live logs         | `npx wrangler tail`                                                                              |
| Deploy code changes     | `npm run deploy`                                                                                 |
| List stored transcripts | `npx wrangler kv key list --binding=TRANSCRIPTS --remote`                                        |
| Delete one transcript   | `npx wrangler kv key delete --binding=TRANSCRIPTS --remote "transcripts/<id>.html"`              |
| Rotate the token        | Repeat [step 5](#5-set-the-upload-token) with a new value, update `config.json`, restart the bot |
| Remove the worker       | `npx wrangler delete`                                                                            |

`--remote` makes sure you act on the deployed namespace rather than the local dev simulation. If your Wrangler version rejects the flag, drop it.

The key list also shows each transcript's metadata (ticket channel ID, channel name, upload time), which helps when you need to find or remove a specific one.

## 10. API reference

### `POST /`: store a transcript

|             |                                                                                                                                                                                              |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Headers** | `Authorization: Bearer <TRANSCRIPT_TOKEN>` (required), `Content-Type: text/html` (required), `X-Ticket-Channel` (optional, channel ID), `X-Ticket-Name` (optional, URL-encoded channel name) |
| **Body**    | The transcript HTML, up to 5 MB                                                                                                                                                              |
| **Success** | `201` with `{ "url", "id", "key" }`                                                                                                                                                          |

| Status | Meaning                                                       |
| ------ | ------------------------------------------------------------- |
| `400`  | Empty body                                                    |
| `401`  | Missing or wrong token, or the secret isn't set on the worker |
| `413`  | Transcript larger than 5 MB                                   |
| `415`  | `Content-Type` is not `text/html`                             |

### `GET /<id>`: view a transcript

Returns the stored HTML (`200`), or `404 { "error": "Not found" }`. Responses are cached for a year since a transcript never changes once stored.

Any other HTTP method returns `405`.

## 11. Security notes

- **Links are public.** Anyone with a transcript URL can read it. IDs are 12 random characters (60 bits) so they can't be guessed, but treat links like passwords and avoid posting them in public channels. Ticket logs should be staff-only.
- **Transcripts contain conversation content.** Delete them when you no longer need them (see [Auto-delete](#auto-delete-old-transcripts)) and follow any data-retention rules that apply to your community.
- **Protect the token.** If it ever leaks, rotate it right away. Never commit `config.json`, `.dev.vars` or the token itself.
- **Free-tier limits** (1k writes/day) are far above what a typical server needs, but a very busy bot closing more than 1,000 tickets a day would see failed uploads and fall back to file attachments.

## 12. Troubleshooting

| Symptom                                                             | Likely cause and fix                                                                                                                                        |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `curl` returns **401**                                              | Token doesn't match. Re-run `npx wrangler secret put TRANSCRIPT_TOKEN`, and make sure `config.json` has the identical value (no spaces or quotes copied in) |
| `curl` returns **415**                                              | Missing `-H "Content-Type: text/html"`                                                                                                                      |
| Upload works but the link returns **404**                           | The link was copied incorrectly, or the transcript has expired or been deleted. Check with `kv key list`                                                    |
| Worker throws `Cannot read properties of undefined (reading 'put')` | The KV binding is missing. Check the `id` in `wrangler.toml` is your real namespace ID and `binding` is exactly `TRANSCRIPTS`, then redeploy                |
| `wrangler deploy` says the KV namespace id is invalid               | The `PASTE_YOUR_KV_NAMESPACE_ID_HERE` placeholder is still there                                                                                            |
| Bot logs `Worker upload failed … 401`                               | Bot token and worker secret differ                                                                                                                          |
| Bot logs `Worker upload failed` with a timeout or network error     | Wrong `url`, or the worker isn't deployed. Open the URL in a browser: you should see `{"error":"Not found"}`                                                |
| Tickets still arrive as a file attachment                           | `transcriptWorker.url` or `.token` is empty in `config.json`, or the bot wasn't restarted                                                                   |
| `command not found: wrangler`                                       | Use `npx wrangler …` from inside `cloudflare-worker/` after `npm install`                                                                                   |

For anything else, run `npx wrangler tail` in one terminal, close a ticket (or use `curl`) and read the request log.

## 13. Why KV instead of R2?

R2 is Cloudflare's object storage and would also work, but it requires a payment method on file even for the free tier. Workers KV doesn't, and its limits (25 MB per value, 1 GB free storage) are far more than HTML transcripts need. If you ever outgrow KV, swapping to R2 only means changing the `get`/`put` calls in [`src/index.js`](src/index.js) and the binding in `wrangler.toml`.
