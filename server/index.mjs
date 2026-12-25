import express from 'express'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const app = express()
const port = Number(process.env.PORT ?? 3001)
const here = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(here, '..')
const supportedProviders = new Set(['mock', 'groq'])

app.use(express.json({ limit: '1mb' }))

app.get('/api/ai/status', (_req, res) => {
  const configuredProvider = process.env.AI_PROVIDER ?? 'mock'
  const apiKeyConfigured = Boolean(process.env.GROQ_API_KEY?.trim())
  const supportedProvider = supportedProviders.has(configuredProvider)
  const externalRequestsEnabled = configuredProvider === 'groq'
    && process.env.ENABLE_EXTERNAL_AI === 'true'
    && apiKeyConfigured
  const fallbackReason = configuredProvider === 'groq'
    ? process.env.ENABLE_EXTERNAL_AI !== 'true' ? 'external_requests_disabled' : !apiKeyConfigured ? 'missing_key' : null
    : configuredProvider === 'mock' ? 'mock_configured' : 'unsupported_provider'

  res.json({
    provider: externalRequestsEnabled ? 'groq' : 'mock',
    configuredProvider: supportedProvider ? configuredProvider : 'unconfigured',
    model: configuredProvider === 'groq' ? (process.env.AI_MODEL ?? 'llama-3.3-70b-versatile') : null,
    apiKeyRequired: configuredProvider === 'groq',
    apiKeyConfigured,
    externalRequestsEnabled,
    fallbackReason,
  })
})

const tools = [{
  type: 'function',
  function: {
    name: 'propose_file',
    description: 'Propose complete file contents for user review. This does not modify the workspace. Use a project-relative path; do not use absolute paths or parent directory segments.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Project-relative file path, such as src/App.tsx' },
        content: { type: 'string', description: 'The complete new file contents' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
  },
}]

function validWorkspacePath(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 180
    && !value.startsWith('/')
    && !value.includes('\\')
    && !value.split('/').some((part) => part === '..' || part === '' || part === '.')
}

function summarizeFiles(files) {
  if (!files || typeof files !== 'object' || Array.isArray(files)) return ''
  return Object.entries(files)
    .filter(([name, file]) => validWorkspacePath(name) && file && typeof file.content === 'string')
    .slice(0, 40)
    .map(([name, file]) => `\n--- ${name} ---\n${file.content.slice(0, 12_000)}`)
    .join('\n')
}

app.post('/api/ai', async (req, res) => {
  const { prompt, mode, files } = req.body ?? {}
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8_000) {
    return res.status(400).json({ error: 'Enter a prompt under 8,000 characters.' })
  }
  if (mode !== 'chat' && mode !== 'agent') {
    return res.status(400).json({ error: 'Choose chat or agent mode.' })
  }

  const provider = process.env.AI_PROVIDER ?? 'mock'
  if (provider === 'mock') {
    const fileCount = files && typeof files === 'object' && !Array.isArray(files) ? Object.keys(files).length : 0
    return res.json({
      mock: true,
      answer: mode === 'agent'
        ? `Mock Agent is active. I received your request and ${fileCount} project file(s), but I did not change any files. No external AI provider was contacted.`
        : 'Mock mode is active. This response verifies the assistant flow without contacting an AI provider.',
      proposedFiles: {},
      fallbackReason: 'mock_configured',
    })
  }
  if (provider !== 'groq') {
    return res.status(503).json({ error: 'AI provider is not supported. Select mock or groq in the server configuration.' })
  }

  const apiKey = process.env.GROQ_API_KEY?.trim()
  if (process.env.ENABLE_EXTERNAL_AI !== 'true' || !apiKey) {
    const fileCount = files && typeof files === 'object' && !Array.isArray(files) ? Object.keys(files).length : 0
    const fallbackReason = process.env.ENABLE_EXTERNAL_AI !== 'true' ? 'external_requests_disabled' : 'missing_key'
    const fallbackMessage = [
      !apiKey ? 'Add GROQ_API_KEY on the server to enable Groq.' : '',
      process.env.ENABLE_EXTERNAL_AI !== 'true' ? 'External AI requests are disabled in the server configuration.' : '',
    ].filter(Boolean).join(' ')
    return res.json({
      mock: true,
      answer: mode === 'agent'
        ? `Mock Agent is active. I received your request and ${fileCount} project file(s), but I did not change any files. ${fallbackMessage}`
        : `Mock mode is active. ${fallbackMessage}`,
      proposedFiles: {},
      fallbackReason,
    })
  }

  const model = process.env.AI_MODEL ?? 'llama-3.3-70b-versatile'
  const messages = [
    {
      role: 'system',
      content: mode === 'agent'
        ? 'You are CodeMind Agent. Inspect the provided project files and propose requested changes using propose_file. Each proposal must contain complete file contents. Never claim to have changed or saved files: the user must review and approve proposals before they are applied. Preserve existing behavior and briefly summarize proposed changes.'
        : 'You are CodeMind, a friendly coding assistant. Explain concepts clearly, suggest focused fixes, and keep beginner users in mind.',
    },
    { role: 'user', content: `${prompt.trim()}\n\nCurrent project files:${summarizeFiles(files) || '\n(empty workspace)'}` },
  ]
  const proposedFiles = {}
  let answer = ''

  try {
    for (let turn = 0; turn < 4; turn += 1) {
      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          messages,
          ...(mode === 'agent' ? { tools, tool_choice: 'auto' } : {}),
        }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        const message = typeof data.error?.message === 'string' ? data.error.message : 'The AI provider returned an error.'
        return res.status(502).json({ error: message })
      }

      const choice = data.choices?.[0]?.message
      if (!choice) return res.status(502).json({ error: 'The AI provider returned an empty response.' })
      answer = typeof choice.content === 'string' ? choice.content : answer
      if (!choice.tool_calls?.length) break
      messages.push(choice)

      for (const call of choice.tool_calls.slice(0, 8)) {
        let result
        try {
          const input = JSON.parse(call.function.arguments)
          if (call.function.name !== 'propose_file' || !validWorkspacePath(input.path) || typeof input.content !== 'string') {
            result = { error: 'Invalid file path or file contents.' }
          } else if (input.content.length > 100_000) {
            result = { error: 'File contents must be under 100,000 characters.' }
          } else {
            proposedFiles[input.path] = { content: input.content }
            result = { proposed: true, path: input.path, approvalRequired: true }
          }
        } catch {
          result = { error: 'Could not parse the requested file change.' }
        }
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) })
      }
    }

    return res.json({ mock: false, answer: answer || 'Proposals are ready for your review.', proposedFiles })
  } catch (error) {
    console.error('AI request failed:', error)
    return res.status(502).json({ error: 'Could not reach the AI provider. Check the server connection and try again.' })
  }
})

if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(projectRoot, 'dist')))
  app.use((_req, res) => res.sendFile(path.join(projectRoot, 'dist', 'index.html')))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  app.listen(port, () => {
    console.log(`CodeMind API listening on http://localhost:${port}`)
  })
}

export { app }
