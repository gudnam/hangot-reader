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
const smoothButton = $('#smooth')
const cleanButton = $('#clean')
let clean = false
const modeButton = $('#reading-mode')
const modes = ['normal', 'initials', 'first']
const modeLabels = {normal:'일반', initials:'초성', first:'첫말'}
const initials = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'
let readingMode = 'normal'
let previewOriginal = false
let lines = [], row = 0, column = 0, font = 56, rate = 1, count = 0
let held = '', timer, original = ''
let canSavePosition = false
let motionMode = 'instant', motion, repeating = false
// Slow and brisk reading presets, in milliseconds per character.
const repeatInterval = () => rate === 2 ? 190 : 280

function restoreSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(settingsKey))
    if (!saved) return
    if (Number.isInteger(saved.font) && saved.font >= 24 && saved.font <= 112 && saved.font % 4 === 0) {
      font = saved.font
    }
    if (saved.rate === 2) rate = 2
    if (saved.motionMode === 'smooth') motionMode = 'smooth'
    clean = saved.clean === true
    if (modes.includes(saved.readingMode)) readingMode = saved.readingMode
    else if (saved.initialsOnly === true) readingMode = 'initials'
    if (Number.isInteger(saved.height) && saved.height >= heightSlider.min && saved.height <= heightSlider.max) {
      heightSlider.value = saved.height
    }
    if (saved.rate === 3) localStorage.setItem(settingsKey, JSON.stringify({...saved, rate:1}))
  } catch {
    // Keep the defaults if storage is unavailable or the saved data is unreadable.
  }
}

function saveSettings() {
  try {
    localStorage.setItem(settingsKey, JSON.stringify({font, height: heightSlider.valueAsNumber, rate, motionMode, readingMode, clean}))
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
  paper.classList.toggle('masked', readingMode === 'first' && !previewOriginal)
  paper.classList.toggle('initials', readingMode === 'initials' && !previewOriginal)
  // Both masks preserve the original layout and any in-flight animation.
  if (!previewOnly) center()
}

function setPreview(visible) {
  if (previewOriginal === visible) return
  previewOriginal = visible
  refreshText({previewOnly:true})
}

function nextMode() {
  return modes[(modes.indexOf(readingMode) + 1) % modes.length]
}

function updateModeButton() {
  modeButton.textContent = modeLabels[readingMode]
  modeButton.dataset.mode = readingMode
  modeButton.title = modeLabels[nextMode()] + ' 모드로 전환'
  modeButton.setAttribute('aria-label', '현재 모드 ' + modeLabels[readingMode] + ', ' + modeButton.title)
}

modeButton.onclick = () => {
  releaseKeys()
  readingMode = nextMode()
  updateModeButton()
  refreshText()
  saveSettings()
}

// Anchor to the original line and character even when a number-only line disappears.
function bookmark() {
  const current = lines[row]
  if (!current) return null
  return {lineIndex:current.lineIndex, index:current.prefixLength + current.positions[column][0]}
}

cleanButton.onclick = () => {
  releaseKeys()
  clean = !clean
  cleanButton.setAttribute('aria-pressed', clean)
  load(original || sample, bookmark())
  saveSettings()
  savePosition()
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
    if (!clean) line.append(prefix)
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
  placePaper(x, y, moving && motionMode === 'smooth')
  mark.style.cssText = 'width:'+Math.max(box.width,font*.32)+'px;height:'+font*1.12+'px;font-size:'+font+'px'
  $('#label').textContent = (original ? '' : '예시 · ') + (row+1)+' / '+lines.length+'줄'
  $('progress').value = (offset+column+1)/count
}

function placePaper(x, y, animate) {
  // The inline transform holds the last target even if the compositor is behind.
  // Only interrupted single steps need the currently visible position.
  const from = animate && !repeating ? getComputedStyle(paper).transform : paper.style.transform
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
      duration: repeatInterval(),
      easing: jump ? 'cubic-bezier(.2, .65, .3, 1)' : 'linear'
    })
  }
}

function move(key) {
  if (!lines.length) return stop()
  if (key === 'ArrowRight') {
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
  if (event.code === 'Space' && readingMode !== 'normal' && !dialog.open && !event.isComposing &&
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

function updateMotion() {
  smoothButton.setAttribute('aria-pressed', motionMode === 'smooth')
}
smoothButton.onclick = () => {
  motionMode = motionMode === 'instant' ? 'smooth' : 'instant'
  if (motionMode === 'instant') motion?.cancel()
  updateMotion()
  saveSettings()
}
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
cleanButton.setAttribute('aria-pressed', clean)
updateModeButton()
updateMotion()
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
    : y < .22 ? 'ArrowUp' : y > .78 ? 'ArrowDown' : null
  readingArea.setPointerCapture(e.pointerId)
  if (!key && readingMode !== 'normal') {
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
