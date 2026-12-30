// Körs före sidan ritas, så att valt färgtema inte blinkar till. Okända värden ger Blå timmen i mörkt läge.
try {
  const saved = localStorage.getItem('swe-lite-theme') ?? ''
  if (/^(dark|light)( (varsel|block|mansken))?$/.test(saved)) document.documentElement.className = saved
} catch { /* lagringen är spärrad */ }

// Säger till om appen inte har startat. Ligger här eftersom ett fel i en modul stoppar hela app.js.
setTimeout(() => {
  if (document.querySelector('main')?.hidden) document.querySelector('.status').textContent = 'Sidan kunde inte laddas. Kontrollera anslutningen och ladda om.'
}, 15000)
