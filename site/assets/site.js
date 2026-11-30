const el = (tag, text, className) => {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (className) node.className = className
  return node
}
function link(text, url, className) {
  const node = el('a', text, className)
  node.href = url
  return node
}
const platforms = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }

// ---------------------------------------------------------------- 主题轮播
// 横向滚动序列：每个主题的 3 张卡片在同一个 track 上连续横滑；
// 自动播放每 5.6 秒前进一张，卡片进入视口时对应 tab 同步高亮；
// 点 tab 跳到该主题第一张（或该主题上次停留的位置）；支持按钮、进度点、拖动/触摸、滚轮与方向键。
const AUTOPLAY_MS = 5600
const carousel = document.querySelector('#carousel-track')
if (carousel) {
  const viewport = document.querySelector('#carousel-viewport')
  const tabs = [...document.querySelectorAll('.topic-tab')]
  const slides = [...carousel.querySelectorAll('.slide')]
  const prevButton = document.querySelector('#carousel-prev')
  const nextButton = document.querySelector('#carousel-next')
  const playButton = document.querySelector('#carousel-play')
  const dots = document.querySelector('#progress-dots')
  const progressTopic = document.querySelector('#progress-topic')
  const progressCount = document.querySelector('#progress-count')
  const topics = tabs.map((tab) => tab.querySelector('.tab-name').textContent.trim())
  const topicOf = slides.map((slide) => Number(slide.dataset.topic))
  const slideOfTopic = topics.map((_, index) => topicOf.map((topic, slide) => (topic === index ? slide : -1)).filter((slide) => slide !== -1))
  const cursorOf = new Map() // 每个主题各自记住停在那一张
  for (const [index, list] of slideOfTopic.entries()) cursorOf.set(index, list[0])

  const topicTabCount = (index) => {
    const count = tabs[index]?.querySelector('.tab-count')
    if (count) count.textContent = slideOfTopic[index].length + ' 张'
  }
  slideOfTopic.forEach((_, index) => topicTabCount(index))

  let current = topicOf[0] === 0 ? 0 : slides.indexOf(slides.find((slide) => slide.dataset.topic === '0'))
  let playing = true
  let timer = 0
  let reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  let drag = null

  const clampTopic = (topic) => Math.max(0, Math.min(topics.length - 1, topic))
  const topicIndex = (slide) => clampTopic(topicOf[slide] ?? 0)

  function render() {
    const topic = topicIndex(current)
    const list = slideOfTopic[topic]
    const position = list.indexOf(current)
    const topicLabel = (topic + 1).toString().padStart(2, '0') + ' ' + topics[topic]
    progressTopic.textContent = topicLabel
    progressCount.textContent = (position + 1) + ' / ' + list.length
    dots.replaceChildren(
      ...list.map((slide, index) => {
        const dot = el('button', undefined, index === position ? 'is-active' : '')
        dot.type = 'button'
        dot.dataset.slide = String(slide)
        dot.setAttribute('aria-label', '跳到 ' + topicLabel + ' 第 ' + (index + 1) + ' 张')
        if (index === position) dot.setAttribute('aria-current', 'true')
        return dot
      }),
    )
    for (const [index, tab] of tabs.entries()) {
      const active = index === topic
      tab.classList.toggle('is-active', active)
      tab.setAttribute('aria-selected', active ? 'true' : 'false')
      tab.tabIndex = active ? 0 : -1
    }
    viewport.setAttribute('aria-live', 'off')
    slides.forEach((slide, index) => {
      slide.setAttribute('aria-hidden', index === current ? 'false' : 'true')
    })
  }

  function scrollTo(slideIndex, animate) {
    const offset = slideIndex * carousel.clientWidth
    if (!animate || reducedMotion) {
      carousel.style.transform = 'translateX(-' + offset + 'px)'
      return
    }
    carousel.style.transition = 'transform 720ms cubic-bezier(0.16, 0.84, 0.3, 1)'
    carousel.style.transform = 'translateX(-' + offset + 'px)'
  }

  function go(slideIndex, animate = true) {
    current = Math.max(0, Math.min(slides.length - 1, slideIndex))
    cursorOf.set(topicIndex(current), current)
    scrollTo(current, animate)
    render()
  }

  function step(direction) {
    go(current + direction)
  }

  function goTopic(topic) {
    const index = clampTopic(topic)
    go(cursorOf.get(index) ?? slideOfTopic[index][0])
  }

  function restart() {
    clearTimeout(timer)
    if (!playing || !slides.length) return
    timer = setTimeout(() => {
      step(1)
      restart()
    }, AUTOPLAY_MS)
  }

  function togglePlaying(force) {
    playing = typeof force === 'boolean' ? force : !playing
    playButton.setAttribute('aria-pressed', playing ? 'true' : 'false')
    playButton.setAttribute('aria-label', playing ? '暂停自动播放' : '开始自动播放')
    restart()
  }

  function stopWhileHovering() {
    clearTimeout(timer)
  }
  function resumeAfterHovering() {
    restart()
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => {
      goTopic(index)
      restart()
    })
    tab.addEventListener('keydown', (event) => {
      if (!['ArrowRight', 'ArrowLeft'].includes(event.key)) return
      event.preventDefault()
      const next = clampTopic(index + (event.key === 'ArrowRight' ? 1 : -1))
      goTopic(next)
      tabs[next].focus()
    })
  })
  prevButton.addEventListener('click', () => {
    step(-1)
    restart()
  })
  nextButton.addEventListener('click', () => {
    step(1)
    restart()
  })
  playButton.addEventListener('click', () => togglePlaying())
  dots.addEventListener('click', (event) => {
    const target = event.target.closest('button[data-slide]')
    if (!target) return
    go(Number(target.dataset.slide))
    restart()
  })

  // 触摸 / 拖拽：pointer 事件覆盖鼠标、触摸笔与手指
  viewport.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    drag = {
      id: event.pointerId,
      startX: event.clientX,
      baseX: current * viewport.clientWidth,
      moved: false,
    }
    carousel.style.transition = 'none'
    viewport.classList.add('is-dragging')
  })
  viewport.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId) return
    const delta = event.clientX - drag.startX
    if (Math.abs(delta) > 6 && !drag.moved) {
      drag.moved = true
      if (viewport.setPointerCapture) viewport.setPointerCapture(event.pointerId)
    }
    if (!drag.moved) return
    // 拖动跟手：卡片跟手位移，边缘之外按 0.55 阻尼回弹
    const width = viewport.clientWidth || 1
    let offset = drag.baseX - delta
    const max = (slides.length - 1) * width
    if (offset < 0) offset *= 0.55
    if (offset > max) offset = max + (offset - max) * 0.55
    carousel.style.transform = 'translateX(-' + offset + 'px)'
  })
  function endDrag(event) {
    if (!drag || drag.id !== event.pointerId) return
    const width = viewport.clientWidth || 1
    const delta = event.clientX - drag.startX
    const moved = drag.moved
    drag = null
    viewport.classList.remove('is-dragging')
    if (!moved) {
      scrollTo(current, false)
      return
    }
    const threshold = width * 0.18
    if (Math.abs(delta) > threshold) {
      const steps = Math.max(1, Math.round(Math.abs(delta) / (width * 0.55)))
      go(current + (delta < 0 ? steps : -steps))
    } else {
      scrollTo(current, true)
    }
    restart()
  }
  viewport.addEventListener('pointerup', endDrag)
  viewport.addEventListener('pointercancel', endDrag)
  viewport.addEventListener('dragstart', (event) => event.preventDefault())

  // 滚轮：横向滚轮直接翻页，纵向滚轮在轮播区域也按翻页处理
  viewport.addEventListener(
    'wheel',
    (event) => {
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
      if (Math.abs(delta) < 12) return
      // 纵向滚轮在卡片左右留白区域照常滚动页面，只有横向滚轮或指针在卡片上才翻页
      const target = event.target instanceof Element ? event.target : null
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY)
      if (!horizontal && target && !target.closest('.slide-phone-zone')) return
      event.preventDefault()
      if (!viewport.wheelLatch) {
        viewport.wheelLatch = true
        step(delta > 0 ? 1 : -1)
        restart()
        setTimeout(() => {
          viewport.wheelLatch = false
        }, 320)
      }
    },
    { passive: false },
  )

  // 键盘：左右方向键翻页
  viewport.addEventListener('keydown', (event) => {
    if (!['ArrowRight', 'ArrowLeft'].includes(event.key)) return
    event.preventDefault()
    step(event.key === 'ArrowRight' ? 1 : -1)
    restart()
  })
  viewport.tabIndex = 0

  viewport.addEventListener('pointerenter', stopWhileHovering)
  viewport.addEventListener('pointerleave', resumeAfterHovering)
  viewport.addEventListener('focusin', stopWhileHovering)
  viewport.addEventListener('focusout', resumeAfterHovering)

  window.addEventListener(
    'resize',
    () => {
      scrollTo(current, false)
    },
    { passive: true },
  )
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
  motionQuery.addEventListener?.('change', (event) => {
    reducedMotion = event.matches
  })

  scrollTo(current, false)
  render()
  restart()
  window.NightCarousel = { goTopic, go, step, togglePlaying }
}

// ---------------------------------------------------------------- 发行清单
function releaseCard(release) {
  const card = el('article', undefined, 'release')
  const info = el('div', undefined, 'release-top')
  info.append(el('h3', 'v' + release.version), el('span', release.date, 'meta'))
  card.append(info)
  for (const file of release.files.filter((file) => file.platform !== 'src')) {
    const row = el('div', undefined, 'file-row')
    const desc = el('div')
    const title = platforms[file.platform] + (file.arch ? ' · ' + file.arch : '') + ' · ' + file.format
    desc.append(
      el('strong', title),
      el('span', file.format + '  /  ' + (file.size / 1048576).toFixed(1) + ' MiB', 'meta'),
    )
    // GitHub Release 上只挂了安装包本体，没有 .sha256 附件：没有校验值时只说明来源，不伪造校验链接。
    const details = el('details')
    details.append(el('summary', file.sha256 ? '下载说明与 SHA-256 校验' : '下载说明'))
    if (file.sha256) {
      details.append(el('code', file.sha256))
      if (file.checksumUrl) details.append(link('校验文件', file.checksumUrl, 'digest-link'))
      if (file.backupUrl) details.append(link('七牛备用下载', file.backupUrl, 'digest-link'))
    }
    details.append(el('p', '来源：GitHub Release ' + release.version, 'digest-note'))
    desc.append(details)
    const anchor = link('下载', file.url, 'button')
    anchor.setAttribute('aria-label', '下载 ' + release.version + ' ' + title)
    row.append(desc, anchor)
    card.append(row)
  }
  for (const apk of release.android ?? []) {
    const row = el('div', undefined, 'file-row')
    const desc = el('div')
    const title = 'Android · ' + (apk.variant === 'tauri' ? 'Tauri' : 'Flutter')
    desc.append(el('strong', title), el('span', 'APK  /  ' + (apk.size / 1048576).toFixed(1) + ' MiB', 'meta'))
    desc.append(el('span', apk.name, 'meta'))
    const anchor = link('下载', apk.url, 'button')
    anchor.setAttribute('aria-label', '下载 ' + release.version + ' ' + title + ' APK')
    row.append(desc, anchor)
    card.append(row)
  }
  return card
}
const latest = document.querySelector('#latest')
try {
  const response = await fetch('./data/releases.json', { cache: 'no-store' })
  if (!response.ok) throw Error('HTTP ' + response.status)
  const data = await response.json()
  const footer = document.querySelector('#footer-info')
  footer?.append(el('span', '网站 ' + data.siteVersion), link(data.icp, 'https://beian.miit.gov.cn/'))
  const first = data.releases.find((release) => release.version === data.latestVersion)
  const previous = data.releases.filter((release) => release.version !== data.latestVersion)
  latest?.replaceChildren(first ? releaseCard(first) : el('p', '暂无已发布版本。', 'empty'))
  if (previous.length && document.querySelector('#history')) {
    document.querySelector('#previous').replaceChildren(...previous.map(releaseCard))
    document.querySelector('#history').hidden = false
  }
  // 平台下载位按发行清单实际文件点亮：最新已发的平台显示真实文件行，其余保持「即将推出」
  for (const desk of document.querySelectorAll('.desk')) {
    const platform = desk.dataset.platform
    const desktop = first?.files.filter((file) => file.platform === platform && file.platform !== 'src') ?? []
    const files = platform === 'android' ? (first?.android ?? []) : desktop
    const state = desk.querySelector('.desk-state')
    if (!state) continue
    const badge = desk.querySelector('.desk-badge')
    desk.dataset.releaseState = files.length ? 'published' : 'pending'
    if (files.length) {
      badge?.classList.add('today')
      badge?.classList.remove('pending')
      if (badge) badge.textContent = '最新发布'
      state.textContent = files.map((file) => file.name + '  /  ' + (file.size / 1048576).toFixed(1) + ' MiB').join('；')
    } else {
      badge?.classList.add('pending')
      badge?.classList.remove('today')
      if (badge) badge.textContent = '即将推出'
    }
  }
} catch {
  latest?.replaceChildren(
    el('p', '发行清单暂时无法读取。', 'empty'),
    link('重新加载', location.href, 'text-link'),
  )
}

// 插件索引源地址一键复制（渐进增强：无 JS 时按钮不出现，地址仍可手选）
for (const button of document.querySelectorAll('.market-copy')) {
  button.hidden = false
  button.addEventListener('click', async () => {
    const text = button.dataset.copy ?? ''
    const original = button.textContent
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const area = document.createElement('textarea')
      area.value = text
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.append(area)
      area.select()
      document.execCommand('copy')
      area.remove()
    }
    button.textContent = '已复制'
    button.classList.add('is-copied')
    setTimeout(() => {
      button.textContent = original
      button.classList.remove('is-copied')
    }, 1600)
  })
}
