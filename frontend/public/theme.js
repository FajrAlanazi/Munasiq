// runs before paint so dark mode doesn't flash white. Separate file because the CSP blocks inline scripts
(function () {
  var root = document.documentElement, theme, lang
  try {
    theme = localStorage.getItem('munassiq-theme')
    lang = localStorage.getItem('munassiq-lang')
  } catch (e) { /* private mode */ }
  root.dataset.theme = theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
  if (lang === 'en') { root.lang = 'en'; root.dir = 'ltr' }
})()
