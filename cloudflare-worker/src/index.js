// Zeltux ticket-transcript worker
//
// Accepts an HTML ticket transcript from the Zeltux bot, stores it in Workers KV and
// returns a public URL. Visiting that URL serves the stored transcript.
//
//   POST /      (Authorization: Bearer <TRANSCRIPT_TOKEN>, Content-Type: text/html) -> 201 { url, id, key }
//   GET  /<id>  -> the stored HTML
//
// Workers KV is used instead of R2 because R2 needs a payment method on file even on the
// free tier; KV does not (1 GB storage, 100k reads/day, 1k writes/day free).
//
// Bindings (see wrangler.toml):
//   TRANSCRIPTS       KV namespace that holds the transcripts
//   TRANSCRIPT_TOKEN  secret, same value as transcriptWorker.token in the bot's config.json

const HTML_RE = /^text\/html/
const MAX_BYTES = 5 * 1024 * 1024 // hard upload cap (KV allows 25 MB per value)

// 12-char base32 id: URL-safe, no ambiguous characters, 60 bits of entropy.
// 256 % 32 === 0, so `byte % 32` is unbiased.
function makeId() {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
    const bytes = new Uint8Array(12)
    crypto.getRandomValues(bytes)
    let out = ''
    for (const byte of bytes) out += alphabet[byte % alphabet.length]
    return out
}

const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
    })

export default {
    async fetch(request, env) {
        if (request.method === 'OPTIONS') {
            return new Response(null, {
                status: 204,
                headers: {
                    'Access-Control-Allow-Origin': '*',
                    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
                    'Access-Control-Allow-Headers':
                        'Content-Type, Authorization, X-Ticket-Channel, X-Ticket-Name',
                },
            })
        }

        // GET /<id> -> serve the stored HTML transcript.
        if (request.method === 'GET') {
            const url = new URL(request.url)
            const id = url.pathname.replace(/^\/+/, '').split('/')[0]
            if (!id) return json({ error: 'Not found' }, 404)

            const stream = await env.TRANSCRIPTS.get(`transcripts/${id}.html`, {
                type: 'stream',
            })
            if (!stream) return json({ error: 'Not found' }, 404)

            return new Response(stream, {
                headers: {
                    'Content-Type': 'text/html; charset=utf-8',
                    'Cache-Control': 'public, max-age=31536000, immutable',
                    'X-Content-Type-Options': 'nosniff',
                },
            })
        }

        // POST / -> store a transcript, return its URL.
        if (request.method === 'POST') {
            const contentType = request.headers.get('Content-Type') || ''
            if (!HTML_RE.test(contentType)) {
                return json({ error: 'Content-Type must be text/html' }, 415)
            }

            const auth = request.headers.get('Authorization') || ''
            if (
                !env.TRANSCRIPT_TOKEN ||
                !auth.startsWith('Bearer ') ||
                auth.slice(7) !== env.TRANSCRIPT_TOKEN
            ) {
                return json({ error: 'Unauthorized' }, 401)
            }

            const html = await request.text()
            if (!html) return json({ error: 'Empty body' }, 400)
            if (html.length > MAX_BYTES) {
                return json({ error: 'Transcript too large (max 5MB)' }, 413)
            }

            let name = 'ticket'
            try {
                name = decodeURIComponent(
                    request.headers.get('X-Ticket-Name') || 'ticket'
                )
            } catch {
                // malformed percent-encoding: keep the default name
            }

            const id = makeId()
            const key = `transcripts/${id}.html`
            await env.TRANSCRIPTS.put(key, html, {
                // Small JSON (max 1024 bytes) shown by `wrangler kv key list`.
                metadata: {
                    channel: request.headers.get('X-Ticket-Channel') || '',
                    name,
                    uploadedAt: new Date().toISOString(),
                },
                // Uncomment to auto-delete transcripts after one year (value is in seconds):
                // expirationTtl: 365 * 24 * 60 * 60,
            })

            const origin = new URL(request.url).origin
            return json({ url: `${origin}/${id}`, id, key }, 201)
        }

        return json({ error: 'Method not allowed' }, 405)
    },
}
