export interface WorkspaceFile {
  content: string
}

export type Workspace = Record<string, WorkspaceFile>

export const initialWorkspace: Workspace = {
  'index.html': {
    content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Pixel Studio</title>
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <main class="card">
      <div class="mark">✳</div>
      <p class="eyebrow">A little space to create</p>
      <h1>Make something<br /><span>remarkable.</span></h1>
      <p class="description">Your next great idea starts with a single line of code.</p>
      <button id="create-button">Start creating <span aria-hidden="true">↗</span></button>
      <p class="note">Thoughtfully built, one pixel at a time.</p>
    </main>
    <script src="script.js"></script>
  </body>
</html>`,
  },
  'styles.css': {
    content: `:root {
  font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  color: #f6f3ee;
  background: #101512;
  font-synthesis: none;
}

* { box-sizing: border-box; }
body {
  min-height: 100vh;
  margin: 0;
  display: grid;
  place-items: center;
  padding: 28px;
  background: radial-gradient(ellipse at 50% 20%, #1e3429 0%, #101512 67%);
}
.card { width: min(100%, 510px); text-align: center; }
.mark {
  display: grid;
  place-items: center;
  width: 54px;
  height: 54px;
  margin: 0 auto 34px;
  border: 1px solid #334b3d;
  border-radius: 17px;
  color: #b8f28b;
  font-size: 28px;
  background: #203328;
}
.eyebrow, .note { color: #a6b2a8; font-size: 13px; letter-spacing: .08em; }
.eyebrow { text-transform: uppercase; }
h1 {
  margin: 16px 0;
  font-family: ui-sans-serif, system-ui, sans-serif;
  font-size: clamp(40px, 9vw, 64px);
  line-height: 1.08;
  letter-spacing: -.06em;
}
h1 span { color: #b8f28b; }
.description { margin: 20px 0 28px; color: #b5bdb6; font-size: 16px; }
button {
  padding: 13px 18px;
  border: 0;
  border-radius: 10px;
  color: #152116;
  background: #b8f28b;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
button span { margin-left: 14px; }
.note { margin-top: 35px; letter-spacing: .02em; }
`,
  },
  'script.js': {
    content: `const button = document.querySelector('#create-button');

button?.addEventListener('click', () => {
  button.textContent = 'You just made something ✨';
});`,
  },
  'README.md': {
    content: `# Pixel Studio

A tiny creative landing page you can customize in CodeMind. Edit the files and see the preview update as you type.
`,
  },
}

export function getLanguage(path: string): 'html' | 'css' | 'javascript' | 'markdown' | 'json' | 'text' {
  const extension = path.split('.').pop()?.toLowerCase()
  if (extension === 'html' || extension === 'htm') return 'html'
  if (extension === 'css') return 'css'
  if (extension === 'js' || extension === 'jsx' || extension === 'ts' || extension === 'tsx') return 'javascript'
  if (extension === 'md') return 'markdown'
  if (extension === 'json') return 'json'
  return 'text'
}

export function createPreviewDocument(workspace: Workspace): string {
  let html = workspace['index.html']?.content ?? '<!doctype html><html><body><h1>Create an index.html file to get started.</h1></body></html>'
  const resolveAsset = (path: string) => path.replace(/^\.?\//, '')
  const stylesheet = workspace['styles.css']?.content
  const script = workspace['script.js']?.content

  html = html.replace(/<link\b[^>]*href=["']([^"']+)["'][^>]*>/gi, (tag, href: string) => {
    const asset = workspace[resolveAsset(href)]
    return asset ? `<style>\n${asset.content}\n</style>` : tag
  })
  html = html.replace(/<script\b([^>]*?)src=["']([^"']+)["']([^>]*)>\s*<\/script>/gi, (tag, before: string, src: string, after: string) => {
    const asset = workspace[resolveAsset(src)]
    return asset ? `<script${before}${after}>\n${asset.content}\n</script>` : tag
  })

  if (stylesheet && !/<link\b[^>]*href=["'](?:\.\/)?styles\.css["']/i.test(workspace['index.html']?.content ?? '')) {
    html = html.replace('</head>', `<style>\n${stylesheet}\n</style>\n</head>`)
  }
  if (script && !/<script\b[^>]*src=["'](?:\.\/)?script\.js["']/i.test(workspace['index.html']?.content ?? '')) {
    html = html.replace('</body>', `<script>\n${script}\n</script>\n</body>`)
  }
  return html
}
