import { describe, expect, it } from 'vitest'
import { detectPlatform, isIosSafari, needsInstallGate } from './platform'

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const IPHONE_CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1'
const IPAD_DESKTOP_MODE =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'
const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

describe('detectPlatform', () => {
  it('розпізнає телефони й комп\'ютер', () => {
    expect(detectPlatform({ userAgent: IPHONE, maxTouchPoints: 5 })).toBe('ios')
    expect(detectPlatform({ userAgent: ANDROID, maxTouchPoints: 5 })).toBe('android')
    expect(detectPlatform({ userAgent: WINDOWS, maxTouchPoints: 0 })).toBe('desktop')
  })

  it('iPad у режимі комп\'ютера — це iOS, звичайний Mac — ні', () => {
    expect(detectPlatform({ userAgent: IPAD_DESKTOP_MODE, maxTouchPoints: 5 })).toBe('ios')
    expect(detectPlatform({ userAgent: IPAD_DESKTOP_MODE, maxTouchPoints: 0 })).toBe('desktop')
  })
})

describe('isIosSafari', () => {
  it('відрізняє Safari від оболонок', () => {
    expect(isIosSafari(IPHONE)).toBe(true)
    expect(isIosSafari(IPHONE_CHROME)).toBe(false)
  })
})

describe('needsInstallGate', () => {
  it('телефон у вкладці браузера бачить лише інструкцію', () => {
    expect(needsInstallGate('ios', false)).toBe(true)
    expect(needsInstallGate('android', false)).toBe(true)
  })

  it('встановлений застосунок і комп\'ютер працюють', () => {
    expect(needsInstallGate('ios', true)).toBe(false)
    expect(needsInstallGate('android', true)).toBe(false)
    expect(needsInstallGate('desktop', false)).toBe(false)
  })
})
