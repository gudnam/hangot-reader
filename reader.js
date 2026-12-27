const $ = selector => document.querySelector(selector)
const paper = $('#paper'), mark = $('#mark'), dialog = $('#editor'), input = $('textarea')
const segmenter = new Intl.Segmenter('ko', {granularity:'grapheme'})
const range = document.createRange()
const settingsKey = 'hangot.reader.settings'
const textKey = 'hangot.reader.text'
const positionKey = 'hangot.reader.position'
const saveStatus = $('#save-status')
const heightSlider = $('#height')
const rateButtons = document.querySelectorAll('[data-rate]')
const motionButtons = document.querySelectorAll('[data-motion]')
const initialsButton = $('#initials')
const initials = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'
let initialsOnly = false
let previewOriginal = false
let lines = [], row = 0, column = 0, font = 56, rate = 1, count = 0
let held = '', timer, original = ''
let canSavePosition = false
let motionMode = 'instant', motion, repeating = false
const repeatInterval = () => 250 / rate

function restoreSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(settingsKey))
    if (!saved) return
    if (Number.isInteger(saved.font) && saved.font >= 24 && saved.font <= 112 && saved.font % 4 === 0) {
      font = saved.font
    }
    if ([1, 2, 3].includes(saved.rate)) rate = saved.rate
    if (saved.motionMode === 'smooth') motionMode = 'smooth'
    initialsOnly = saved.initialsOnly === true
    if (Number.isInteger(saved.height) && saved.height >= heightSlider.min && saved.height <= heightSlider.max) {
      heightSlider.value = saved.height
    }
  } catch {
    // Keep the defaults if storage is unavailable or the saved data is unreadable.
  }
}

function saveSettings() {
  try {
    localStorage.setItem(settingsKey, JSON.stringify({font, height: heightSlider.valueAsNumber, rate, motionMode, initialsOnly}))
  } catch {
    // Reading and adjustments still work when the browser blocks storage.
  }
}

function savePosition() {
  if (!canSavePosition) return
  try {
    localStorage.setItem(positionKey, JSON.stringify({row, column}))
  } catch {
    canSavePosition = false
    saveStatus.textContent = '읽던 위치를 저장할 수 없어요.'
  }
}

function saveReading() {
  try {
    localStorage.setItem(textKey, original)
    canSavePosition = true
    saveStatus.textContent = ''
    savePosition()
  } catch {
    canSavePosition = false
    saveStatus.textContent = '이 브라우저에 글과 위치를 저장할 수 없어요.'
  }
}

// A different text opened in another tab owns the saved position now.
window.addEventListener('storage', event => {
  if (canSavePosition && (event.key === textKey || event.key === null)) {
    canSavePosition = false
    saveStatus.textContent = '다른 탭에서 저장한 글이 바뀌어 이 탭의 위치 저장을 멈췄어요.'
  }
})

function restoreReading() {
  let position
  try {
    original = localStorage.getItem(textKey) || ''
    position = JSON.parse(localStorage.getItem(positionKey))
  } catch {
    // A damaged bookmark should not prevent loading readable text.
  }
  if (original.trim()) {
    canSavePosition = true
    load(original, position)
  } else {
    original = ''
    load('창가에 햇살이 머물고\n커피 향이 방 안에 번진다.\n한 글자씩 천천히 읽다 보면\n어느새 마음이 고요해진다.\n오늘은 조금 느려도 좋다.', {row: 2, column: 4})
  }
}

function displayText(source) {
  if (!initialsOnly || previewOriginal) return source
  // Each initial covers 21 vowels and 28 possible final consonant states.
  return source.replace(/[가-힣]/g, syllable =>
    initials[Math.floor((syllable.charCodeAt(0) - 0xac00) / (21 * 28))])
}

function refreshText() {
  for (const {node, source} of lines) node.data = displayText(source)
  center()
}

function endPreview() {
  if (!previewOriginal) return
  previewOriginal = false
  refreshText()
}

initialsButton.onclick = () => {
  stop()
  previewOriginal = false
  initialsOnly = !initialsOnly
  initialsButton.setAttribute('aria-pressed', initialsOnly)
  refreshText()
  saveSettings()
}

function load(text, position) {
  const fragment = document.createDocumentFragment()
  lines = []
  count = row = column = 0
  for (const raw of text.split(/\r\n?|\n/)) {
    // Compose decomposed Hangul before indexing so each initial keeps the same offsets.
    const source = raw.replace(/\p{Script=Hangul}+/gu, run => run.normalize('NFC'))
    const line = document.createElement('div')
    const node = document.createTextNode(displayText(source) || '\u200b')
    line.append(node)
    fragment.append(line)
    const positions = []
    for (const {segment,index} of segmenter.segment(source)) {
      if (/\S/u.test(segment)) positions.push([index,index+segment.length])
    }
    if (positions.length) lines.push({node,source,positions,offset:count})
    count += positions.length
  }
  paper.replaceChildren(fragment)
  if (Number.isInteger(position?.row) && Number.isInteger(position.column) &&
      lines[position.row]?.positions[position.column]) {
    row = position.row
    column = position.column
  }
  center()
}

function center({moving = false} = {}) {
  const {node,positions,offset} = lines[row]
  const [start,end] = positions[column]
  range.setStart(node,start)
  range.setEnd(node,end)
  // Measure within the paper. Both layers share the same anchor in the reading area.
  const box = range.getBoundingClientRect()
  const origin = paper.getBoundingClientRect()
  const x = origin.left - box.left - box.width/2
  const y = origin.top - box.top - box.height/2
  placePaper(x, y, moving && motionMode === 'smooth')
  mark.style.cssText = 'width:'+Math.max(box.width,font*.32)+'px;height:'+font*1.12+'px;font-size:'+font+'px'
  $('#label').textContent = (original ? '' : '예시 · ') + (row+1)+' / '+lines.length+'줄'
  $('progress').value = (offset+column+1)/count
}

function placePaper(x, y, animate) {
  // Read the visible position before cancelling an interrupted step.
  const from = animate ? getComputedStyle(paper).transform : null
  motion?.cancel()
  motion = null
  paper.style.transform = `translate(${x}px, ${y}px)`
  if (animate) {
    const current = new DOMMatrix(from)
    const dx = current.m41 - x
    const dy = current.m42 - y
    const jump = Math.abs(dx) > font * 4 || Math.abs(dy) > font * 3
    // A long line can be many screens wide. Bring the new line in locally.
    const startFrame = jump
      ? {transform: `translate(${x}px, ${y + Math.sign(dy) * font * .55}px)`, opacity: .35}
      : {transform: from, opacity: 1}
    motion = paper.animate([startFrame, {transform: paper.style.transform, opacity: 1}], {
      duration: repeating ? repeatInterval() : 145,
      easing: repeating && !jump ? 'linear' : 'cubic-bezier(.2, .65, .3, 1)'
    })
  }
}

function move(key) {
  if (key === 'ArrowRight') {
    if (column+1 < lines[row].positions.length) column++
    else if (row+1 < lines.length) { row++; column = 0 }
    else return stop()
  } else if (key === 'ArrowLeft') {
    if (column) column--
    else if (row) column = lines[--row].positions.length-1
    else return stop()
  } else {
    const next = row + (key === 'ArrowDown' ? 1 : -1)
    if (!lines[next]) return stop()
    row = next
    column = 0
  }
  center({moving: true})
  savePosition()
}

function stop() {
  clearTimeout(timer)
  held = ''
  // On release, finish only the current repeat without coasting to another letter.
  if (repeating && motion?.playState === 'running') {
    const remaining = motion.effect.getTiming().duration - motion.currentTime
    if (remaining > 70) motion.updatePlaybackRate(remaining / 70)
  }
  repeating = false
}
function repeat() {
  repeating = true
  move(held)
  if (held) timer = setTimeout(repeat, repeatInterval())
}
window.addEventListener('keydown', event => {
  if ($('#review').open) return
  if (event.code === 'Space' && initialsOnly && !dialog.open && !event.isComposing &&
      !event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault()
    if (!event.repeat && !previewOriginal) {
      previewOriginal = true
      refreshText()
    }
    return
  }
  if (dialog.open || event.altKey || event.metaKey || event.ctrlKey || !event.key.startsWith('Arrow')) return
  event.preventDefault()
  if (event.repeat) return
  stop()
  held = event.key
  move(held)
  if (held) timer = setTimeout(repeat,350)
})
window.addEventListener('keyup', e => {
  if (e.code === 'Space' && previewOriginal) {
    e.preventDefault()
    endPreview()
  }
  if (e.key === held) stop()
})
function releaseKeys() {
  stop()
  endPreview()
}
window.addEventListener('blur',releaseKeys)
document.addEventListener('visibilitychange',releaseKeys)
window.addEventListener('resize',center)

function updateMotion() {
  for (const button of motionButtons) {
    button.setAttribute('aria-pressed', button.dataset.motion === motionMode)
  }
}
for (const button of motionButtons) {
  button.onclick = () => {
    motionMode = button.dataset.motion
    if (motionMode === 'instant') motion?.cancel()
    updateMotion()
    saveSettings()
  }
}
function updateRate() {
  for (const button of rateButtons) {
    button.setAttribute('aria-pressed', Number(button.dataset.rate) === rate)
  }
}
for (const button of rateButtons) {
  button.onclick = () => {
    rate = Number(button.dataset.rate)
    updateRate()
    saveSettings()
  }
}
function updateFont() {
  $('#minus').disabled = font <= 24
  $('#plus').disabled = font >= 112
  $('#size').textContent = paper.style.fontSize = font+'px'
}
function resize(delta) {
  font += delta
  updateFont()
  center()
  saveSettings()
}
$('#minus').onclick = () => resize(-4)
$('#plus').onclick = () => resize(4)
function updateHeight() {
  $('main').style.setProperty('--focus-height', heightSlider.value + '%')
}
heightSlider.oninput = () => {
  updateHeight()
  saveSettings()
}
restoreSettings()
initialsButton.setAttribute('aria-pressed', initialsOnly)
updateMotion()
updateFont()
updateRate()
updateHeight()
$('#full').hidden = !document.fullscreenEnabled
$('#full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()

function edit(value) {
  releaseKeys()
  input.value = value
  input.oninput()
  dialog.showModal()
  input.select()
}
input.oninput = () => { $('#start').disabled = !input.value.trim() }
$('#edit').onclick = () => edit(original)
$('#cancel').onclick = () => dialog.close()
$('form').onsubmit = event => {
  event.preventDefault()
  if (!input.value.trim()) return
  original = input.value
  dialog.close()
  load(original)
  saveReading()
}
document.addEventListener('paste', event => {
  if (dialog.open || $('#review').open) return
  const text = event.clipboardData.getData('text/plain')
  if (text.trim()) { event.preventDefault(); edit(text) }
})

// Swipe the page in the direction the text should travel.
const readingArea = $('main')
let touchStart
readingArea.addEventListener('pointerdown', e => {
  if (e.pointerType === 'touch' && e.isPrimary) touchStart = e
})
readingArea.addEventListener('pointercancel', () => { touchStart = null })
readingArea.addEventListener('pointerup', e => {
  if (touchStart?.pointerId !== e.pointerId) return
  const dx = e.clientX - touchStart.clientX, dy = e.clientY - touchStart.clientY
  touchStart = null
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return
  if (Math.abs(dx) > Math.abs(dy)) move(dx < 0 ? 'ArrowRight' : 'ArrowLeft')
  else move(dy < 0 ? 'ArrowDown' : 'ArrowUp')
})

restoreReading()
document.fonts.ready.then(center)
