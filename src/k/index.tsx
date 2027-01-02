// Worty × KRDS 부품(v11). montage 를 걷어내며 화면 코드가 쓰던 이름·속성은 그대로 받는다(옛 화면도 KRDS 로 보이게).
// 새 화면은 아래쪽 「새 부품」(Card · StepIndicator · ProgressBar · BottomSheet · OxBar)을 쓴다.
import { createContext, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type InputHTMLAttributes, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { IconClose, IconSearch } from './icons.tsx'
import { PULL, SLOP, TAP_SLOP, closes, speedOf, takes } from './sheetDrag.ts'
import './tokens.css'
import './k.css'

const cx = (...a: Array<string | false | null | undefined>) => a.filter(Boolean).join(' ')
type Size = 'xsmall' | 'small' | 'medium' | 'large'

// ───────── 버튼 ─────────
// KRDS 4단계: primary(채움) · secondary(파랑 테두리) · tertiary(회색) · text. montage 의 variant·color 를 여기로 옮긴다
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'solid' | 'outlined' | 'text'
  color?: 'primary' | 'assistive' | 'neutral' | 'accent' | 'negative'
  size?: Size
  fullWidth?: boolean
  loading?: boolean
  leadingContent?: ReactNode
}
export function Button({ variant = 'solid', color = 'primary', size = 'medium', fullWidth, loading, leadingContent, disabled, className, children, type = 'button', ...rest }: BtnProps) {
  const kind = variant === 'text' ? 'text' : variant === 'solid' ? (color === 'negative' ? 'danger' : 'primary') : color === 'primary' || color === 'accent' ? 'secondary' : 'tertiary'
  return (
    <button type={type} className={cx('k-btn', `k-btn-${kind}`, `k-btn-${size}`, fullWidth && 'k-wide', loading && 'k-loading', className)} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <span className="k-spin" aria-hidden="true" /> : leadingContent}
      <span className="k-btn-label">{children}</span>
    </button>
  )
}

export function IconButton({ variant: _v, size = 'medium', className, children, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string; size?: Size }) {
  return (
    <button type={type} className={cx('k-iconbtn', `k-iconbtn-${size}`, className)} {...rest}>
      {children}
    </button>
  )
}

// ───────── 배지 ─────────
export type ThemeColorsToken = string
const ACCENT: Record<string, string> = {
  'semantic.foreground.brand.primary': 'b1',
  'semantic.foreground.accent.violet': 'b2',
  'semantic.foreground.accent.pink': 'c1',
  'semantic.foreground.negative.primary': 'bad',
  'semantic.foreground.positive.primary': 'ok',
}
export function ContentBadge({ size: _s, variant = 'solid', color = 'neutral', accentColor, className, children, ...rest }: {
  size?: Size; variant?: 'solid' | 'outlined'; color?: string; accentColor?: ThemeColorsToken; className?: string; children?: ReactNode
} & Record<string, unknown>) {
  const tone = accentColor ? ACCENT[accentColor] ?? 'info' : color === 'primary' || color === 'accent' ? 'info' : color === 'positive' ? 'ok' : color === 'negative' ? 'bad' : color === 'cautionary' ? 'warn' : 'neutral'
  return (
    <span className={cx('k-badge', `k-badge-${tone}`, variant === 'outlined' && 'k-badge-line', className)} {...rest}>
      {children}
    </span>
  )
}

// ───────── 입력 ─────────
export function TextField({ status = 'normal', className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { status?: 'normal' | 'negative' }) {
  return <input className={cx('k-input', status === 'negative' && 'k-input-bad', className)} aria-invalid={status === 'negative' || undefined} {...rest} />
}

export function SearchField({ size: _s, onReset, value, className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & { size?: Size; onReset?: () => void }) {
  return (
    <div className={cx('k-search', className)}>
      <IconSearch size={20} className="k-search-ic" />
      <input type="search" value={value} {...rest} />
      {value ? (
        <button type="button" className="k-search-x" aria-label="지우기" onClick={onReset}>
          <IconClose size={18} />
        </button>
      ) : null}
    </div>
  )
}

// ───────── 분할 고르기 ─────────
const SegCtx = createContext<{ value: string; set: (v: string) => void; name: string } | null>(null)
export function SegmentedControl({ value, onValueChange, size: _s, className, children, ...rest }: {
  value: string; onValueChange: (v: string) => void; size?: Size; className?: string; children: ReactNode
} & Record<string, unknown>) {
  const name = useId()
  return (
    <SegCtx.Provider value={{ value, set: onValueChange, name }}>
      <div role="radiogroup" className={cx('k-seg', className)} {...rest}>
        {children}
      </div>
    </SegCtx.Provider>
  )
}
export function SegmentedControlItem({ value, children }: { value: string; children: ReactNode }) {
  const c = useContext(SegCtx)
  const on = c?.value === value
  return (
    <button type="button" role="radio" aria-checked={on} className={cx('k-seg-item', on && 'on')} onClick={() => c?.set(value)}>
      {children}
    </button>
  )
}

// ───────── 칩(태그) ─────────
export function Chip({ size: _s, variant: _v, active, className, children, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { size?: Size; variant?: string; active?: boolean }) {
  return (
    <button type={type} className={cx('k-chip', active && 'on', className)} {...rest}>
      {children}
    </button>
  )
}

// ───────── 토글 ─────────
export function Switch({ checked, onCheckedChange, disabled, className, ...rest }: { checked: boolean; onCheckedChange?: (on: boolean) => void; disabled?: boolean; className?: string } & Record<string, unknown>) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} className={cx('k-switch', checked && 'on', className)} onClick={() => onCheckedChange?.(!checked)} {...rest}>
      <span className="k-switch-dot" />
    </button>
  )
}

// ───────── 자리 표시 ─────────
export function Skeleton({ variant = 'rectangle', width = '100%', height = 16, radius }: { variant?: 'rectangle' | 'text' | 'circle'; width?: number | string; height?: number | string; radius?: number }) {
  return <span className={cx('k-skel', variant === 'circle' && 'k-skel-circle')} style={{ width, height, borderRadius: radius ?? (variant === 'text' ? 6 : 12) }} aria-hidden="true" />
}

// ───────── 위 막대 · 아래 탭 ─────────
export function TopNavigation({ leadingContent, trailingContent, children }: { leadingContent?: ReactNode; trailingContent?: ReactNode; children?: ReactNode }) {
  return (
    <header className="k-top">
      <div className="k-top-side">{leadingContent}</div>
      {/* 큰 제목(.k-ltitle)을 쓰는 화면은 위 막대 제목을 비운다 — 빈 h1 은 그리지 않는다 */}
      {children ? <h1 className="k-top-title">{children}</h1> : <span />}
      <div className="k-top-side k-top-end">{trailingContent}</div>
    </header>
  )
}
export function TopNavigationButton({ className, children, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} className={cx('k-iconbtn k-iconbtn-medium', className)} {...rest}>
      {children}
    </button>
  )
}

const TabCtx = createContext<{ value: string; set: (v: string) => void } | null>(null)
export function BottomNavigation({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: ReactNode }) {
  return (
    <TabCtx.Provider value={{ value, set: onValueChange }}>
      <div className="k-tabbar">{children}</div>
    </TabCtx.Provider>
  )
}
export function BottomNavigationItem({ value, label, icon }: { value: string; label: string; icon: ReactNode }) {
  const c = useContext(TabCtx)
  const on = c?.value === value
  return (
    <button type="button" className={cx('k-tab', on && 'on')} aria-current={on ? 'page' : undefined} onClick={() => c?.set(value)}>
      {icon}
      <span>{label}</span>
    </button>
  )
}

// ───────── 토스트(스낵바) ─────────
type Toast = { id: number; content: ReactNode; variant?: string; icon?: ReactNode }
let toasts: Toast[] = []
let seq = 0
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const store = {
  add(t: { type?: string; content: ReactNode; variant?: string; icon?: ReactNode }) {
    const id = ++seq
    toasts = [...toasts.slice(-2), { id, content: t.content, variant: t.variant, icon: t.icon }]
    emit()
    setTimeout(() => {
      toasts = toasts.filter((x) => x.id !== id)
      emit()
    }, 3200)
  },
}
/** montage 의 useRegionStore((s) => s.add) 자리 */
export function useRegionStore<T>(pick: (s: typeof store) => T): T {
  return pick(store)
}
function ToastHost() {
  const list = useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => toasts)
  return (
    <div className="k-toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={cx('k-toast', t.variant && `k-toast-${t.variant}`)}>
          {t.icon}
          <span>{t.content}</span>
        </div>
      ))}
    </div>
  )
}
export function ThemeProvider({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <ToastHost />
    </>
  )
}
export function RegionConfig(_: Record<string, unknown>) {
  return null
}

// ───────── 새 부품(v11 화면) ─────────
export function Card({ className, children, as: As = 'section', ...rest }: { className?: string; children: ReactNode; as?: 'section' | 'div' | 'article' } & Record<string, unknown>) {
  return (
    <As className={cx('k-card', className)} {...rest}>
      {children}
    </As>
  )
}

/** 세션 진행 막대(민트). value 0~1 */
export function ProgressBar({ value, label }: { value: number; label?: string }) {
  const v = Math.max(0, Math.min(1, value))
  return (
    <div className="k-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} aria-label={label}>
      <i style={{ width: `${v * 100}%` }} />
    </div>
  )
}

/** 단계 표시(KRDS 단계 표시기). done = 끝난 단계 수, current = 지금 단계 번호(0부터) */
export function StepIndicator({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="k-steps">
      {steps.map((s, i) => (
        <li key={s} className={cx(i < current && 'done', i === current && 'on')} aria-current={i === current ? 'step' : undefined}>
          <span>{s}</span>
        </li>
      ))}
    </ol>
  )
}

/** 시트 안에 창(dialog)이 열려 있으면 손짓, 바깥 누르기, Esc 는 그 창의 것이다 */
const innerOpen = (sheet: HTMLElement | null) => Boolean(sheet?.querySelector('dialog[open]'))
/** 적던 글이 보이면 실수(끌기, 바깥 누르기)로는 닫지 않는다. 닫기 단추와 Esc 로는 닫힌다 */
const typed = (sheet: HTMLElement | null) =>
  Array.from(sheet?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type]), input[type="text"], textarea') ?? []).some((x) => !x.readOnly && x.value.trim() !== '' && x.checkVisibility())

/** 바텀시트(KRDS 모바일). 열려 있으면 바깥 누르기·Esc·닫기 버튼으로 닫히고, 손잡이와 머리 줄(본문은 맨 위에서만)을 아래로 끌어도 닫힌다.
 *  body 로 바로 그린다(12-07): 위 막대(.top, sticky z 20) 안에서 열면 시트가 그 쌓임 안에 갇혀 세션 아래 고정 막대(z 25)가 시트 아래쪽을 덮었다 */
export function BottomSheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !innerOpen(ref.current) && onClose()
    document.addEventListener('keydown', k)
    ref.current?.focus()
    return () => document.removeEventListener('keydown', k)
  }, [open, onClose])
  const drag = useSheetDrag(ref, open, onClose)
  if (!open) return null
  return createPortal(
    <div className="k-sheet-wrap" onClick={() => !typed(ref.current) && onClose()}>
      <div
        className="k-sheet"
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        ref={ref}
        style={drag.style}
        onPointerDown={drag.onPointerDown}
        onClickCapture={drag.onClickCapture}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="k-sheet-head">
          <span className="k-sheet-grip" aria-hidden="true" />
          <div className="k-sheet-bar">
            <div className="k-sheet-title">{title}</div>
            <IconButton className="k-sheet-close" aria-label="닫기" onClick={onClose}>
              <IconClose size={20} aria-hidden />
            </IconButton>
          </div>
        </div>
        <div className="k-sheet-body">{children}</div>
      </div>
    </div>,
    document.body,
  )
}

/** 손가락 하나가 시트에 닿아 있는 동안의 기록 */
type Press = { id: number; x: number; y: number; body: HTMLElement | null; slop: number; taken: boolean; trail: { y: number; t: number }[] }

/** 시트를 아래로 끌어 닫기. 끄는 동안 따라 내려오고, 놓으면 closes() 로 닫거나 제자리 */
function useSheetDrag(ref: RefObject<HTMLDivElement | null>, open: boolean, onClose: () => void) {
  const [move, setMove] = useState<{ y: number; held: boolean } | null>(null)
  const press = useRef<Press | null>(null)
  /** 끌던 손을 뗀 때. 곧바로 따라오는 click 은 끌기의 끝이지 누르기가 아니다 */
  const dropped = useRef(-Infinity)
  const closing = useRef(0)
  // 부모가 매번 새 onClose 를 넘겨도 듣는 함수는 갈아 끼우지 않는다(끌던 중에 놓치지 않게)
  const close = useRef(onClose)
  close.current = onClose

  /** 본문 맨 위에서 시작한 손짓의 첫 자리. 사파리는 첫 움직임에서 스크롤을 정해 버려 pointercancel 이 오므로, 뗄 때 거리로 닫는다(맛핀 ListPanel) */
  const pull = useRef<{ x: number; y: number; body: HTMLElement } | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!open || !el) return

    /** 닫거나(움직임 줄이기면 바로), 적던 글이 있으면 제자리 */
    const finish = () => {
      if (typed(el)) return setMove({ y: 0, held: false })
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return close.current()
      setMove({ y: el.offsetHeight, held: false })
      closing.current = window.setTimeout(() => close.current(), 200) // transitionend 는 이미 끝까지 내린 때 안 온다
    }
    const giveUp = () => {
      press.current = null
      pull.current = null
      setMove((m) => m && { y: 0, held: false })
    }

    const takeAt = (x: number, y: number) => {
      const p = press.current
      if (!p || p.taken) return Boolean(p)
      const t = takes(x - p.x, y - p.y, p.slop, !p.body || p.body.scrollTop < 1)
      if (t === 'leave') press.current = null
      if (t !== 'drag') return false
      p.taken = true
      p.y = y // 여기서부터 따라간다. 망설인 거리만큼 시트가 튀지 않게
      return true
    }
    const onMove = (e: PointerEvent) => {
      const p = press.current
      if (!p || e.pointerId !== p.id || !takeAt(e.clientX, e.clientY)) return
      p.trail = [...p.trail.filter((s) => e.timeStamp - s.t < 100), { y: e.clientY, t: e.timeStamp }]
      setMove({ y: Math.max(0, e.clientY - p.y), held: true })
    }
    const onEnd = (e: PointerEvent) => {
      const p = press.current
      if (!p || e.pointerId !== p.id) return
      press.current = null
      if (e.type === 'pointerup') pull.current = null // 끝까지 시트 차지였다. 취소면 브라우저가 가져간 것이라 남겨 둔다
      if (!p.taken) return
      dropped.current = e.timeStamp
      const offset = Math.max(0, e.clientY - p.y)
      if (e.type !== 'pointerup' || !closes(offset, speedOf(p.trail, e.clientY, e.timeStamp), el.offsetHeight)) return setMove({ y: 0, held: false })
      finish()
    }
    // 시트가 가져갈 손짓에서는 브라우저가 스크롤하지 못하게 한다. 첫 움직임에서 막아야 듣는다(passive:false)
    const hold = (e: TouchEvent) => {
      if (e.touches.length > 1) return giveUp()
      if ((pull.current?.body.scrollTop ?? 0) > 1) pull.current = null // 이미 넘겨 봤다
      const t = e.touches[0]
      if (t && takeAt(t.clientX, t.clientY) && e.cancelable) e.preventDefault()
    }
    const second = (e: TouchEvent) => {
      if (e.touches.length > 1) giveUp()
    }
    const release = (e: TouchEvent) => {
      const from = pull.current
      const t = e.changedTouches[0]
      pull.current = null
      if (!from || !t || from.body.scrollTop > 1 || window.getSelection()?.isCollapsed === false) return
      if (t.clientY - from.y >= PULL && t.clientY - from.y > Math.abs(t.clientX - from.x)) finish()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
    el.addEventListener('touchmove', hold, { passive: false })
    el.addEventListener('touchstart', second, { passive: true })
    el.addEventListener('touchend', release, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      el.removeEventListener('touchmove', hold)
      el.removeEventListener('touchstart', second)
      el.removeEventListener('touchend', release)
      window.clearTimeout(closing.current)
      press.current = null
      pull.current = null
      setMove(null)
    }
  }, [ref, open])

  return {
    style: move ? { transform: move.y ? `translateY(${move.y}px)` : undefined, transition: move.held ? 'none' : 'transform .2s ease-out' } : undefined,
    onPointerDown: (e: ReactPointerEvent) => {
      dropped.current = -Infinity
      pull.current = null
      const t = e.target as HTMLElement
      // 시트 안의 창(dialog)에서 난 손짓은 받지 않는다
      if (!e.isPrimary || e.button !== 0 || t.closest('dialog, [role="dialog"]') !== e.currentTarget || t.closest('textarea, input')) return
      const body = t.closest<HTMLElement>('.k-sheet-body')
      // 마우스로 본문을 끄는 것은 글자 고르기다
      if (body && e.pointerType === 'mouse') return
      if (body && body.scrollTop < 1) pull.current = { x: e.clientX, y: e.clientY, body }
      press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, body, slop: t.closest('button, a, label') ? TAP_SLOP : SLOP, taken: false, trail: [] }
    },
    onClickCapture: (e: ReactMouseEvent) => {
      if (e.timeStamp - dropped.current < 400) {
        e.preventDefault()
        e.stopPropagation()
      }
    },
  }
}

/** X · O 채점 버튼 묶음(v11 R2 결정). 낭독 이름은 「틀림 · 맞힘」 */
/** X, O 두 단추. words = 글자 단추(판 4 과제 20, 해커스 1차: 카드 아래 「다시」 검정, 「알아요」 보라) */
export function OxBar({ onX, onO, disabled, words }: { onX: () => void; onO: () => void; disabled?: boolean; words?: boolean }) {
  return (
    <div className={'k-ox' + (words ? ' k-ox-words' : '')}>
      <button type="button" className="k-ox-x" aria-label={words ? undefined : '틀림'} disabled={disabled} onClick={onX}>
        {words ? '다시' : 'X'}
      </button>
      <button type="button" className="k-ox-o" aria-label={words ? undefined : '맞힘'} disabled={disabled} onClick={onO}>
        {words ? '알아요' : 'O'}
      </button>
    </div>
  )
}

/** 접었다 펴기 */
export function useToggle(initial = false) {
  const [on, set] = useState(initial)
  return [on, () => set((x) => !x), set] as const
}
