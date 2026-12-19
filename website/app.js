// The landing page and the reference share controls, including during a Pages subpath deployment.
const root = document.documentElement
const themeButton = document.querySelector('#theme')
const localeButton = document.querySelector('#locale')
const systemTheme = matchMedia('(prefers-color-scheme: dark)')
const labels = {
  en: { copy: 'Copy', copied: 'Copied', select: 'Select and copy', theme: 'Dark theme', tabs: 'Handler examples', docs: 'Documentation', summary: 'Register Node routes from controller names or generate a manifest for Fetch Workers.' },
  zh: { copy: '复制', copied: '已复制', select: '请手动复制', theme: '深色主题', tabs: '处理函数示例', docs: '使用指南', summary: '通过控制器文件名注册 Node 路由，或构建 Fetch Worker 使用的清单。' },
}

function saved(key) {
  // Storage is optional: private browser modes must still allow switching.
  try { return localStorage.getItem(key) } catch { return null }
}

function save(key, value) {
  try { localStorage.setItem(key, value) } catch { /* keep this page interactive */ }
}

let theme = saved('theme')
function paintTheme() {
  const dark = theme === 'dark' || (theme !== 'light' && systemTheme.matches)
  root.dataset.theme = dark ? 'dark' : 'light'
  themeButton.setAttribute('aria-pressed', String(dark))
}
paintTheme()
systemTheme.addEventListener('change', paintTheme)
themeButton.addEventListener('click', () => {
  theme = root.dataset.theme === 'dark' ? 'light' : 'dark'
  save('theme', theme)
  paintTheme()
})

const queryLang = new URLSearchParams(location.search).get('lang')
let lang = [queryLang, saved('lang')].find(value => value === 'en' || value === 'zh')
  || (navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en')

function paintLanguage() {
  const text = labels[lang]
  document.body.dataset.lang = lang
  root.lang = lang === 'zh' ? 'zh-CN' : 'en'
  document.title = 'Auto Router' + (document.body.classList.contains('reference') ? ' · ' + text.docs : '') + ' | Chaeco'
  document.querySelector('meta[name="description"]').content = text.summary
  themeButton.setAttribute('aria-label', text.theme)
  document.querySelector('.demo__tabs')?.setAttribute('aria-label', text.tabs)
  document.querySelectorAll('.copy').forEach(button => { button.textContent = text.copy })
}
localeButton.addEventListener('click', () => {
  lang = lang === 'en' ? 'zh' : 'en'
  save('lang', lang)
  paintLanguage()
})
if (queryLang === 'en' || queryLang === 'zh') save('lang', lang)

const menu = document.querySelector('#menu')
const sections = document.querySelector('#sections')
function expandMenu(open) {
  menu.setAttribute('aria-expanded', String(open))
}
menu.addEventListener('click', () => expandMenu(menu.getAttribute('aria-expanded') !== 'true'))
sections.addEventListener('click', event => {
  if (event.target.closest('a')) expandMenu(false)
})
document.querySelector('.nav').addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    expandMenu(false)
    menu.focus()
  }
})

// Explicit selection keeps the result stable for reading and does not start an animation loop.
const files = document.querySelectorAll('[data-route]')
files.forEach(file => {
  file.addEventListener('click', () => {
    files.forEach(item => item.setAttribute('aria-pressed', String(file === item)))
    document.querySelector('#pattern').textContent = file.dataset.route
    document.querySelector('#request').textContent = file.dataset.request
  })
})

const tabs = [...document.querySelectorAll('.demo__tab')]
function selectTab(active) {
  for (const tab of tabs) {
    const selected = tab === active
    const panel = document.getElementById(tab.getAttribute('aria-controls'))
    tab.tabIndex = selected ? 0 : -1
    tab.setAttribute('aria-selected', String(selected))
    panel.hidden = !selected
    panel.setAttribute('aria-labelledby', tab.id)
  }
}
tabs.forEach((tab, index) => {
  tab.id = 'example-' + tab.dataset.tab
  tab.addEventListener('click', () => selectTab(tab))
  tab.addEventListener('keydown', event => {
    const next = {
      ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    tabs[next].focus()
    selectTab(tabs[next])
  })
})
if (tabs.length) selectTab(tabs[0])

document.querySelectorAll('.command, .code-block, .demo__panel').forEach(box => {
  const code = box.querySelector('pre, code')
  if (!code) return
  const button = document.createElement('button')
  button.className = 'copy'
  button.type = 'button'
  button.setAttribute('aria-live', 'polite')
  let reset
  button.addEventListener('click', async () => {
    clearTimeout(reset)
    try {
      await navigator.clipboard.writeText(code.textContent)
      button.textContent = labels[lang].copied
    } catch {
      // Some embedded browsers restrict the Clipboard API. Leave a real selection instead.
      const range = document.createRange()
      range.selectNodeContents(code)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      button.textContent = labels[lang].select
    }
    reset = setTimeout(() => { button.textContent = labels[lang].copy }, 2300)
  })
  if (box.classList.contains('command')) box.append(button)
  else {
    let bar = box.querySelector('.code-header')
    if (!bar) {
      bar = document.createElement('div')
      bar.className = 'code-header'
      bar.textContent = box.classList.contains('demo__panel') ? 'TypeScript' : 'Code'
      box.prepend(bar)
    }
    bar.append(button)
  }
})
document.querySelectorAll('pre, .table-wrap, .overflow-x-auto').forEach(block => { block.tabIndex = 0 })
paintLanguage()
