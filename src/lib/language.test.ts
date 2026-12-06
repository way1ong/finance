import { describe, expect, it } from 'vitest'
import { isLanguage, pickLanguage } from './language'

describe('pickLanguage', () => {
  it('бере першу підтримувану мову телефона', () => {
    expect(pickLanguage(['hu-HU', 'en-US'])).toBe('hu')
    expect(pickLanguage(['de-DE', 'en-US', 'uk'])).toBe('en')
    expect(pickLanguage(['uk_UA'])).toBe('uk')
  })

  it('без підтримуваної мови повертає українську', () => {
    expect(pickLanguage(['de-DE', 'fr'])).toBe('uk')
    expect(pickLanguage([])).toBe('uk')
    expect(pickLanguage(undefined)).toBe('uk')
  })

  it('перевіряє значення з налаштувань', () => {
    expect(isLanguage('hu')).toBe(true)
    expect(isLanguage('de')).toBe(false)
    expect(isLanguage(null)).toBe(false)
  })
})
