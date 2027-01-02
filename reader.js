const $ = selector => document.querySelector(selector)
const paper = $('#paper'), mark = $('#mark'), dialog = $('#editor'), input = $('textarea')
const segmenter = new Intl.Segmenter('ko', {granularity:'grapheme'})
const range = document.createRange()
const settingsKey = 'hangot.reader.settings'
const textKey = 'hangot.reader.text'
const positionKey = 'hangot.reader.position'
const saveStatus = $('#save-status')
const heightSlider = $('#height')
const rateButton = $('#double-rate')
const options = {initials:false, first:false, forward:false}
const initials = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'
let previewOriginal = false
let lines = [], row = 0, column = 0, font = 56, rate = 1, count = 0
let held = '', timer, original = ''
let canSavePosition = false
let motion, frame, repeating = false
let paperX = 0, paperY = 0
// Slow and brisk reading presets, in milliseconds per character.
const repeatInterval = () => rate === 2 ? 170 : 280

function restoreSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(settingsKey))
    if (!saved) return
    if (Number.isInteger(saved.font) && saved.font >= 24 && saved.font <= 112 && saved.font % 4 === 0) {
      font = saved.font
    }
    if (saved.rate === 2) rate = 2
    if (saved.options) {
      for (const key of Object.keys(options)) options[key] = saved.options[key] === true
    } else {
      options.initials = saved.readingMode === 'initials' || (!saved.readingMode && saved.initialsOnly === true)
      options.first = saved.readingMode === 'first'
    }
    if (Number.isInteger(saved.height) && saved.height >= heightSlider.min && saved.height <= heightSlider.max) {
      heightSlider.value = saved.height
    }
    if (!saved.options || saved.rate === 3) saveSettings()
  } catch {
    // Keep the defaults if storage is unavailable or the saved data is unreadable.
  }
}

function saveSettings() {
  try {
    localStorage.setItem(settingsKey, JSON.stringify({font, height: heightSlider.valueAsNumber, rate, options}))
  } catch {
    // Reading and adjustments still work when the browser blocks storage.
  }
}

function savePosition() {
  if (!canSavePosition) return
  try {
    localStorage.setItem(positionKey, JSON.stringify(bookmark()))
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

const sample = '창가에 햇살이 머물고\n커피 향이 방 안에 번진다.\n한 글자씩 천천히 읽다 보면\n어느새 마음이 고요해진다.\n오늘은 조금 느려도 좋다.'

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
    load(sample, {row: 2, column: 4})
  }
}

function toInitials(source) {
  // Each initial covers 21 vowels and 28 possible final consonant states.
  return source.replace(/[가-힣]/g, syllable =>
    initials[Math.floor((syllable.charCodeAt(0) - 0xac00) / (21 * 28))])
}

// Keep each grapheme in the layout, including variable-width letters and emoji.
// Whitespace gaps in the navigation offsets mark the start of a new word.
function renderLine(element, source, positions) {
  const fragment = document.createDocumentFragment()
  let previousEnd = 0
  const cells = positions.map(([start, end], i) => {
    if (start > previousEnd) fragment.append(source.slice(previousEnd, start))
    const cell = document.createElement('span')
    if (i && start === previousEnd) cell.className = 'blank'
    const character = source.slice(start, end)
    cell.textContent = character
    const initial = toInitials(character)
    if (initial !== character) cell.dataset.initial = initial
    fragment.append(cell)
    previousEnd = end
    return cell
  })
  fragment.append(source.slice(previousEnd))
  element.append(fragment)
  return cells
}

function refreshText({previewOnly = false} = {}) {
  paper.classList.toggle('masked', options.first && !previewOriginal)
  paper.classList.toggle('initials', options.initials && !previewOriginal)
  // Both masks preserve the original layout and any in-flight animation.
  if (!previewOnly) center()
}

function setPreview(visible) {
  if (previewOriginal === visible) return
  previewOriginal = visible
  refreshText({previewOnly:true})
}

// Anchor to the original line and character even when a number-only line disappears.
function bookmark() {
  const current = lines[row]
  if (!current) return null
  return {lineIndex:current.lineIndex, index:current.prefixLength + current.positions[column][0]}
}

function load(text, position) {
  const fragment = document.createDocumentFragment()
  lines = []
  count = row = column = 0
  for (const [lineIndex, raw] of text.split(/\r\n?|\n/).entries()) {
    // Compose decomposed Hangul before indexing so each initial keeps the same offsets.
    const prefix = raw.match(/^\s*(?:\d+\s*(?:○\s*)?|○\s*)/u)?.[0] || ''
    const prefixLength = prefix.length
    const source = raw.slice(prefixLength).replace(/\p{Script=Hangul}+/gu, run => run.normalize('NFC'))
    const line = document.createElement('div')
    line.append(prefix)
    fragment.append(line)
    const positions = []
    for (const {segment,index} of segmenter.segment(source)) {
      if (/\S/u.test(segment)) positions.push([index,index+segment.length])
    }
    if (positions.length) {
      const cells = renderLine(line, source, positions)
      lines.push({cells,source,positions,offset:count,lineIndex,prefixLength})
    } else line.append(source || '\u200b')
    count += positions.length
  }
  paper.replaceChildren(fragment)
  if (lines.length && Number.isInteger(position?.lineIndex) && Number.isInteger(position.index)) {
    const next = lines.findIndex(line => line.lineIndex >= position.lineIndex)
    row = next < 0 ? lines.length - 1 : next
    const current = lines[row]
    if (current.lineIndex === position.lineIndex) {
      column = Math.max(0, current.positions.findIndex(([start]) => start + current.prefixLength >= position.index))
    }
  } else if (Number.isInteger(position?.row) && Number.isInteger(position.column) &&
      lines[position.row]?.positions[position.column]) {
    row = position.row
    column = position.column
  }
  refreshText()
}

function center({moving = false} = {}) {
  mark.hidden = !lines.length
  if (!lines.length) {
    $('#label').textContent = '0줄'
    $('progress').value = 0
    return
  }
  const {cells,offset} = lines[row]
  range.selectNodeContents(cells[column])
  // Measure within the paper. Both layers share the same anchor in the reading area.
  const box = range.getBoundingClientRect()
  const origin = paper.getBoundingClientRect()
  const x = origin.left - box.left - box.width/2
  const y = origin.top - box.top - box.height/2
  placePaper(x, y, moving)
  mark.style.cssText = 'width:'+Math.max(box.width,font*.32)+'px;height:'+font*1.12+'px;font-size:'+font+'px'
  $('#label').textContent = (original ? '' : '예시 · ') + (row+1)+' / '+lines.length+'줄'
  $('progress').value = (offset+column+1)/count
}

function paintPaper(x, y, opacity = 1) {
  paperX = x
  paperY = y
  paper.style.transform = `translate(${x}px, ${y}px)`
  paper.style.opacity = opacity
}

function placePaper(x, y, animate) {
  if (!animate) {
    paintPaper(x, y)
    if (motion) Object.assign(motion, {x, y, fromX:x, fromY:y, jump:false, speedX:0, speedY:0})
    return
  }
  // Repeats start at the preceding target. Interrupted taps start where painted.
  const fromX = repeating && motion ? motion.x : paperX
  const fromY = repeating && motion ? motion.y : paperY
  // Detect line jumps from consecutive targets, not the distance queued by taps.
  const dx = x - (motion?.x ?? fromX)
  const dy = y - (motion?.y ?? fromY)
  const jump = Math.abs(dx) > font * 4 || Math.abs(dy) > font * 3
  const duration = repeatInterval()
  let start = performance.now()
  let slope = null
  if (!repeating && motion && !jump && !motion.jump) {
    // Project the last painted velocity onto the new path. A bounded Hermite
    // slope keeps the curve monotone and brings it to rest at the final target.
    const vx = x - fromX, vy = y - fromY
    const distance2 = vx * vx + vy * vy
    if (distance2) {
      const speed = (motion.speedX * vx + motion.speedY * vy) / distance2
      slope = Math.max(0, Math.min(3, speed * duration))
      start = motion.paintedAt
    }
  }
  motion = {
    x, y, jump, start, duration, slope, paintedAt:start, speedX:0, speedY:0,
    fromX:jump ? x : fromX,
    fromY:jump ? y + Math.sign(fromY - y) * font * .55 : fromY
  }
  if (!frame) frame = requestAnimationFrame(animatePaper)
}

function animatePaper(now) {
  const end = motion.start + motion.duration
  if (now >= end && repeating) {
    move(held)
    // Carry sub-frame time into the next letter, without skipping after a stall.
    if (repeating) motion.start = now - end < motion.duration ? end : now
  }
  const {x, y, fromX, fromY, start, duration, jump} = motion
  const t = Math.max(0, Math.min(1, (now - start) / duration))
  const {slope} = motion
  let progress = jump ? 1 - (1 - t) ** 3 : t
  if (!repeating && !jump) {
    let derivative = 1
    if (slope !== null) {
      progress = t * t * (3 - 2 * t) + slope * t * (1 - t) ** 2
      derivative = (1 - t) * (6 * t + slope * (1 - 3 * t))
    }
    motion.speedX = (x - fromX) * derivative / duration
    motion.speedY = (y - fromY) * derivative / duration
    motion.paintedAt = now
  }
  paintPaper(fromX + (x - fromX) * progress, fromY + (y - fromY) * progress,
    jump ? .35 + .65 * progress : 1)
  if (t < 1) frame = requestAnimationFrame(animatePaper)
  else {
    frame = null
    motion = null
  }
}

function move(key) {
  if (!lines.length) return stop()
  if (key === 'ArrowRight' || (options.forward && key === 'ArrowLeft')) {
    if (column+1 < lines[row].positions.length) column++
    else { row = (row + 1) % lines.length; column = 0 }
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
  if (repeating && motion) {
    const now = performance.now()
    const remaining = motion.start + motion.duration - now
    if (remaining > 70) {
      // Preserve the current progress while shortening the remaining time.
      motion.duration *= 70 / remaining
      motion.start = now + 70 - motion.duration
    }
  }
  repeating = false
}
function repeat() {
  repeating = true
  move(held)
}
window.addEventListener('keydown', event => {
  if (event.code === 'Space' && (options.initials || options.first) && !dialog.open && !event.isComposing &&
      !event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault()
    spaceHeld = true
    if (!event.repeat) setPreview(true)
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
  if (e.code === 'Space' && spaceHeld) {
    spaceHeld = false
    e.preventDefault()
    if (!previewTouches.size) setPreview(false)
  }
  if (e.key === held) stop()
})
let spaceHeld = false
const previewTouches = new Set()
let directionTouch = null
function releaseKeys() {
  spaceHeld = false
  previewTouches.clear()
  clearTimeout(directionTouch?.timer)
  directionTouch = null
  stop()
  setPreview(false)
}
window.addEventListener('blur',releaseKeys)
document.addEventListener('visibilitychange',releaseKeys)
window.addEventListener('resize',center)

function updateRate() {
  rateButton.setAttribute('aria-pressed', rate === 2)
}
rateButton.onclick = () => {
  rate = rate === 1 ? 2 : 1
  updateRate()
  saveSettings()
}
function updateFont() {
  $('main').style.setProperty('--focus-margin', (font * .56 + 6) + 'px')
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
  $('main').style.setProperty('--focus-ratio', heightSlider.valueAsNumber / 100)
}
heightSlider.oninput = () => {
  updateHeight()
  saveSettings()
}
restoreSettings()
for (const key of Object.keys(options)) {
  const button = $('#' + key)
  button.setAttribute('aria-pressed', options[key])
  button.onclick = () => {
    options[key] = !options[key]
    button.setAttribute('aria-pressed', options[key])
    refreshText({previewOnly:true})
    saveSettings()
  }
}
updateFont()
updateRate()
updateHeight()
$('#full').hidden = !document.fullscreenEnabled
$('#full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()

const pasteButton = $('#paste')
const pasteStatus = $('#paste-status')
let editorSession = 0
dialog.addEventListener('close', () => { editorSession++ })
pasteButton.onclick = async () => {
  const session = editorSession
  const {selectionStart:start, selectionEnd:end, selectionDirection:direction} = input
  pasteButton.disabled = true
  pasteStatus.textContent = ''
  try {
    const text = await navigator.clipboard.readText()
    if (!dialog.open || session !== editorSession) return
    if (!text) throw new Error('Empty clipboard')
    input.setRangeText(text, start, end, 'end')
    input.oninput()
    input.focus()
  } catch {
    if (!dialog.open || session !== editorSession) return
    input.focus()
    input.setSelectionRange(start, end, direction)
    pasteStatus.textContent = '클립보드를 읽을 수 없어요. 입력란에서 직접 붙여넣어 주세요.'
  } finally {
    pasteButton.disabled = false
  }
}
function edit(value) {
  pasteStatus.textContent = ''
  releaseKeys()
  input.value = value
  input.oninput()
  dialog.showModal()
  input.select()
}
input.oninput = () => { $('#start').disabled = !input.value.trim() }
function startReading(text) {
  $('#paste-notice').textContent = ''
  releaseKeys()
  original = text
  load(original)
  saveReading()
}

const editButton = $('#edit')
let editPress = null
let quickPaste = false
let pastePending = false
editButton.onpointerdown = event => {
  if (!event.isPrimary || event.button !== 0) return
  editPress = event
  quickPaste = false
}
editButton.onpointercancel = editButton.onpointerleave = () => { editPress = null }
editButton.onpointerup = event => {
  if (event.pointerId !== editPress?.pointerId) return
  quickPaste = event.timeStamp - editPress.timeStamp >= 500 &&
    Math.hypot(event.clientX - editPress.clientX, event.clientY - editPress.clientY) < 15
  editPress = null
}
// Read directly in the click gesture so Safari can show its paste confirmation.
editButton.onclick = async event => {
  const direct = quickPaste && event.detail > 0
  quickPaste = false
  if (pastePending) return
  if (!direct) return edit(original)
  pastePending = true
  const session = editorSession
  try {
    const text = await navigator.clipboard.readText()
    if (dialog.open || session !== editorSession) return
    if (text.trim()) startReading(text)
    else showPasteNotice('클립보드에 읽을 글이 없어요.')
  } catch {
    showPasteNotice('붙여넣지 못했어요. Edit을 짧게 눌러 직접 붙여넣어 주세요.')
  } finally {
    pastePending = false
  }
}
let pasteNoticeTimer
function showPasteNotice(message) {
  const notice = $('#paste-notice')
  clearTimeout(pasteNoticeTimer)
  notice.textContent = message
  pasteNoticeTimer = setTimeout(() => { notice.textContent = '' }, 3500)
}
$('#cancel').onclick = () => dialog.close()
$('form').onsubmit = event => {
  event.preventDefault()
  if (!input.value.trim()) return
  dialog.close()
  startReading(input.value)
}
document.addEventListener('paste', event => {
  if (dialog.open) return
  const text = event.clipboardData.getData('text/plain')
  if (text.trim()) { event.preventDefault(); edit(text) }
})

// Assign each finger a role on contact. Only its own release ends that role.
const readingArea = $('main')
const settingsPanel = $('footer')
function suppressTextGesture(event) {
  if (event.cancelable) event.preventDefault()
}
readingArea.addEventListener('touchstart', suppressTextGesture, {passive:false})
for (const area of [readingArea, settingsPanel]) {
  area.addEventListener('selectstart', suppressTextGesture)
  area.addEventListener('contextmenu', suppressTextGesture)
}
// Preserve native button taps and range dragging.
settingsPanel.addEventListener('touchstart', event => {
  if (!event.target.closest('button, input, label')) suppressTextGesture(event)
}, {passive:false})

function swipeKey(touch, event) {
  const dx = event.clientX - touch.x, dy = event.clientY - touch.y
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return null
  if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'ArrowRight' : 'ArrowLeft'
  return dy < 0 ? 'ArrowDown' : 'ArrowUp'
}

readingArea.addEventListener('pointerdown', e => {
  if (e.pointerType !== 'touch') return
  const rect = readingArea.getBoundingClientRect()
  const x = (e.clientX - rect.left) / rect.width
  const y = (e.clientY - rect.top) / rect.height
  const key = x < .33 ? 'ArrowLeft' : x > .67 ? 'ArrowRight'
    : y < .075 ? 'ArrowUp' : y > .925 ? 'ArrowDown' : null
  readingArea.setPointerCapture(e.pointerId)
  if (!key && (options.initials || options.first)) {
    previewTouches.add(e.pointerId)
    setPreview(true)
    return
  }
  if (directionTouch) return
  const touch = {id:e.pointerId, x:e.clientX, y:e.clientY, key, active:false}
  directionTouch = touch
  if (!key) return
  touch.timer = setTimeout(() => {
    touch.active = true
    stop()
    held = key
    repeat()
  }, 300)
})

readingArea.addEventListener('pointermove', e => {
  const touch = directionTouch
  if (touch?.id === e.pointerId && !touch.active && swipeKey(touch, e)) clearTimeout(touch.timer)
})

function finishTouch(e) {
  if (previewTouches.delete(e.pointerId)) {
    if (!previewTouches.size && !spaceHeld) setPreview(false)
    return
  }
  const touch = directionTouch
  if (touch?.id !== e.pointerId) return
  clearTimeout(touch.timer)
  directionTouch = null
  if (touch.active) {
    if (held === touch.key) stop()
  } else if (e.type === 'pointerup') {
    const key = swipeKey(touch, e) || touch.key
    if (key) move(key)
  }
}
for (const type of ['pointerup','pointercancel','lostpointercapture']) {
  readingArea.addEventListener(type, finishTouch)
}

restoreReading()
document.fonts.ready.then(center)
