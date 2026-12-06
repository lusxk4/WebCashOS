// Aplica o tema antes da renderização para evitar "flash" (preferência persistida por usuário).
// Arquivo externo (e não inline) para permitir a CSP script-src 'self'.
try {
  var t = localStorage.getItem('webcash-theme') || 'system'
  var dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  if (dark) document.documentElement.classList.add('dark')
} catch (e) {}
