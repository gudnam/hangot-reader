;(() => {
  const toggle = $('#camera'), preview = $('#preview'), selfie = $('#selfie')
  const record = $('#record')
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  let stream, recorder, clock, request = 0, noticeTimer
  const countdown = $('#countdown')
  let pendingStart = null

  const dock = $('.camera-dock')
  const panel = $('footer')
  const positionKey = 'hangot.reader.previewPosition'
  let position = null, drag = null
  try {
    const saved = JSON.parse(localStorage.getItem(positionKey))
    if ([saved?.x, saved?.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) {
      position = saved
    }
  } catch {}

  // Store fractions of the available travel so rotation preserves edge alignment.
  function travel() {
    return {
      x: Math.max(0, innerWidth - dock.offsetWidth - 12),
      y: Math.max(0, panel.getBoundingClientRect().top - dock.offsetHeight - 12)
    }
  }

  function placePreview(space = travel()) {
    if (!position || preview.hidden) return
    dock.style.left = 6 + position.x * space.x + 'px'
    dock.style.top = 6 + position.y * space.y + 'px'
    dock.style.bottom = 'auto'
  }

  const sizeKey = 'hangot.reader.previewLarge'
  let large = false
  try { large = localStorage.getItem(sizeKey) === 'true' } catch {}
  const viewfinder = $('#viewfinder')
  // Keep native video and page zoom gestures off the preview surface only.
  viewfinder.addEventListener('touchstart', event => event.preventDefault(), {passive:false})
  viewfinder.addEventListener('dblclick', event => event.preventDefault())
  let lastTap = null
  const distance = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
  viewfinder.addEventListener('pointerdown', event => {
    if (drag || event.button !== 0) return
    event.preventDefault()
    const rect = dock.getBoundingClientRect()
    viewfinder.setPointerCapture(event.pointerId)
    drag = {start:event, moved:false, x:event.clientX - rect.left, y:event.clientY - rect.top}
  })
  viewfinder.addEventListener('pointermove', event => {
    if (drag?.start.pointerId !== event.pointerId) return
    if (!drag.moved && distance(event, drag.start) < 8) return
    drag.moved = true
    lastTap = null
    const space = travel()
    const fraction = (offset, span) => span ? Math.min(1, Math.max(0, offset / span)) : 0
    position = {
      x: fraction(event.clientX - drag.x - 6, space.x),
      y: fraction(event.clientY - drag.y - 6, space.y)
    }
    placePreview(space)
  })
  viewfinder.addEventListener('pointerup', event => {
    if (drag?.start.pointerId !== event.pointerId || drag.moved) return
    if (event.timeStamp - drag.start.timeStamp > 350 || distance(event, drag.start) >= 8) {
      lastTap = null
      return
    }
    if (lastTap && event.timeStamp - lastTap.timeStamp <= 350 && distance(event, lastTap) <= 32) {
      large = preview.classList.toggle('large')
      try { localStorage.setItem(sizeKey, String(large)) } catch {}
      lastTap = null
    } else {
      lastTap = event
    }
  })
  function finishDrag() {
    if (!drag) return
    const moved = drag.moved
    drag = null
    if (moved && position) {
      try { localStorage.setItem(positionKey, JSON.stringify(position)) } catch {}
    }
  }
  viewfinder.addEventListener('lostpointercapture', finishDrag)
  viewfinder.addEventListener('contextmenu', event => event.preventDefault())
  window.addEventListener('resize', () => placePreview())
  const layoutObserver = new ResizeObserver(() => placePreview())
  layoutObserver.observe(panel)
  layoutObserver.observe(dock)

  function cancelCountdown() {
    if (pendingStart === null) return
    clearTimeout(pendingStart)
    pendingStart = null
    countdown.hidden = true
    record.textContent = '녹화'
  }

  function notice(message) {
    clearTimeout(noticeTimer)
    $('#cameraNotice').textContent = message
    noticeTimer = setTimeout(() => $('#cameraNotice').textContent = '', 6000)
  }

  function finish() {
    clearInterval(clock)
    record.disabled = true
    if (recorder && recorder.state !== 'inactive') recorder.stop()
  }

  function disconnect() {
    cancelCountdown()
    request++
    finish()
    stream?.getTracks().forEach(track => track.stop())
    stream = null
    selfie.srcObject = null
    finishDrag()
    lastTap = null
    preview.hidden = true
    preview.classList.remove('large')
    dock.style.left = dock.style.top = dock.style.bottom = ''
    toggle.removeAttribute('title')
    toggle.setAttribute('aria-label', '카메라 모드')
    toggle.setAttribute('aria-pressed', 'false')
    notice('')
  }

  let lastClick = -Infinity
  toggle.onclick = async event => {
    if (!preview.hidden) return disconnect()
    if (event.timeStamp - lastClick > 350) {
      lastClick = event.timeStamp
      return
    }
    lastClick = -Infinity
    if (toggle.getAttribute('aria-pressed') === 'true') return
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      return notice('카메라 녹화를 지원하는 브라우저에서 HTTPS 주소로 열어 주세요.')
    }
    const id = ++request
    toggle.setAttribute('aria-pressed', 'true')
    notice('카메라와 마이크 연결 중…')
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: {facingMode: {ideal:'user'}}, audio:true
      })
      if (id !== request) return media.getTracks().forEach(track => track.stop())
      stream = media
      for (const track of media.getTracks()) {
        track.onended = () => {
          if (stream !== media) return
          disconnect()
          notice('카메라 또는 마이크 연결이 끊겼어요.')
        }
      }
      toggle.title = '카메라 끄기'
      toggle.setAttribute('aria-label', toggle.title)
      preview.classList.toggle('large', large)
      preview.hidden = false
      placePreview()
      selfie.muted = true
      selfie.srcObject = media
      await selfie.play()
      if (id !== request) return
      notice('')
      record.disabled = Boolean(recorder)
    } catch (error) {
      if (id !== request) return
      disconnect()
      notice(error.name === 'NotAllowedError' ? '사이트 설정에서 카메라와 마이크를 허용해 주세요.' : '카메라와 마이크 연결을 확인해 주세요.')
    }
  }

  async function saveClip(chunks, type) {
    const now = new Date()
    const stamp = new Date(now - now.getTimezoneOffset() * 60000)
      .toISOString().slice(0, 23).replace('T', '-').replace(/[:.]/g, '')
    const ext = type.includes('mp4') ? 'mp4' : 'webm'
    const file = new File(chunks, '한곳-' + stamp + '.' + ext, {type:type.split(';')[0]})
    if (ios && !document.hidden) {
      try {
        if (navigator.canShare?.({files:[file]})) {
          await navigator.share({files:[file]})
          return
        }
      } catch {
        // Keep the recording via download if sharing is cancelled or unavailable.
      }
    }
    const link = document.createElement('a')
    link.href = URL.createObjectURL(file)
    link.download = file.name
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 60000)
    if (ios) notice('파일 앱의 다운로드에서 영상을 확인해 주세요.')
  }

  window.addEventListener('keydown', event => {
    if (event.code !== 'Space' || !event.ctrlKey || event.metaKey || event.altKey ||
        event.shiftKey || dialog.open || preview.hidden) return
    event.preventDefault()
    if (!event.repeat) record.click()
  })
  window.addEventListener('blur', cancelCountdown)
  dialog.addEventListener('toggle', cancelCountdown)

  record.onclick = () => {
    if (recorder) return finish()
    if (pendingStart !== null) return cancelCountdown()
    if (!stream || document.hidden || dialog.open) return
    countdown.hidden = false
    record.textContent = '취소'
    pendingStart = setTimeout(() => {
      cancelCountdown()
      if (stream && !document.hidden && !dialog.open) startRecording()
    }, 1000)
  }

  function startRecording() {
    const chunks = []
    try {
      // Record only the original camera and microphone tracks.
      const mimeType = ['video/mp4','video/webm'].find(type => MediaRecorder.isTypeSupported(type))
      const session = new MediaRecorder(stream, mimeType ? {mimeType} : {})
      session.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
      session.onerror = () => notice('녹화가 중단됐어요. 영상을 확인해 주세요.')
      session.onstop = () => {
        clearInterval(clock)
        recorder = null
        record.disabled = !stream
        record.textContent = '녹화'
        record.classList.remove('recording')
        if (!chunks.length) return notice('영상이 저장되지 않았어요. 다시 녹화해 주세요.')
        const type = chunks[0].type || session.mimeType
        saveClip(chunks, type).catch(() => notice('영상 저장을 시작할 수 없어요.'))
      }
      session.start(1000)
      recorder = session
      const start = Date.now()
      record.classList.add('recording')
      const tick = () => {
        const seconds = Math.floor((Date.now()-start)/1000)
        record.textContent = '중지 '+String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0')
      }
      tick()
      clock = setInterval(tick, 500)
    } catch {
      notice('녹화를 시작할 수 없어요. 카메라를 다시 연결해 주세요.')
    }
  }
  window.addEventListener('pagehide', disconnect)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelCountdown()
    if (document.hidden && recorder) finish()
  })
})()
