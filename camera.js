;(() => {
  const toggle = $('#camera'), preview = $('#preview'), selfie = $('#selfie')
  const record = $('#record'), review = $('#review'), movie = $('#movie')
  const share = $('#share'), download = $('#download'), lastClip = $('#lastClip')
  let stream, recorder, clock, request = 0, clip, noticeTimer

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
    request++
    finish()
    stream?.getTracks().forEach(track => track.stop())
    stream = null
    selfie.srcObject = null
    preview.hidden = true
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

  function showReview() {
    releaseKeys()
    review.showModal()
  }
  lastClip.onclick = showReview
  $('#closeReview').onclick = () => review.close()
  review.onclose = () => movie.pause()
  share.onclick = async () => {
    try { await navigator.share({files:[clip]}) }
    catch (error) {
      if (error.name !== 'AbortError') share.hidden = true
    }
  }

  record.onclick = () => {
    if (recorder) return finish()
    if (!stream) return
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
        const ext = type.includes('mp4') ? 'mp4' : 'webm'
        clip = new File(chunks, 'hangot-'+Date.now()+'.'+ext, {type:type.split(';')[0]})
        if (movie.src) URL.revokeObjectURL(movie.src)
        movie.src = download.href = URL.createObjectURL(clip)
        download.download = clip.name
        share.hidden = !navigator.canShare?.({files:[clip]})
        lastClip.hidden = false
        if (!document.hidden && !dialog.open) showReview()
      }
      session.start(1000)
      recorder = session
      lastClip.hidden = true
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
    if (document.hidden && recorder) finish()
  })
})()
