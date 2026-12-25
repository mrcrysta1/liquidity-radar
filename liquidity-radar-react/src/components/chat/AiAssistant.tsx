// The Radar AI assistant, as a docked panel behind a launcher in the corner
// rather than a whole tab of its own.
//
// The panel keeps the chat markup's ids and classes, because the engine pushes
// its welcome message straight into #chatLog and the styling is shared. What it
// no longer keeps is the old id-based listener wiring: the chips and the form
// call sendChat directly, so React owns the events and nothing breaks silently
// if this subtree re-renders.
import { useEffect, useRef, useState } from 'react'
import { useDismiss } from '../common/useDismiss'
import {
  clearChat,
  isDockOpen,
  onChatLogClick,
  restoreChatLog,
  sendChat,
  setDockOpen,
  subscribeDock,
  toggleDock,
} from '../../features/chat'
import { subscribeActiveTab } from '../../features/actions/userActions'

/** How far the launcher lifts off a control beneath it (index.css .ai-dock-root.lifted). */
const LIFT_PX = 64

const CHIPS: Array<{ q: string; label: string }> = [
  { q: 'Which coins look strongest right now?', label: '🔥 Strongest coins' },
  { q: 'Analyze BTC', label: '📈 Analyze BTC' },
  { q: 'Teach me what order flow and CVD are', label: '🎓 Teach me order flow' },
  { q: 'Take me to the signals', label: '⚡ Go to Signals' },
  // Advertise the coverage that is easy to miss: this is no longer crypto-only.
  { q: 'How is gold looking right now?', label: '🥇 Gold now' },
  { q: 'Compare EURUSD and the S&P 500', label: '🌍 FX vs stocks' },
  { q: 'What is RSI?', label: '🧠 What is RSI?' },
  { q: 'Should I buy pepe?', label: 'Buy PEPE?' },
  { q: 'Show meme coins', label: '🐕 Meme coins' },
  { q: 'Fear and greed now', label: 'Fear & Greed' },
  { q: 'Best performer today', label: 'Top gainer today' },
  { q: 'Whale activity?', label: 'Whale watch' },
  // Pro Desk questions: answered from its live fetchers, with a button to the section.
  { q: 'What is BTC funding right now?', label: '💸 BTC funding' },
  { q: 'Where are the liquidation clusters for ETH?', label: '💥 ETH liq map' },
  { q: 'BTC max pain', label: '🎯 BTC max pain' },
  { q: 'Is the market overheated?', label: '🌡️ Overheated?' },
  { q: 'Which coins are oversold on 4h?', label: '📉 Oversold coins' },
  { q: 'What are whales doing on SOL?', label: '🐋 SOL whales' },
  { q: 'Give me a briefing for BTC', label: '📋 BTC briefing' },
  { q: 'What patterns do you see?', label: '🔍 Patterns' },
  { q: 'Open the Learning guide', label: '📘 Learning guide' },
  { q: 'What can you do', label: 'Help' },
]

function SparkIcon() {
  return (
    <svg width="23" height="23" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M20.5 11.5a8.5 8.5 0 0 1-12.4 7.55L3.5 20.5l1.45-4.6A8.5 8.5 0 1 1 20.5 11.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M12 7.6l.85 2.3 2.3.85-2.3.85-.85 2.3-.85-2.3-2.3-.85 2.3-.85.85-2.3Z"
        fill="currentColor"
      />
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M7 7l10 10M17 7L7 17"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function AiAssistant() {
  const [open, setOpen] = useState(isDockOpen)
  const rootRef = useRef<HTMLDivElement>(null)
  const fabRef = useRef<HTMLButtonElement>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  /**
   * Close, handing focus back to the launcher.
   *
   * Without this the caret stays in an input that is now hidden, and the
   * single-key shortcuts stay swallowed — press Escape after typing and `T`
   * would no longer reopen the panel.
   */
  const dismiss = () => {
    const root = rootRef.current
    if (root && root.contains(document.activeElement)) fabRef.current?.focus()
    setDockOpen(false)
  }

  // The keyboard layer toggles the same store, so the button is not the only
  // thing that can open this.
  useEffect(() => subscribeDock(setOpen), [])

  // The button is fixed over the page, and on a phone it sits on top of the
  // market tables' price column. Fade it out while the page is actually
  // moving and bring it back once scrolling settles. Repeated setScrolling
  // (true) is free — React bails out when the value is unchanged — so this
  // costs one state flip per scroll gesture, not one per frame.
  const [scrolling, setScrolling] = useState(false)
  useEffect(() => {
    let idle = 0
    const onScroll = () => {
      setScrolling(true)
      clearTimeout(idle)
      idle = window.setTimeout(() => setScrolling(false), 450)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      clearTimeout(idle)
    }
  }, [])

  // At rest, the button may sit on a control: at 1366×800 the dashboard's
  // last tile row puts its "Pro Desk" link exactly under it. Once the page
  // is still, look at what lies beneath the launcher: a link or button means
  // it lifts one slot up (index.css .lifted); when that spot is taken as well
  // it parks translucent and lets clicks through (.parked — the T shortcut
  // still opens the dock). Re-checked when scrolling settles, on resize, on a
  // tab change and when the page's height changes (tiles filling in).
  const [dodge, setDodge] = useState<'' | 'lifted' | 'parked'>('')
  useEffect(() => {
    if (open || scrolling) return
    const root = rootRef.current
    const fab = fabRef.current
    if (!root || !fab) return
    const CONTROL = 'a[href],button,[role="button"],[role="link"],input,select,textarea,summary'
    const covers = (b: DOMRect, dy: number): boolean => {
      const pts: Array<[number, number]> = [
        [b.left + 5, b.top + 5 + dy],
        [b.right - 5, b.top + 5 + dy],
        [b.left + 5, b.bottom - 5 + dy],
        [b.right - 5, b.bottom - 5 + dy],
        [(b.left + b.right) / 2, (b.top + b.bottom) / 2 + dy],
      ]
      return pts.some(
        ([x, y]) =>
          y >= 0 &&
          document.elementsFromPoint(x, y).some((el) => !root.contains(el) && !el.closest('.tabbar') && el.closest(CONTROL)),
      )
    }
    const check = () => {
      const b = fab.getBoundingClientRect()
      if (!b.width) return
      // Measure from the resting spot, whatever the button is doing now.
      const rest = root.classList.contains('lifted') ? DOMRect.fromRect({ x: b.x, y: b.y + LIFT_PX, width: b.width, height: b.height }) : b
      setDodge(!covers(rest, 0) ? '' : !covers(rest, -LIFT_PX) ? 'lifted' : 'parked')
    }
    let t = 0
    const soon = (ms: number) => {
      clearTimeout(t)
      t = window.setTimeout(check, ms)
    }
    soon(0)
    const onResize = () => soon(200)
    window.addEventListener('resize', onResize)
    const offTab = subscribeActiveTab(() => soon(400))
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => soon(250)) : null
    ro?.observe(document.body)
    return () => {
      clearTimeout(t)
      window.removeEventListener('resize', onResize)
      offTab()
      ro?.disconnect()
    }
  }, [open, scrolling])

  useEffect(() => {
    if (!open) return
    // A hidden log has no scroll height, so the position it held while closed
    // is meaningless — drop to the newest message on the way in.
    // The conversation is saved across reloads: redraw it once, under the welcome.
    restoreChatLog()
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
    inputRef.current?.focus()
  }, [open])
  // Anywhere outside the dock dismisses it — including the launcher's own
  // rail, which is inside the root and handles its own toggle. Escape is left
  // to propagate (the engine's handler may act on it too).
  useDismiss(open, dismiss, {
    inside: [rootRef],
    escape: () => dismiss(),
    onOutside: () => {
      const root = rootRef.current
      if (!root) return
      // The click itself decides where focus lands, so only let go of it here.
      if (root.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
      setDockOpen(false)
    },
  })

  return (
    <div
      className={'ai-dock-root' + (open ? ' open' : '') + (scrolling && !open ? ' scrolled-away' : '') + (dodge && !open && !scrolling ? ' ' + dodge : '')}
      ref={rootRef}
    >
      <div className="ai-dock" id="aiDock" role="complementary" aria-label="Radar AI Assistant" hidden={!open}>
        <div className="chat-head">
          <div className="ai-avatar">🤖</div>
          <div className="ai-dock-id">
            <div className="ai-dock-name">Radar AI Assistant</div>
            <div className="ai-dock-sub">analyses markets · opens charts &amp; tabs · teaches the tools</div>
          </div>
          <button type="button" className="ai-clear" onClick={clearChat} title="Clear the conversation">
            Clear
          </button>
          <button
            type="button"
            className="ai-dock-x"
            onClick={dismiss}
            aria-label="Close assistant"
            title="Close"
          >
            <CloseIcon />
          </button>
        </div>
        {/* Action buttons in answers ("Open SOL chart") are handled here, by delegation. */}
        <div className="chat-log" id="chatLog" ref={logRef} onClick={(e) => onChatLogClick(e.nativeEvent)}></div>
        <div className="chips" id="chatChips">
          {CHIPS.map((c) => (
            <button key={c.q} type="button" className="chip" onClick={() => void sendChat(c.q)}>
              {c.label}
            </button>
          ))}
        </div>
        <form
          className="chat-input-row"
          id="chatForm"
          onSubmit={(e) => {
            e.preventDefault()
            void sendChat(inputRef.current?.value ?? '')
          }}
        >
          <input
            type="text"
            id="chatInput"
            aria-label="Ask Radar AI"
            ref={inputRef}
            placeholder="Ask anything, or say “open SOL”, “teach me RSI”…"
            autoComplete="off"
            maxLength={300}
          />
          <button className="send-btn" type="submit" id="sendBtn">
            Send ➤
          </button>
        </form>
      </div>

      <button
        type="button"
        className="ai-fab"
        ref={fabRef}
        onClick={toggleDock}
        aria-expanded={open}
        aria-controls="aiDock"
        aria-label={open ? 'Close Radar AI' : 'Open Radar AI'}
        title={open ? 'Close Radar AI' : 'Radar AI  [T]'}
      >
        {open ? <CloseIcon /> : <SparkIcon />}
        {!open && <i className="ai-fab-dot" aria-hidden="true" />}
        <span className="ai-fab-tip">Radar AI</span>
      </button>
    </div>
  )
}
