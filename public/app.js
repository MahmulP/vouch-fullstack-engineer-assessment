const $ = (id) => document.getElementById(id)
const STATES = {
  still_open: 'Still open',
  newly_resolved: 'Resolved overnight',
  new_tonight: 'New tonight',
  resolved_earlier: 'Closed earlier',
}

let feed
let latestRequest

// Children go in as text nodes, so HTML inside a log is never parsed.
function el(tag, className, ...children) {
  const node = document.createElement(tag)
  if (className) node.className = className
  node.append(...children.filter((child) => child != null))
  return node
}

// The server or a proxy gave up waiting, but the handover is still being prepared.
const NOT_READY = [503, 504, 524]

async function getOk(url, options, retries = 0) {
  const response = await fetch(url, options)
  if (response.ok) return response
  if (retries && NOT_READY.includes(response.status)) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    return getOk(url, options, retries - 1)
  }
  const body = await response.json().catch(() => ({}))
  const details = body.details ? ` ${body.details.join('; ')}` : ''
  const requestId = body.requestId ? ` Request ID: ${body.requestId}` : ''
  throw new Error(`${body.error ?? `The server replied with ${response.status}.`}${details}${requestId}`)
}

function sourceList(ids, sources) {
  return el(
    'ul',
    'sources',
    ...ids.map((id) => {
      const { text, shiftEnds, loggedAt } = sources[id]
      const when = loggedAt
        ? `logged ${loggedAt}`
        : shiftEnds
          ? `night log, shift ending ${shiftEnds}`
          : 'night log, no date'
      return el('li', '', el('cite', '', `${id}, ${when}`), el('blockquote', '', text))
    }),
  )
}

function itemCard(item, sources) {
  return el(
    'li',
    'item',
    el('p', 'state', STATES[item.state]),
    el('p', 'lead', item.action ?? item.summary),
    item.action && el('p', '', item.summary),
    ...item.unclear.map((note) => el('p', 'unclear', el('strong', '', 'Unclear: '), note)),
    el('details', '', el('summary', '', `View source (${item.refs.length})`), sourceList(item.refs, sources)),
  )
}

function render({ morningDate, items, sources, leftOut, warnings }) {
  const current = items.filter((item) => item.state !== 'resolved_earlier')
  const earlier = items.filter((item) => item.state === 'resolved_earlier')
  const section = (title, priority) => {
    const matching = current.filter((item) => item.priority === priority)
    return el(
      'section',
      priority,
      el('h2', '', `${title} (${matching.length})`),
      matching.length
        ? el('ul', '', ...matching.map((item) => itemCard(item, sources)))
        : el('p', '', 'Nothing in this section.'),
    )
  }

  $('handover').replaceChildren(
    ...(warnings.length
      ? [
          el(
            'div',
            'warnings',
            el('h2', '', 'Check first'),
            el('ul', '', ...warnings.map((text) => el('li', '', text))),
          ),
        ]
      : []),
    ...(items.length
      ? [section('Act now', 'act'), section('Pending', 'pending'), section('For your information', 'fyi')]
      : []),
    ...(earlier.length
      ? [
          el(
            'details',
            'more',
            el('summary', '', `Closed on earlier nights (${earlier.length})`),
            el('ul', '', ...earlier.map((item) => itemCard(item, sources))),
          ),
        ]
      : []),
    ...(leftOut.length
      ? [
          el(
            'details',
            'more',
            el('summary', '', `Log lines with nothing to report (${leftOut.length})`),
            sourceList(leftOut, sources),
          ),
        ]
      : []),
  )
  $('status').textContent = `Handover for ${morningDate}, 07:00 hotel time.`
}

async function load() {
  latestRequest?.abort()
  const request = new AbortController()
  latestRequest = request
  const morningDate = $('morning').value
  $('error').hidden = true
  $('handover').replaceChildren()
  $('status').textContent = morningDate
    ? `Preparing the handover for ${morningDate}. The first time can take a few minutes.`
    : 'Loading the hotel log.'

  try {
    if (!feed) {
      const [events, prose] = await Promise.all([getOk('/data/events.json'), getOk('/data/night-logs.md')])
      feed = { ...(await events.json()), proseText: await prose.text() }
      $('hotel').textContent = feed.hotel.name
      $('morning').value ||= feed.events
        .map((event) => event.timestamp.slice(0, 10))
        .sort()
        .at(-1)
      return load()
    }
    const { hotel, events, proseText } = feed
    const options = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hotel, events, proseText, morningDate }),
      signal: request.signal,
    }
    const response = await getOk('/handover', options, 4)
    const handover = await response.json()
    if (request === latestRequest) render(handover)
  } catch (error) {
    // A slow reply for a morning the manager has already moved on from.
    if (request !== latestRequest) return
    $('status').textContent = ''
    $('error').firstElementChild.textContent = `Could not load the handover. ${error.message}`
    $('error').hidden = false
  }
}

$('form').addEventListener('submit', (event) => {
  event.preventDefault()
  load()
})
$('error').querySelector('button').addEventListener('click', load)
load()
