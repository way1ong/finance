import { useEffect, useState } from 'react'
import type { PhoneCheck } from '../lib/biometric'
import { biometricSupport } from '../services/biometric'

/** Чи вміє цей телефон перевіряти власника для застосунку; `checking`, доки телефон не відповів. */
export function useBiometricSupport(): PhoneCheck {
  const [support, setSupport] = useState<PhoneCheck>('checking')
  useEffect(() => {
    let alive = true
    void biometricSupport().then((found) => {
      if (alive) setSupport(found)
    })
    return () => {
      alive = false
    }
  }, [])
  return support
}
