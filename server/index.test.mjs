import assert from 'node:assert/strict'
import { once } from 'node:events'
import { after, test } from 'node:test'

process.env.AI_PROVIDER = 'mock'
process.env.ENABLE_EXTERNAL_AI = 'false'

const { app } = await import('./index.mjs')
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')

const address = server.address()
assert.ok(address && typeof address === 'object')
const localOrigin = `http://127.0.0.1:${address.port}`
const nativeFetch = globalThis.fetch
let externalFetchAttempts = 0
let mockGroqResponder = null
let groqRequestCount = 0

globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  if (url.origin === 'https://api.groq.com' && mockGroqResponder) {
    groqRequestCount += 1
    return mockGroqResponder(input, init)
  }
  if (url.origin !== localOrigin) {
    externalFetchAttempts += 1
    throw new Error('External network requests are blocked in this test.')
  }
  return nativeFetch(input, init)
}

after(async () => {
  globalThis.fetch = nativeFetch
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve())
  })
})

test('AI status reports the offline mock configuration', async () => {
  const response = await fetch(`${localOrigin}/api/ai/status`)
  const status = await response.json()

  assert.equal(status.provider, 'mock')
  assert.equal(status.apiKeyRequired, false)
  assert.equal(status.externalRequestsEnabled, false)
})

test('mock agent responds without changing files or calling a provider', async () => {
  const response = await fetch(`${localOrigin}/api/ai`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      prompt: 'Create a page',
      mode: 'agent',
      files: { 'index.html': { content: '<h1>Existing project</h1>' } },
    }),
  })
  const result = await response.json()

  assert.equal(response.status, 200)
  assert.equal(result.mock, true)
  assert.deepEqual(result.proposedFiles, {})
  assert.match(result.answer, /No external AI provider was contacted/)
  assert.equal(externalFetchAttempts, 0)
})

test('Groq requests remain blocked without explicit external opt-in', async () => {
  const previousProvider = process.env.AI_PROVIDER
  const previousExternalOptIn = process.env.ENABLE_EXTERNAL_AI
  process.env.AI_PROVIDER = 'groq'
  delete process.env.ENABLE_EXTERNAL_AI

  try {
    const response = await fetch(`${localOrigin}/api/ai`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'Explain this file', mode: 'chat', files: {} }),
    })
    const result = await response.json()

    assert.equal(response.status, 200)
    assert.equal(result.mock, true)
    assert.match(result.answer, /External AI requests are disabled/)
    assert.deepEqual(result.proposedFiles, {})
    assert.equal(externalFetchAttempts, 0)
    assert.equal(groqRequestCount, 0)
  } finally {
    if (previousProvider === undefined) delete process.env.AI_PROVIDER
    else process.env.AI_PROVIDER = previousProvider
    if (previousExternalOptIn === undefined) delete process.env.ENABLE_EXTERNAL_AI
    else process.env.ENABLE_EXTERNAL_AI = previousExternalOptIn
  }
})

test('missing Groq credentials use mock mode without exposing a key', async () => {
  const previousProvider = process.env.AI_PROVIDER
  const previousExternalOptIn = process.env.ENABLE_EXTERNAL_AI
  const previousKey = process.env.GROQ_API_KEY
  process.env.AI_PROVIDER = 'groq'
  process.env.ENABLE_EXTERNAL_AI = 'true'
  delete process.env.GROQ_API_KEY

  try {
    const statusResponse = await fetch(`${localOrigin}/api/ai/status`)
    const status = await statusResponse.json()
    const response = await fetch(`${localOrigin}/api/ai`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'Create a helper', mode: 'agent', files: {} }),
    })
    const result = await response.json()

    assert.equal(status.provider, 'mock')
    assert.equal(status.apiKeyConfigured, false)
    assert.equal(Object.hasOwn(status, 'apiKey'), false)
    assert.equal(response.status, 200)
    assert.equal(result.mock, true)
    assert.match(result.answer, /Add GROQ_API_KEY/)
    assert.deepEqual(result.proposedFiles, {})
    assert.equal(externalFetchAttempts, 0)
    assert.equal(groqRequestCount, 0)
  } finally {
    if (previousProvider === undefined) delete process.env.AI_PROVIDER
    else process.env.AI_PROVIDER = previousProvider
    if (previousExternalOptIn === undefined) delete process.env.ENABLE_EXTERNAL_AI
    else process.env.ENABLE_EXTERNAL_AI = previousExternalOptIn
    if (previousKey === undefined) delete process.env.GROQ_API_KEY
    else process.env.GROQ_API_KEY = previousKey
  }
})

test('Groq chat responses can generate code through a mocked provider response', async () => {
  const previousProvider = process.env.AI_PROVIDER
  const previousExternalOptIn = process.env.ENABLE_EXTERNAL_AI
  const previousKey = process.env.GROQ_API_KEY
  process.env.AI_PROVIDER = 'groq'
  process.env.ENABLE_EXTERNAL_AI = 'true'
  process.env.GROQ_API_KEY = 'mock-test-key'
  groqRequestCount = 0
  mockGroqResponder = async (_input, init) => {
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer mock-test-key')
    return Response.json({ choices: [{ message: { role: 'assistant', content: '```js\nconst answer = 42;\n```' } }] })
  }

  try {
    const response = await fetch(`${localOrigin}/api/ai`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'Show a JavaScript example', mode: 'chat', files: {} }),
    })
    const result = await response.json()

    assert.equal(response.status, 200)
    assert.match(result.answer, /const answer = 42/)
    assert.deepEqual(result.proposedFiles, {})
    assert.equal(groqRequestCount, 1)
    assert.equal(JSON.stringify(result).includes('mock-test-key'), false)
    assert.equal(externalFetchAttempts, 0)
  } finally {
    mockGroqResponder = null
    if (previousProvider === undefined) delete process.env.AI_PROVIDER
    else process.env.AI_PROVIDER = previousProvider
    if (previousExternalOptIn === undefined) delete process.env.ENABLE_EXTERNAL_AI
    else process.env.ENABLE_EXTERNAL_AI = previousExternalOptIn
    if (previousKey === undefined) delete process.env.GROQ_API_KEY
    else process.env.GROQ_API_KEY = previousKey
  }
})

test('Groq agent returns multi-file proposals without writing the workspace', async () => {
  const previousProvider = process.env.AI_PROVIDER
  const previousExternalOptIn = process.env.ENABLE_EXTERNAL_AI
  const previousKey = process.env.GROQ_API_KEY
  process.env.AI_PROVIDER = 'groq'
  process.env.ENABLE_EXTERNAL_AI = 'true'
  process.env.GROQ_API_KEY = 'mock-test-key'
  groqRequestCount = 0
  const requests = []
  mockGroqResponder = async (_input, init) => {
    const request = JSON.parse(init.body)
    requests.push(request)
    if (requests.length === 1) {
      return Response.json({
        choices: [{
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              { id: 'call-app', type: 'function', function: { name: 'propose_file', arguments: JSON.stringify({ path: 'src/App.tsx', content: 'export const App = () => <main />' }) } },
              { id: 'call-css', type: 'function', function: { name: 'propose_file', arguments: JSON.stringify({ path: 'src/styles.css', content: 'main { color: rebeccapurple; }' }) } },
            ],
          },
        }],
      })
    }
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'I prepared two proposed files for your review.' } }] })
  }

  try {
    const response = await fetch(`${localOrigin}/api/ai`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Update the app and its styling',
        mode: 'agent',
        files: { 'src/App.tsx': { content: 'existing source marker' } },
      }),
    })
    const result = await response.json()

    assert.equal(response.status, 200)
    assert.deepEqual(Object.keys(result.proposedFiles).sort(), ['src/App.tsx', 'src/styles.css'])
    assert.equal(result.files, undefined)
    assert.equal(requests[0].messages[1].content.includes('existing source marker'), true)
    assert.equal(requests[1].messages.filter((message) => message.role === 'tool').length, 2)
    assert.equal(groqRequestCount, 2)
    assert.equal(externalFetchAttempts, 0)
  } finally {
    mockGroqResponder = null
    if (previousProvider === undefined) delete process.env.AI_PROVIDER
    else process.env.AI_PROVIDER = previousProvider
    if (previousExternalOptIn === undefined) delete process.env.ENABLE_EXTERNAL_AI
    else process.env.ENABLE_EXTERNAL_AI = previousExternalOptIn
    if (previousKey === undefined) delete process.env.GROQ_API_KEY
    else process.env.GROQ_API_KEY = previousKey
  }
})
