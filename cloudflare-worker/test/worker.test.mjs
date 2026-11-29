import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../src/index.js'

// Minimal in-memory stand-in for a KV namespace.
function fakeKV() {
    const store = new Map()
    return {
        store,
        async put(key, value, options) {
            store.set(key, { value, options })
        },
        async get(key) {
            const hit = store.get(key)
            if (!hit) return null
            return new Response(hit.value).body
        },
    }
}

const TOKEN = 'test-token'
const makeEnv = () => ({ TRANSCRIPTS: fakeKV(), TRANSCRIPT_TOKEN: TOKEN })

const upload = (env, { body = '<h1>hi</h1>', headers = {} } = {}) =>
    worker.fetch(
        new Request('https://w.example.workers.dev/', {
            method: 'POST',
            headers: {
                'Content-Type': 'text/html; charset=utf-8',
                Authorization: `Bearer ${TOKEN}`,
                ...headers,
            },
            body,
        }),
        env
    )

test('stores a transcript and returns its URL', async () => {
    const env = makeEnv()
    const res = await upload(env, {
        headers: {
            'X-Ticket-Channel': '123',
            'X-Ticket-Name': encodeURIComponent('ticket-jo hn'),
        },
    })
    assert.equal(res.status, 201)
    const data = await res.json()
    assert.match(data.id, /^[a-z2-7]{12}$/)
    assert.equal(data.url, `https://w.example.workers.dev/${data.id}`)
    assert.equal(data.key, `transcripts/${data.id}.html`)
    const saved = env.TRANSCRIPTS.store.get(data.key)
    assert.equal(saved.value, '<h1>hi</h1>')
    assert.equal(saved.options.metadata.channel, '123')
    assert.equal(saved.options.metadata.name, 'ticket-jo hn')
})

test('serves a stored transcript as HTML', async () => {
    const env = makeEnv()
    const { id } = await (await upload(env)).json()
    const res = await worker.fetch(
        new Request(`https://w.example.workers.dev/${id}`),
        env
    )
    assert.equal(res.status, 200)
    assert.match(res.headers.get('Content-Type'), /^text\/html/)
    assert.equal(await res.text(), '<h1>hi</h1>')
})

test('rejects uploads without a valid token', async () => {
    const env = makeEnv()
    const none = await worker.fetch(
        new Request('https://w.example.workers.dev/', {
            method: 'POST',
            headers: { 'Content-Type': 'text/html' },
            body: 'x',
        }),
        env
    )
    assert.equal(none.status, 401)
    const wrong = await upload(env, {
        headers: { Authorization: 'Bearer nope' },
    })
    assert.equal(wrong.status, 401)
})

test('fails closed when the secret is not configured', async () => {
    const env = { TRANSCRIPTS: fakeKV() }
    const res = await upload(env)
    assert.equal(res.status, 401)
})

test('rejects non-HTML uploads and empty bodies', async () => {
    const env = makeEnv()
    const wrongType = await upload(env, {
        headers: { 'Content-Type': 'application/json' },
    })
    assert.equal(wrongType.status, 415)
    const empty = await upload(env, { body: '' })
    assert.equal(empty.status, 400)
})

test('rejects oversized transcripts', async () => {
    const env = makeEnv()
    const res = await upload(env, { body: 'a'.repeat(5 * 1024 * 1024 + 1) })
    assert.equal(res.status, 413)
})

test('returns 404 for unknown ids and 405 for other methods', async () => {
    const env = makeEnv()
    assert.equal(
        (
            await worker.fetch(
                new Request('https://w.example.workers.dev/nope'),
                env
            )
        ).status,
        404
    )
    assert.equal(
        (await worker.fetch(new Request('https://w.example.workers.dev/'), env))
            .status,
        404
    )
    const put = await worker.fetch(
        new Request('https://w.example.workers.dev/', { method: 'PUT' }),
        env
    )
    assert.equal(put.status, 405)
})

test('a malformed X-Ticket-Name does not crash the upload', async () => {
    const env = makeEnv()
    const res = await upload(env, { headers: { 'X-Ticket-Name': '%E0%A4%A' } })
    assert.equal(res.status, 201)
})

test('generated ids are unique', async () => {
    const env = makeEnv()
    const ids = new Set()
    for (let i = 0; i < 50; i++) ids.add((await (await upload(env)).json()).id)
    assert.equal(ids.size, 50)
})
