const $ = id => document.getElementById(id)
let mode = 'pr'

document.querySelectorAll('.tab').forEach(btn => btn.addEventListener('click', () => {
  mode = btn.dataset.mode
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b === btn))
  $('prUrl').classList.toggle('hidden', mode !== 'pr')
  $('diff').classList.toggle('hidden', mode !== 'diff')
}))

function esc(s) {
  const d = document.createElement('div')
  d.textContent = s
  return d.innerHTML
}

function scoreColor(n) { return n >= 8 ? '#22c55e' : n >= 5 ? '#f59e0b' : '#ef4444' }

function render(review) {
  const byFile = {}
  review.comments.forEach(c => (byFile[c.path] ||= []).push(c))

  const files = Object.entries(byFile).map(([path, comments]) => `
    <div class="file">
      <h3>${esc(path)}</h3>
      ${comments.sort((a, b) => a.line - b.line).map(c => `
        <div class="comment ${esc(c.severity)}">
          <div class="meta"><span class="badge ${esc(c.severity)}">${esc(c.severity)}</span>line ${esc(String(c.line))}</div>
          ${esc(c.body)}
        </div>`).join('')}
    </div>`).join('')

  $('result').innerHTML = `
    <div class="card">
      <div class="head">
        <div class="score" style="background:${scoreColor(review.score)}">${esc(String(review.score))}/10</div>
        <p>${esc(review.summary)}</p>
      </div>
      ${files || '<p class="sub">No line-level comments.</p>'}
    </div>`
}

function loadHistory() {
  return JSON.parse(localStorage.getItem('reviewHistory') || '[]')
}

function saveHistory(label, review) {
  const h = [{ label, review, at: new Date().toLocaleString() }, ...loadHistory()].slice(0, 10)
  localStorage.setItem('reviewHistory', JSON.stringify(h))
  renderHistory()
}

function renderHistory() {
  const h = loadHistory()
  $('historySection').classList.toggle('hidden', h.length === 0)
  $('history').innerHTML = h.map((e, i) =>
    `<li data-i="${i}"><span>${esc(e.label)}</span><span>${esc(String(e.review.score))}/10 · ${esc(e.at)}</span></li>`).join('')
  document.querySelectorAll('#history li').forEach(li =>
    li.addEventListener('click', () => render(h[li.dataset.i].review)))
}

$('go').addEventListener('click', async () => {
  const body = mode === 'pr' ? { prUrl: $('prUrl').value.trim() } : { diff: $('diff').value }
  $('go').disabled = true
  $('status').className = ''
  $('status').textContent = 'Reviewing... this can take a few seconds'
  $('result').innerHTML = ''
  try {
    const res = await fetch('/api/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'Request failed')
    $('status').textContent = ''
    render(data)
    saveHistory(mode === 'pr' ? body.prUrl : 'Pasted diff (' + data.files.join(', ') + ')', data)
  } catch (e) {
    $('status').className = 'err'
    $('status').textContent = e.message
  } finally {
    $('go').disabled = false
  }
})

renderHistory()
