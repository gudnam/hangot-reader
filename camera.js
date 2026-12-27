;(() => {
  const toggle = $('#camera'), preview = $('#preview'), selfie = $('#selfie')
  const record = $('#record')
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  let stream, recorder, clock, request = 0, noticeTimer
  const countdown = $('#countdown')
  let pendingStart = null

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
    preview.hidden = true
    toggle.title = '카메라 모드'
    toggle.setAttribute('aria-label', toggle.title)
    toggle.setAttribute('aria-pressed', 'false')
    notice('')
  }

  toggle.onclick = async () => {
    if (toggle.getAttribute('aria-pressed') === 'true') return disconnect()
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
      preview.hidden = false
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
