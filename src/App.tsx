import { useEffect, useMemo, useRef, useState } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { javascript } from '@codemirror/lang-javascript'
import { html } from '@codemirror/lang-html'
import { css } from '@codemirror/lang-css'
import { oneDark } from '@codemirror/theme-one-dark'
import {
  Activity, ArrowDownToLine, ArrowUpRight, Bot, Check, ChevronDown, ChevronRight,
  Code2, Command, FileCode2, FilePlus2, Files, Folder, FolderPlus, Globe2,
  Menu, MessageSquareText, Monitor, MoreHorizontal, PanelRightClose, Pencil,
  Play, Search, Send, Settings2, Sparkles, Trash2, X,
} from 'lucide-react'
import { createPreviewDocument, getLanguage, initialWorkspace, type Workspace } from './lib/workspace'

const STORAGE_KEY = 'codemind.workspace.v1'
const CONVERSATION_KEY = 'codemind.conversation.v1'
const OPEN_FILES_KEY = 'codemind.openFiles.v1'
type Message = { role: 'assistant' | 'user'; content: string; proposalId?: string }
type PendingProposal = { id: string; files: Workspace; baseFiles: Record<string, string | null> }
type SidebarView = 'explorer' | 'search' | 'settings'

function readWorkspace(): Workspace {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (!saved) return initialWorkspace
    const parsed: unknown = JSON.parse(saved)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return initialWorkspace
    return parsed as Workspace
  } catch {
    return initialWorkspace
  }
}

function readConversation(): Message[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CONVERSATION_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((item): item is Message =>
      item && (item.role === 'assistant' || item.role === 'user') && typeof item.content === 'string',
    ) : []
  } catch {
    return []
  }
}

function readOpenFiles(workspace: Workspace): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(OPEN_FILES_KEY) ?? '[]')
    if (Array.isArray(parsed)) {
      const saved = parsed.filter((path): path is string => typeof path === 'string' && path in workspace)
      if (saved.length) return saved
    }
  } catch {
    // Existing workspace data remains available when tab state cannot be read.
  }
  return workspace['index.html'] ? ['index.html'] : Object.keys(workspace).slice(0, 1)
}

function normalizeProjectPath(value: string): string | null {
  const path = value.trim().replace(/^\/+/, '')
  if (!path || path.length > 180 || path.includes('\\') || path.split('/').some((part) => !part || part === '.' || part === '..')) return null
  return path
}

function isFileProposal(value: unknown): value is { content: string } {
  return typeof value === 'object'
    && value !== null
    && 'content' in value
    && typeof value.content === 'string'
}

type TreeNode = { name: string; path: string; children?: TreeNode[] }

function makeTree(workspace: Workspace): TreeNode[] {
  const roots: TreeNode[] = []
  for (const filePath of Object.keys(workspace).sort((a, b) => a.localeCompare(b))) {
    const parts = filePath.split('/')
    let level = roots
    let currentPath = ''
    parts.forEach((part, index) => {
      currentPath = currentPath ? `${currentPath}/${part}` : part
      let node = level.find((item) => item.name === part)
      if (!node) {
        node = { name: part, path: currentPath, ...(index < parts.length - 1 ? { children: [] } : {}) }
        level.push(node)
      }
      if (node.children) level = node.children
    })
  }
  return roots
}

function filterTree(nodes: TreeNode[], query: string): TreeNode[] {
  return nodes.flatMap((node) => {
    if (node.name.toLowerCase().includes(query) || node.path.toLowerCase().includes(query)) return [node]
    if (!node.children) return []
    const children = filterTree(node.children, query)
    return children.length ? [{ ...node, children }] : []
  })
}

function fileIcon(path: string) {
  const language = getLanguage(path)
  const color = language === 'html' ? 'file-html' : language === 'css' ? 'file-css' : language === 'javascript' ? 'file-js' : 'file-other'
  return <FileCode2 size={15} className={color} />
}

function languageExtension(path: string) {
  switch (getLanguage(path)) {
    case 'html': return html()
    case 'css': return css()
    case 'javascript': return javascript({ jsx: true, typescript: path.endsWith('.ts') || path.endsWith('.tsx') })
    default: return []
  }
}

function App() {
  const [workspace, setWorkspace] = useState<Workspace>(readWorkspace)
  const [openFiles, setOpenFiles] = useState<string[]>(() => readOpenFiles(workspace))
  const [activeFile, setActiveFile] = useState(() => openFiles[0] ?? '')
  const [showPreview, setShowPreview] = useState(true)
  const [aiStatus, setAiStatus] = useState('Checking local settings')
  const [mode, setMode] = useState<'chat' | 'agent'>('agent')
  const [messages, setMessages] = useState<Message[]>(() => {
    const saved = readConversation()
    return saved.length ? saved : [{ role: 'assistant', content: 'Hey there! I’m your coding partner. Ask me anything, or switch to **Agent** and I can make changes across your project files.' }]
  })
  const [pendingProposals, setPendingProposals] = useState<PendingProposal[]>([])
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [fileFilter, setFileFilter] = useState('')
  const [projectSearch, setProjectSearch] = useState('')
  const [sidebarView, setSidebarView] = useState<SidebarView>('explorer')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [previewKey, setPreviewKey] = useState(0)
  const messageEndRef = useRef<HTMLDivElement>(null)
  const tree = useMemo(() => makeTree(workspace), [workspace])
  const activeContent = workspace[activeFile]?.content ?? ''
  const searchResults = useMemo(() => {
    const query = projectSearch.trim().toLowerCase()
    if (!query) return []
    const results: { path: string; line: number; content: string }[] = []
    for (const [path, file] of Object.entries(workspace)) {
      file.content.split('\n').forEach((content, index) => {
        if (content.toLowerCase().includes(query) && results.length < 80) {
          results.push({ path, line: index + 1, content: content.trim().slice(0, 140) })
        }
      })
    }
    return results
  }, [projectSearch, workspace])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(workspace))
    } catch {
      // The workspace remains editable when browser storage is unavailable.
    }
  }, [workspace])

  useEffect(() => {
    try {
      localStorage.setItem(OPEN_FILES_KEY, JSON.stringify(openFiles))
    } catch {
      // Open tabs are optional; workspace files are saved independently.
    }
  }, [openFiles])

  useEffect(() => {
    try {
      localStorage.setItem(CONVERSATION_KEY, JSON.stringify(messages.slice(-40).map(({ role, content }) => ({ role, content }))))
    } catch {
      // Conversation history is optional; the current session still works.
    }
    messageEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [messages, busy])

  useEffect(() => {
    let cancelled = false
    fetch('/api/ai/status')
      .then(async (response) => {
        if (!response.ok) throw new Error('AI status request failed')
        return response.json() as Promise<{
          provider: string
          configuredProvider: string
          fallbackReason: string | null
          apiKeyConfigured: boolean
          externalRequestsEnabled: boolean
        }>
      })
      .then((status) => {
        if (cancelled) return
        if (status.configuredProvider === 'unconfigured') setAiStatus('Unsupported AI provider')
        else if (status.provider === 'mock' && status.fallbackReason === 'missing_key') setAiStatus('Mock mode · Groq key missing')
        else if (status.provider === 'mock' && status.configuredProvider === 'groq') setAiStatus('Mock mode · Groq disabled')
        else if (status.provider === 'mock') setAiStatus('Mock mode · offline')
        else if (status.provider !== 'groq') setAiStatus('Provider not supported')
        else if (!status.externalRequestsEnabled) setAiStatus('GroqCloud · requests disabled')
        else if (!status.apiKeyConfigured) setAiStatus('GroqCloud · key missing')
        else if (status.provider === 'groq') setAiStatus('GroqCloud · network enabled')
        else setAiStatus('Provider not supported')
      })
      .catch(() => {
        if (!cancelled) setAiStatus('AI status unavailable')
      })
    return () => { cancelled = true }
  }, [])

  function updateFile(value: string) {
    if (!activeFile) return
    setWorkspace((current) => ({ ...current, [activeFile]: { content: value } }))
  }

  function openFile(path: string) {
    setActiveFile(path)
    setOpenFiles((current) => current.includes(path) ? current : [...current, path])
    setSidebarOpen(false)
  }

  function closeFile(path: string) {
    const index = openFiles.indexOf(path)
    const remaining = openFiles.filter((item) => item !== path)
    setOpenFiles(remaining)
    if (activeFile === path) setActiveFile(remaining[Math.min(index, remaining.length - 1)] ?? '')
  }

  function selectSidebar(view: SidebarView) {
    setSidebarView(view)
    if (window.innerWidth <= 860) setSidebarOpen(true)
    if (view === 'search') requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.project-search')?.focus())
  }

  function addFile() {
    const input = window.prompt('New file path (for example: src/app.js)')
    if (!input?.trim()) return
    const path = normalizeProjectPath(input)
    if (!path) {
      window.alert('Use a project-relative file path without "..".')
      return
    }
    if (workspace[path]) {
      window.alert('That file already exists.')
      return
    }
    setWorkspace((current) => ({ ...current, [path]: { content: '' } }))
    openFile(path)
  }

  function addFolder() {
    const input = window.prompt('New folder name (for example: components)')
    if (!input?.trim()) return
    const normalized = normalizeProjectPath(input.replace(/\/+$/, ''))
    if (!normalized) {
      window.alert('Use a folder name without "..".')
      return
    }
    const path = `${normalized}/index.ts`
    if (workspace[path]) {
      window.alert('That folder already exists.')
      return
    }
    setWorkspace((current) => ({ ...current, [path]: { content: '' } }))
    openFile(path)
  }

  function renameFile(oldPath: string) {
    const input = window.prompt('Rename file', oldPath)
    if (!input?.trim()) return
    const newPath = normalizeProjectPath(input)
    if (!newPath) {
      window.alert('Use a project-relative file path without "..".')
      return
    }
    if (newPath === oldPath) return
    if (workspace[newPath]) {
      window.alert('A file with that name already exists.')
      return
    }
    setWorkspace((current) => {
      const next = { ...current, [newPath]: current[oldPath] }
      delete next[oldPath]
      return next
    })
    setOpenFiles((current) => current.map((path) => path === oldPath ? newPath : path))
    if (activeFile === oldPath) setActiveFile(newPath)
  }

  function deleteFile(path: string) {
    if (!window.confirm(`Delete ${path}? This removes it from the saved workspace.`)) return
    setWorkspace((current) => {
      const next = { ...current }
      delete next[path]
      return next
    })
    const index = openFiles.indexOf(path)
    const remaining = openFiles.filter((item) => item !== path)
    setOpenFiles(remaining)
    if (activeFile === path) setActiveFile(remaining[Math.min(index, remaining.length - 1)] ?? '')
  }

  function applyProposal(proposalId: string) {
    const proposal = pendingProposals.find((item) => item.id === proposalId)
    if (!proposal) return
    const paths = Object.keys(proposal.files)
    const conflicts = paths.filter((path) => (workspace[path]?.content ?? null) !== proposal.baseFiles[path])
    if (conflicts.length) {
      window.alert(`These files changed after the proposal was generated: ${conflicts.join(', ')}. Ask Agent for a fresh proposal before applying.`)
      return
    }

    setWorkspace((current) => ({ ...current, ...proposal.files }))
    setOpenFiles((current) => [...new Set([...current, ...paths])])
    if (paths.length) setActiveFile(paths[0])
    setPendingProposals((current) => current.filter((item) => item.id !== proposalId))
    setMessages((current) => current.map((message) => message.proposalId === proposalId
      ? { role: message.role, content: `${message.content}\n\nApplied ${paths.length} proposed file${paths.length === 1 ? '' : 's'}.` }
      : message))
  }

  function rejectProposal(proposalId: string) {
    setPendingProposals((current) => current.filter((item) => item.id !== proposalId))
    setMessages((current) => current.map((message) => message.proposalId === proposalId
      ? { role: message.role, content: `${message.content}\n\nProposal rejected. No files were changed.` }
      : message))
  }

  async function sendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const question = prompt.trim()
    if (!question || busy) return
    setPrompt('')
    setMessages((current) => [...current, { role: 'user', content: question }])
    setBusy(true)
    try {
      const response = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: question, mode, files: workspace }),
      })
      const result: {
        answer?: string
        error?: string
        proposedFiles?: Record<string, unknown>
      } = await response.json()
      if (!response.ok) throw new Error(result.error || 'The AI request could not be completed.')
      const changes: Workspace = {}
      if (result.proposedFiles && typeof result.proposedFiles === 'object' && !Array.isArray(result.proposedFiles)) {
        for (const [path, file] of Object.entries(result.proposedFiles)) {
          if (normalizeProjectPath(path) === path && isFileProposal(file) && file.content.length <= 100_000) {
            changes[path] = { content: file.content }
          }
        }
      }
      const changedPaths = Object.keys(changes)
      if (mode === 'agent' && changedPaths.length) {
        const proposalId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
        const baseFiles = Object.fromEntries(changedPaths.map((path) => [path, workspace[path]?.content ?? null]))
        setPendingProposals((current) => [...current, { id: proposalId, files: changes, baseFiles }])
        setMessages((current) => [...current, { role: 'assistant', content: result.answer || 'Review the proposed files before applying them.', proposalId }])
      } else {
        setMessages((current) => [...current, { role: 'assistant', content: result.answer || 'Done.' }])
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'The AI request could not be completed.'
      setMessages((current) => [...current, { role: 'assistant', content: `I couldn’t finish that request: ${detail}` }])
    } finally {
      setBusy(false)
    }
  }

  const filteredTree = fileFilter.trim() ? filterTree(tree, fileFilter.trim().toLowerCase()) : tree

  return (
    <div className={`app-shell ${sidebarOpen ? 'sidebar-open' : ''} ${assistantOpen ? 'assistant-open' : ''}`}>
      <header className="topbar">
        <div className="brand-group">
          <button className="mobile-icon" aria-label="Open sidebar" onClick={() => setSidebarOpen((open) => !open)}><Menu size={18} /></button>
          <div className="brand-mark"><Code2 size={17} strokeWidth={2.5} /></div>
          <span className="brand-name">code<span>mind</span></span>
          <span className="topbar-divider" />
          <div className="project-switcher"><span className="project-dot" /> pixel-studio <ChevronDown size={13} /></div>
        </div>
        <div className="topbar-center">
          <div className="breadcrumb"><span>pixel-studio</span><ChevronRight size={12} /><span>{activeFile.split('/').slice(0, -1).join('/') || 'src'}</span><ChevronRight size={12} /><strong>{activeFile.split('/').at(-1)}</strong></div>
        </div>
        <div className="topbar-actions">
          <button className="top-action preview-action" onClick={() => { setShowPreview((show) => !show); setPreviewKey((key) => key + 1) }}>
            <Play size={14} fill="currentColor" /> <span>{showPreview ? 'Hide preview' : 'Preview'}</span>
          </button>
          <button className="top-action share-action" onClick={() => setAssistantOpen((open) => !open)}><Sparkles size={15} /><span>Ask AI</span></button>
          <button className="mobile-icon" aria-label="Open AI assistant" onClick={() => setAssistantOpen((open) => !open)}><Bot size={18} /></button>
          <button className="avatar" aria-label="Account menu">S</button>
        </div>
      </header>

      <div className="workspace-layout">
        <aside className="activitybar" aria-label="Activity bar">
          <button className={`activity-button ${sidebarView === 'explorer' ? 'active' : ''}`} aria-label="Explorer" aria-pressed={sidebarView === 'explorer'} onClick={() => selectSidebar('explorer')}><Files size={19} /></button>
          <button className={`activity-button ${sidebarView === 'search' ? 'active' : ''}`} aria-label="Search" aria-pressed={sidebarView === 'search'} onClick={() => selectSidebar('search')}><Search size={19} /></button>
          <div className="activity-spacer" />
          <button className={`activity-button ${sidebarView === 'settings' ? 'active' : ''}`} aria-label="Settings" aria-pressed={sidebarView === 'settings'} onClick={() => selectSidebar('settings')}><Settings2 size={19} /></button>
        </aside>

        <aside className="explorer">
          <div className="panel-heading">
            <span>{sidebarView === 'explorer' ? 'Explorer' : sidebarView === 'search' ? 'Search' : 'Settings'}</span>
            <div className="panel-heading-actions">
              {sidebarView === 'explorer' && <button aria-label="New file" title="New file" onClick={addFile}><FilePlus2 size={15} /></button>}
              <button className="sidebar-dismiss mobile-icon" aria-label="Close sidebar" onClick={() => setSidebarOpen(false)}><X size={17} /></button>
            </div>
          </div>
          <nav className="sidebar-tabs" aria-label="Sidebar views">
            <button className={sidebarView === 'explorer' ? 'selected' : ''} onClick={() => setSidebarView('explorer')}><Files size={14} /> Explorer</button>
            <button className={sidebarView === 'search' ? 'selected' : ''} onClick={() => setSidebarView('search')}><Search size={14} /> Search</button>
            <button className={sidebarView === 'settings' ? 'selected' : ''} onClick={() => setSidebarView('settings')}><Settings2 size={14} /> Settings</button>
          </nav>

          {sidebarView === 'explorer' && (
            <>
              <div className="project-heading"><ChevronDown size={14} /><span>PIXEL-STUDIO</span><div className="project-tools"><button aria-label="New file" title="New file" onClick={addFile}><FilePlus2 size={15} /></button><button aria-label="New folder" title="New folder" onClick={addFolder}><FolderPlus size={15} /></button><button aria-label="Refresh preview" title="Refresh preview" onClick={() => setPreviewKey((key) => key + 1)}><Activity size={14} /></button></div></div>
              <label className="search-box"><SearchIcon /><input className="file-search" value={fileFilter} onChange={(event) => setFileFilter(event.target.value)} placeholder="Find a file" /></label>
              <nav className="file-tree" aria-label="Project files">
                {filteredTree.length ? filteredTree.map((node) => (
                  <TreeItem
                    key={node.path}
                    node={node}
                    activeFile={activeFile}
                    openFiles={openFiles}
                    openFile={openFile}
                    onRename={renameFile}
                    onDelete={deleteFile}
                    filterActive={Boolean(fileFilter.trim())}
                  />
                )) : <p className="empty-search">No matching files</p>}
              </nav>
              <div className="explorer-footer"><span className="green-indicator" /> All changes saved locally</div>
            </>
          )}

          {sidebarView === 'search' && (
            <section className="search-panel">
              <label className="search-box project-search-box"><SearchIcon /><input className="project-search" value={projectSearch} onChange={(event) => setProjectSearch(event.target.value)} placeholder="Search in files" /></label>
              <div className="search-results" aria-live="polite">
                {!projectSearch.trim() ? <p className="sidebar-hint">Search across all project files.</p> : searchResults.length ? searchResults.map((result, index) => (
                  <button key={`${result.path}:${result.line}:${index}`} className="search-result" onClick={() => openFile(result.path)}>
                    <span className="search-result-file">{fileIcon(result.path)} {result.path}<small>:{result.line}</small></span>
                    <span className="search-result-code">{result.content}</span>
                  </button>
                )) : <p className="sidebar-hint">No matches found.</p>}
              </div>
            </section>
          )}

          {sidebarView === 'settings' && (
            <section className="settings-panel">
              <p className="settings-section-label">EDITOR</p>
              <label className="setting-row">
                <span><strong>Live preview</strong><small>Refresh the web preview as you edit.</small></span>
                <input type="checkbox" checked={showPreview} onChange={(event) => setShowPreview(event.target.checked)} />
              </label>
              <p className="settings-section-label">AI ASSISTANT</p>
              <div className="settings-status"><Sparkles size={15} /><span><strong>GroqCloud</strong><small>{aiStatus}</small></span></div>
              <p className="settings-note">External requests stay disabled unless Groq is explicitly enabled in the server configuration.</p>
              <p className="settings-section-label">WORKSPACE</p>
              <div className="settings-status"><Check size={15} /><span><strong>Saved on this device</strong><small>Files and open tabs persist in this browser.</small></span></div>
            </section>
          )}
        </aside>

        <main className="editor-workspace">
          <div className="tabbar">
            <div className="open-tabs" role="tablist" aria-label="Open files">
              {openFiles.map((path) => (
                <div className={`file-tab ${path === activeFile ? 'active' : ''}`} key={path}>
                  <button role="tab" aria-selected={path === activeFile} className="tab-select" title={path} onClick={() => setActiveFile(path)}>{fileIcon(path)}<span>{path.split('/').at(-1)}</span></button>
                  <button className="tab-close" aria-label={`Close ${path}`} title={`Close ${path}`} onClick={() => closeFile(path)}><X size={13} /></button>
                </div>
              ))}
              {!openFiles.length && <span className="no-open-files">No files open</span>}
            </div>
            <div className="tab-spacer" />
            <button className="editor-tool" title="Download current file" onClick={() => activeFile && downloadFile(activeFile, activeContent)} disabled={!activeFile}><ArrowDownToLine size={15} /></button>
            <button className={`editor-tool ${showPreview ? 'tool-active' : ''}`} title="Toggle live preview" onClick={() => setShowPreview((show) => !show)}><Globe2 size={15} /></button>
            <button className="editor-tool assistant-toggle" title="Open AI assistant" onClick={() => setAssistantOpen((open) => !open)}><PanelRightClose size={15} /></button>
          </div>
          <section className={`editor-and-preview ${showPreview ? 'with-preview' : ''}`}>
            {activeFile ? (
              <div className="code-editor" aria-label={`Editor for ${activeFile}`}>
                <CodeMirror
                  key={activeFile}
                  value={activeContent}
                  height="100%"
                  theme={oneDark}
                  extensions={[languageExtension(activeFile)]}
                  onChange={updateFile}
                  basicSetup={{ lineNumbers: true, foldGutter: true, highlightActiveLine: true, autocompletion: true }}
                  aria-label={`Code editor for ${activeFile}`}
                />
              </div>
            ) : <div className="empty-editor"><Files size={22} /><strong>No file is open</strong><span>Choose a file from Explorer or create a new one.</span><button onClick={addFile}><FilePlus2 size={14} /> New file</button></div>}
            {showPreview && (
              <section className="preview-pane">
                <div className="preview-header"><div><span className="live-dot" /> Live preview</div><span className="preview-url"><Globe2 size={12} /> localhost:3000</span><button title="Refresh preview" aria-label="Refresh preview" onClick={() => setPreviewKey((key) => key + 1)}><ArrowUpRight size={14} /></button></div>
                <iframe key={previewKey} title="Live website preview" sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={createPreviewDocument(workspace)} />
              </section>
            )}
          </section>
          <footer className="statusbar">
            <div className="status-left"><span><GitBranchIcon /> main</span><span><Check size={12} /> 0 errors</span></div>
            <div className="status-right"><span>Ln 1, Col 1</span><span>UTF-8</span><span>{getLanguage(activeFile) === 'javascript' ? 'JavaScript' : getLanguage(activeFile).toUpperCase()}</span><span className="status-responsive"><Monitor size={13} /> Responsive</span></div>
          </footer>
        </main>

        <aside className="assistant-panel">
          <div className="assistant-header"><div className="assistant-title-icon"><Sparkles size={15} /></div><div><strong>CodeMind AI</strong><span>{aiStatus}</span></div><span className="assistant-header-spacer" /><button className="assistant-close mobile-icon" aria-label="Close AI assistant" onClick={() => setAssistantOpen(false)}><X size={17} /></button><button aria-label="Assistant settings"><MoreHorizontal size={18} /></button></div>
          <div className="mode-switch" role="tablist" aria-label="AI mode">
            <button role="tab" aria-selected={mode === 'chat'} className={mode === 'chat' ? 'selected' : ''} onClick={() => setMode('chat')}><MessageSquareText size={14} /> Chat</button>
            <button role="tab" aria-selected={mode === 'agent'} className={mode === 'agent' ? 'selected' : ''} onClick={() => setMode('agent')}><Bot size={14} /> Agent <span className="agent-new">NEW</span></button>
          </div>
          <div className="assistant-context"><span className="context-led" /> Working in <strong>pixel-studio</strong><span className="context-file">{activeFile}</span></div>
          <div className="conversation">
            {messages.map((message, index) => {
              const proposal = message.proposalId && pendingProposals.find((item) => item.id === message.proposalId)
              return (
                <div className={`message ${message.role}`} key={message.proposalId ?? `${index}-${message.role}`}>
                  {message.role === 'assistant' && <div className="message-avatar"><Sparkles size={13} /></div>}
                  <div className="message-content">
                    <div className="message-meta">{message.role === 'assistant' ? 'CodeMind' : 'You'} <span>{message.role === 'assistant' ? '· AI' : '· just now'}</span></div>
                    <p>{formatMessage(message.content)}</p>
                    {proposal && (
                      <ProposalReview
                        proposal={proposal}
                        workspace={workspace}
                        onApply={() => applyProposal(proposal.id)}
                        onReject={() => rejectProposal(proposal.id)}
                      />
                    )}
                  </div>
                </div>
              )
            })}
            {busy && <div className="message assistant"><div className="message-avatar"><Sparkles size={13} /></div><div className="typing"><span /><span /><span /></div></div>}
            <div ref={messageEndRef} />
          </div>
          <div className="suggestions">
            <span>TRY ASKING</span>
            <button onClick={() => setPrompt('Explain what this file does in simple terms.')}>Explain this file <ArrowUpRight size={12} /></button>
            <button onClick={() => { setMode('agent'); setPrompt('Improve the visual design of this landing page and update the relevant files.') }}>Improve my design <ArrowUpRight size={12} /></button>
          </div>
          <form className="composer" onSubmit={sendMessage}>
            {mode === 'agent' && <div className="agent-notice"><Bot size={13} /> Agent can edit project files</div>}
            <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} placeholder={mode === 'agent' ? 'Ask Agent to build or change something...' : 'Ask anything about your code...'} rows={2} />
            <div className="composer-footer"><span><Command size={12} /> Enter to send</span><button type="submit" aria-label="Send message" disabled={busy || !prompt.trim()}><Send size={15} /></button></div>
          </form>
          <div className="ai-footnote">AI can make mistakes. Review generated changes.</div>
        </aside>
      </div>
    </div>
  )
}

function TreeItem({ node, activeFile, openFiles, openFile, onRename, onDelete, filterActive, depth = 0 }: {
  node: TreeNode
  activeFile: string
  openFiles: string[]
  openFile: (path: string) => void
  onRename: (path: string) => void
  onDelete: (path: string) => void
  filterActive: boolean
  depth?: number
}) {
  const [expanded, setExpanded] = useState(true)
  const isFolder = Boolean(node.children)
  if (isFolder) {
    return (
      <div>
        <button className="tree-row folder-row" style={{ paddingLeft: `${12 + depth * 15}px` }} onClick={() => setExpanded((open) => !open)}>
          {expanded || filterActive ? <ChevronDown size={13} /> : <ChevronRight size={13} />}<Folder size={15} className="folder-icon" /><span>{node.name}</span>
        </button>
        {(expanded || filterActive) && node.children?.map((child) => (
          <TreeItem
            key={child.path}
            node={child}
            activeFile={activeFile}
            openFiles={openFiles}
            openFile={openFile}
            onRename={onRename}
            onDelete={onDelete}
            filterActive={filterActive}
            depth={depth + 1}
          />
        ))}
      </div>
    )
  }
  return (
    <div className={`tree-file-entry ${activeFile === node.path ? 'selected' : ''} ${openFiles.includes(node.path) ? 'is-open' : ''}`}>
      <button className="tree-row file-row" style={{ paddingLeft: `${27 + depth * 15}px` }} onClick={() => openFile(node.path)}>{fileIcon(node.path)}<span>{node.name}</span></button>
      <div className="tree-file-actions">
        <button aria-label={`Rename ${node.path}`} title="Rename file" onClick={() => onRename(node.path)}><Pencil size={12} /></button>
        <button aria-label={`Delete ${node.path}`} title="Delete file" onClick={() => onDelete(node.path)}><Trash2 size={12} /></button>
      </div>
    </div>
  )
}

function formatMessage(content: string) {
  return content.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>
    if (part.startsWith('`') && part.endsWith('`')) return <code key={index}>{part.slice(1, -1)}</code>
    return part
  })
}

function buildProposalDiff(before: string, after: string) {
  const oldLines = before ? before.split('\n') : []
  const newLines = after ? after.split('\n') : []
  let prefix = 0
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix += 1
  let suffix = 0
  while (
    suffix < oldLines.length - prefix
    && suffix < newLines.length - prefix
    && oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) suffix += 1

  const changedOldEnd = oldLines.length - suffix
  const changedNewEnd = newLines.length - suffix
  const rows = oldLines.slice(Math.max(0, prefix - 2), prefix).map((text) => ({ kind: 'context', text }))
  rows.push(...oldLines.slice(prefix, changedOldEnd).map((text) => ({ kind: 'removed', text })))
  rows.push(...newLines.slice(prefix, changedNewEnd).map((text) => ({ kind: 'added', text })))
  rows.push(...oldLines.slice(changedOldEnd, changedOldEnd + 2).map((text) => ({ kind: 'context', text })))
  return rows.length ? rows : [{ kind: 'context', text: 'No content changes.' }]
}

function ProposalReview({ proposal, workspace, onApply, onReject }: {
  proposal: PendingProposal
  workspace: Workspace
  onApply: () => void
  onReject: () => void
}) {
  const paths = Object.keys(proposal.files)
  return (
    <section className="proposal-review" aria-label="Proposed file changes">
      <div className="proposal-heading">
        <div><Sparkles size={13} /><strong>Proposed changes</strong></div>
        <span>{paths.length} {paths.length === 1 ? 'file' : 'files'}</span>
      </div>
      <p className="proposal-note">Review the diffs. Your workspace will not change until you apply them.</p>
      <div className="proposal-file-list">
        {paths.map((path) => {
          const before = workspace[path]?.content ?? ''
          const isNew = !Object.hasOwn(workspace, path)
          return (
            <details className="proposal-file" key={path} open>
              <summary>{fileIcon(path)}<span title={path}>{path}</span><small>{isNew ? 'New file' : 'Edit'}</small></summary>
              <pre className="proposal-diff">
                {buildProposalDiff(before, proposal.files[path].content).map((row, index) => (
                  <span className={`diff-line ${row.kind}`} key={`${index}-${row.kind}`}>
                    <b>{row.kind === 'added' ? '+' : row.kind === 'removed' ? '−' : ' '}</b>{row.text || ' '}
                  </span>
                ))}
              </pre>
            </details>
          )
        })}
      </div>
      <div className="proposal-actions">
        <button className="proposal-reject" onClick={onReject}><X size={13} /> Reject</button>
        <button className="proposal-apply" onClick={onApply}><Check size={13} /> Apply {paths.length} {paths.length === 1 ? 'change' : 'changes'}</button>
      </div>
    </section>
  )
}

function downloadFile(name: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name.split('/').at(-1) ?? 'file.txt'
  link.click()
  URL.revokeObjectURL(url)
}

function SearchIcon() { return <SearchGlyph /> }
function SearchGlyph() {
  return <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="4.6" stroke="currentColor" strokeWidth="1.4" /><path d="m10.5 10.5 3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
}
function GitBranchIcon() { return <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="4" cy="3" r="1.5" stroke="currentColor" /><circle cx="4" cy="13" r="1.5" stroke="currentColor" /><circle cx="12" cy="5" r="1.5" stroke="currentColor" /><path d="M4 4.5v7M5.5 13c3 0 1-6.5 5-6.5" stroke="currentColor" /></svg>
}

export default App
