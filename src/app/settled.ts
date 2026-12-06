import { useEffect, useState } from 'react'

/**
 * `true` за мить після появи екрана. Щойно створений запис доходить до екрана на крок пізніше,
 * ніж перехід на нього: поки ця мить не минула, екран не каже «не знайдено».
 */
export function useSettled(ms = 400): boolean {
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(true), ms)
    return () => window.clearTimeout(timer)
  }, [ms])
  return settled
}
