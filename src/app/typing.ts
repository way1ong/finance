import { useCallback, useEffect, useRef, useState } from 'react'

export interface Typing {
  /** Користувач пише в текстовому полі. */
  typing: boolean
  /** Поле отримало фокус. */
  start: () => void
  /** Поле втратило фокус або зникло з екрана. */
  stop: () => void
}

/**
 * Чи пише користувач у текстовому полі. Доки пише, клавіатура суми поступається місцем
 * клавіатурі телефона.
 *
 * Поле втрачає фокус уже під час натискання на іншу кнопку. Якби макет змінився тієї ж миті,
 * кнопка втекла б з-під пальця, і дотик пропав би. Тому вихід із режиму чекає, доки
 * дотик завершиться: відпускання й `click` надходять в одному кроці, а таймер спрацьовує після них.
 */
export function useTyping(): Typing {
  const [typing, setTyping] = useState(false)
  // Палець або кнопка миші ще натиснуті.
  const pressed = useRef(false)
  // Поле вже без фокуса, режим чекає кінця дотику.
  const leaving = useRef(false)
  const timer = useRef(0)

  const finish = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      if (!leaving.current) return
      leaving.current = false
      setTyping(false)
    }, 0)
  }, [])

  useEffect(() => {
    const down = () => {
      pressed.current = true
    }
    const up = () => {
      pressed.current = false
      if (leaving.current) finish()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      window.clearTimeout(timer.current)
    }
  }, [finish])

  const start = useCallback(() => {
    leaving.current = false
    window.clearTimeout(timer.current)
    setTyping(true)
  }, [])

  const stop = useCallback(() => {
    leaving.current = true
    if (!pressed.current) finish()
  }, [finish])

  return { typing, start, stop }
}
