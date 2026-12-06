import { describe, expect, it } from 'vitest'
import { decimalsOf } from './money'
import {
  blankMapping,
  decodeStatement,
  descriptionKey,
  findStatementDuplicates,
  guessMapping,
  isValidMapping,
  mappingKey,
  parseDelimited,
  parseStatementAmount,
  parseStatementDate,
  readStatement,
  readsFirstRow,
  statementColumns,
  statementWidth,
  suggestStatementCategory,
  type ColumnMapping,
  type StatementLine,
} from './statement'
import { tx } from './testkit'

/* Усі виписки тут вигадані: банки, крамниці, люди, суми й номери рахунків не справжні. */

const NBSP = String.fromCharCode(0xa0)
const NARROW = String.fromCharCode(0x202f)
const THIN = String.fromCharCode(0x2009)
const BOM = String.fromCharCode(0xfeff)
const MINUS = String.fromCharCode(0x2212)

/** Угорський банк: службові рядки перед заголовком, одна колонка суми зі знаком, підсумок унизу. */
const HU_SIGNED = [
  'Kitalált Bank Zrt.',
  'Számlatörténet',
  'Számlaszám:;HU00 0000 0000 0000 0000 0000 0000',
  'Időszak:;2026.11.01. - 2026.11.30.',
  '',
  'Könyvelés dátuma;Értéknap;Összeg;Devizanem;Partner neve;Közlemény;Egyenleg',
  '2026.11.03.;2026.11.02.;-12 345;HUF;MINTA ÉLELMISZER KFT;Kártyás vásárlás 2026.11.02 **** 0000;1 237 655',
  '2026.11.05.;2026.11.05.;-4 590;HUF;PÉLDA GYÓGYSZERTÁR;Kártyás vásárlás 2026.11.04 **** 0000;1 233 065',
  '2026.11.10.;2026.11.10.;450 000;HUF;MINTA MUNKÁLTATÓ ZRT;Munkabér 2026. október;1 683 065',
  '2026.11.12.;2026.11.12.;-185 000;HUF;Kitalált Bérbeadó;Lakbér november – Fő utca, fűtés;1 498 065',
  '2026.11.28.;2026.11.27.;-23 990;HUF;ŐRSÉGI FŰSZERBOLT;Kártyás vásárlás 2026.11.27 **** 0000;1 474 075',
  'Összesen:;5 tétel',
].join('\r\n')

/** Угорський банк: витрати й надходження в окремих колонках, клітинки в лапках із крапкою з комою й переносом рядка. */
const HU_TWO_COLUMNS = [
  'Dátum;Típus;Partner;Közlemény;Terhelés;Jóváírás;Egyenleg',
  '2026.11.02;Átutalás;"Minta Közmű Zrt.";"Számla: 2026/10;\nügyfél: 000111";18 450,00;;431 550,00',
  '2026.11.04;Kártya;"Példa Pékség; Budapest";"Vásárlás ""bankkártyával""";2 380,00;;429 170,00',
  '2026.11.10;Jóváírás;"Kitalált Kft.";"Munkabér";;520 000,00;949 170,00',
  '2026.11.15;Díj;;"Számlavezetési díj";990,00;0,00;948 180,00',
].join('\n')

/** Англомовний файл на кшталт Revolut: кома, дата з часом, комісія й залишок окремими колонками. */
const REVOLUT_LIKE = [
  'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance',
  'CARD_PAYMENT,Current,2026-11-03 18:21:07,2026-11-04 09:02:44,Sample Coffee House,-4.50,0.00,EUR,COMPLETED,995.50',
  'TRANSFER,Current,2026-11-05 08:00:00,2026-11-05 08:00:03,To Example Person,-120.00,0.35,EUR,COMPLETED,875.15',
  'TOPUP,Current,2026-11-06 12:30:00,2026-11-06 12:30:10,Top-Up by *0000,500.00,0.00,EUR,COMPLETED,1375.15',
  'EXCHANGE,Current,2026-11-07 10:00:00,2026-11-07 10:00:00,Exchanged to HUF,-100.00,0.00,EUR,COMPLETED,1275.15',
  'CARD_PAYMENT,Current,2026-11-08 20:15:00,,"Imaginary Bistro, Budapest",-23.90,0.00,EUR,PENDING,1251.25',
].join('\n')

/** Табуляція, день попереду, крапка розділяє тисячі, кома — десяткова. */
const TAB_EUROPEAN = [
  'Date\tPayee\tMemo\tAmount\tCurrency',
  '05/11/2026\tSample Bakery\tcard 0000\t-12,40\tEUR',
  '17/11/2026\tExample Landlord\trent november\t-1.234,56\tEUR',
  '28/11/2026\tInvented Employer\tsalary\t2.850,00\tEUR',
].join('\n')

/** Без заголовка: рахунок, ознака, сума, валюта, дві дати одним числом, залишок, рахунок і назва партнера, коментарі. */
const NO_HEADER = [
  'HU00000000000000000000000000;T;-4590;HUF;20261103;20261103;245410;;PELDA ABC ARUHAZ;VASARLAS KARTYAVAL;',
  'HU00000000000000000000000000;T;-12990;HUF;20261105;20261104;232420;;MINTA BENZINKUT;VASARLAS KARTYAVAL;',
  'HU00000000000000000000000000;J;350000;HUF;20261110;20261110;582420;HU00111111111111111111111111;KITALALT MUNKALTATO KFT;MUNKABER;2026/10',
  'HU00000000000000000000000000;T;-150000;HUF;20261112;20261112;432420;HU00222222222222222222222222;MINTA BERBEADO;LAKBER NOVEMBER;',
].join('\n')

const HU_1250: Record<string, number> = {
  á: 0xe1, é: 0xe9, í: 0xed, ó: 0xf3, ö: 0xf6, ő: 0xf5, ú: 0xfa, ü: 0xfc, ű: 0xfb,
  Á: 0xc1, É: 0xc9, Í: 0xcd, Ó: 0xd3, Ö: 0xd6, Ő: 0xd5, Ú: 0xda, Ü: 0xdc, Ű: 0xdb, '–': 0x96,
}

/** Кодує текст у windows-1250: ASCII та угорські літери, яких досить для вигаданих виписок. */
function windows1250(text: string): Uint8Array {
  return Uint8Array.from([...text], (ch) => {
    const byte = HU_1250[ch] ?? ch.charCodeAt(0)
    if (byte > 0x7f && HU_1250[ch] === undefined) throw new Error(`no windows-1250 byte for ${ch}`)
    return byte
  })
}

function utf16(text: string, littleEndian: boolean, bom = true): Uint8Array {
  const source = bom ? BOM + text : text
  const bytes = new Uint8Array(source.length * 2)
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < source.length; i++) view.setUint16(i * 2, source.charCodeAt(i), littleEndian)
  return bytes
}

const utf8 = (text: string) => new TextEncoder().encode(text)

/** Валюта виписки без колонки валюти — форинт. */
const decimals = (currency: string | null) => decimalsOf(currency ?? 'HUF')

const rowsOf = (text: string) => parseDelimited(text).rows

function readAll(text: string) {
  const rows = rowsOf(text)
  const mapping = guessMapping(rows)
  if (!mapping) throw new Error('mapping not found')
  return { rows, mapping, ...readStatement(rows, mapping, decimals) }
}

/** Запис одним рядком, щоб очікувані записи читалися таблицею: номер рядка, дата, вид, сума, валюта, опис. */
const asRow = (line: StatementLine) => [line.line, line.date, line.kind, line.amount, line.currency, line.description]

const mappingOf = (over: Partial<ColumnMapping>): ColumnMapping => ({
  headerRows: 0,
  date: 0,
  dateFormat: 'ymd',
  amount: 1,
  debit: null,
  credit: null,
  description: [],
  currency: null,
  ...over,
})

describe('кодування файлу', () => {
  const text = 'Dátum;Közlemény\r\n2026.11.05.;Őrségi fűszerbolt, Fő utca'

  it('правильний UTF-8 читається як UTF-8', () => {
    expect(decodeStatement(utf8(text))).toEqual({ text, encoding: 'utf-8' })
    const cyrillic = 'Дата;Опис\n05.11.2026;Вигадана пекарня'
    expect(decodeStatement(utf8(cyrillic))).toEqual({ text: cyrillic, encoding: 'utf-8' })
    expect(decodeStatement(utf8('Date,Amount\n2026-11-05,-4.50')).encoding).toBe('utf-8')
  })

  it('BOM визначає кодування й у текст не потрапляє', () => {
    expect(decodeStatement(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8(text)]))).toEqual({ text, encoding: 'utf-8' })
    expect(decodeStatement(utf16(text, true))).toEqual({ text, encoding: 'utf-16le' })
    expect(decodeStatement(utf16(text, false))).toEqual({ text, encoding: 'utf-16be' })
  })

  it('не UTF-8 — це windows-1250 з угорськими ő та ű', () => {
    const bytes = windows1250(text)
    expect([...bytes]).toEqual(expect.arrayContaining([0xf5, 0xfb, 0xd5]))
    expect(decodeStatement(bytes)).toEqual({ text, encoding: 'windows-1250' })
  })

  it('не UTF-8 з кириличними словами — це windows-1251', () => {
    // «Дата;Сума;Опис» і рядок «05.11.2026;-250,00;Зразкова крамниця, Київ» у windows-1251.
    const cyr = (text: string) =>
      Uint8Array.from([...text], (ch) => {
        const code = ch.charCodeAt(0)
        if (code < 0x80) return code
        if (code >= 0x410 && code <= 0x44f) return code - 0x410 + 0xc0
        const other: Record<string, number> = { і: 0xb3, ї: 0xbf, є: 0xba, І: 0xb2, Ї: 0xaf, Є: 0xaa, ґ: 0xb4, Ґ: 0xa5 }
        if (other[ch] === undefined) throw new Error(`no windows-1251 byte for ${ch}`)
        return other[ch]
      })
    const text = 'Дата;Сума;Опис\r\n05.11.2026;-250,00;Зразкова крамниця, Київ\r\n06.11.2026;12 000,00;Вигаданий роботодавець'
    expect(decodeStatement(cyr(text))).toEqual({ text, encoding: 'windows-1251' })
    // Угорський текст із літерами ő та ű поспіль не стає кирилицею: таких пар у ньому одиниці.
    const hungarian = 'Könyvelés dátuma;Összeg;Közlemény\r\n2026.11.03.;-12 345;Fűtés, bőrönd, tűzőgép – Őrségi Fűszerbolt'
    expect(decodeStatement(windows1250(hungarian))).toEqual({ text: hungarian, encoding: 'windows-1250' })
  })

  it('UTF-16 без BOM упізнається за нульовими байтами', () => {
    expect(decodeStatement(utf16(text, true, false))).toEqual({ text, encoding: 'utf-16le' })
    expect(decodeStatement(utf16(text, false, false))).toEqual({ text, encoding: 'utf-16be' })
    // У кирилиці нульових байтів немає: їх дають лише цифри, пробіли й роздільники, і цього досить.
    const cyrillic = 'Дата;Опис\n05.11.2026;Вигадана пекарня на розі вулиці'
    expect(decodeStatement(utf16(cyrillic, true, false))).toEqual({ text: cyrillic, encoding: 'utf-16le' })
    expect(decodeStatement(utf16(cyrillic, false, false))).toEqual({ text: cyrillic, encoding: 'utf-16be' })
    // Нульові байти і на парних, і на непарних місцях (по чотири байти на знак) — це вже не UTF-16.
    expect(decodeStatement(new Uint8Array([0x31, 0, 0, 0, 0x3b, 0, 0, 0, 0x32, 0, 0, 0])).encoding).toBe('utf-8')
    expect(decodeStatement(new Uint8Array([0, 0, 0, 0x31, 0, 0, 0, 0x3b, 0, 0, 0, 0x32])).encoding).toBe('utf-8')
  })

  it('порожній файл — порожній текст', () => {
    expect(decodeStatement(new Uint8Array())).toEqual({ text: '', encoding: 'utf-8' })
  })
})

describe('рядки й клітинки', () => {
  it('роздільник — той, що дає найрівніші рядки', () => {
    expect(parseDelimited('a;b;c\n1;2;3')).toEqual({ delimiter: ';', rows: [['a', 'b', 'c'], ['1', '2', '3']] })
    expect(parseDelimited('a,b,c\n1,2,3').delimiter).toBe(',')
    expect(parseDelimited('a\tb\tc\n1\t2\t3').delimiter).toBe('\t')
    expect(parseDelimited('a|b|c\n1|2|3').delimiter).toBe('|')
  })

  it('десяткові коми й коми в описах не збивають крапку з комою', () => {
    const text =
      'Dátum;Összeg;Közlemény\n2026.11.03.;-1 234,50;Bolt, Budapest\n2026.11.04.;-99,90;Pékség, Győr\n2026.11.05.;-10,00;Posta, Pécs'
    const { delimiter, rows } = parseDelimited(text)
    expect(delimiter).toBe(';')
    expect(rows[1]).toEqual(['2026.11.03.', '-1 234,50', 'Bolt, Budapest'])
  })

  it('табуляція перемагає кому, навіть коли десяткових ком стільки ж', () => {
    expect(parseDelimited('05/11/2026\t-12,40\t987,60\n17/11/2026\t-250,00\t737,60').delimiter).toBe('\t')
  })

  it('службові рядки зверху не заважають визначити роздільник', () => {
    const text = [
      'Kitalált Bank Zrt., Budapest',
      'Számlatörténet, 2026. november',
      'Dátum;Összeg;Közlemény',
      '2026.11.03.;-1 234,50;Bolt, Budapest',
      '2026.11.04.;-99,90;Pékség',
    ].join('\n')
    const { delimiter, rows } = parseDelimited(text)
    expect(delimiter).toBe(';')
    expect(rows[0]).toEqual(['Kitalált Bank Zrt., Budapest'])
    expect(rows[4]).toEqual(['2026.11.04.', '-99,90', 'Pékség'])
    // Навіть коли службових рядків із комою більше, ніж рядків таблиці: ширша рівна таблиця важить більше.
    const notes = Array.from({ length: 8 }, (_, i) => `Megjegyzés ${i + 1}, folytatás`)
    const table = [
      'Dátum;Értéknap;Összeg;Devizanem;Partner;Közlemény',
      '2026.11.03.;2026.11.03.;-1 234;HUF;Bolt;Vásárlás',
      '2026.11.04.;2026.11.04.;-99;HUF;Pékség;Vásárlás',
    ]
    expect(parseDelimited([...notes, ...table].join('\n')).delimiter).toBe(';')
  })

  it('клітинка в лапках містить роздільник, подвоєні лапки й перенос рядка', () => {
    const { rows } = parseDelimited('a;b;c\n"Bolt; Budapest";"az ""ABC"" áruház";"első sor\nmásodik sor"\n1;2;3')
    expect(rows).toEqual([
      ['a', 'b', 'c'],
      ['Bolt; Budapest', 'az "ABC" áruház', 'első sor\nmásodik sor'],
      ['1', '2', '3'],
    ])
  })

  it('лапки посеред клітинки без лапок — звичайний знак', () => {
    expect(parseDelimited('a,b\nMinta "Kis" Bolt,5').rows[1]).toEqual(['Minta "Kis" Bolt', '5'])
  })

  it('закінчення рядків: CRLF, LF і CR', () => {
    const rows = [['a', 'b'], ['1', '2'], ['3', '4']]
    expect(parseDelimited('a;b\r\n1;2\r\n3;4\r\n').rows).toEqual(rows)
    expect(parseDelimited('a;b\n1;2\n3;4').rows).toEqual(rows)
    expect(parseDelimited('a;b\r1;2\r3;4\r').rows).toEqual(rows)
  })

  it('рядок sep=; задає роздільник і до рядків не потрапляє', () => {
    expect(parseDelimited('sep=;\r\nDátum;Összeg\r\n2026.11.05.;-1 234,50')).toEqual({
      delimiter: ';',
      rows: [['Dátum', 'Összeg'], ['2026.11.05.', '-1 234,50']],
    })
    // Підказка важить більше за вигляд рядків.
    expect(parseDelimited('sep=|\na|b,c,d\n1|2,3,4')).toEqual({ delimiter: '|', rows: [['a', 'b,c,d'], ['1', '2,3,4']] })
    expect(parseDelimited(`${BOM}sep=,\na,b`).rows).toEqual([['a', 'b']])
  })

  it('порожні рядки пропускаються, пробіли по краях клітинок обрізаються', () => {
    expect(parseDelimited(`a ; b \n\n  \n;;\n 1;" 2 "\n${NBSP}3${NBSP};4\n`).rows).toEqual([['a', 'b'], ['1', '2'], ['3', '4']])
  })

  it('рядки різної довжини лишаються як є', () => {
    const { rows } = parseDelimited('Bank\na;b;c\n1;2\n1;2;3;4\nx;y;')
    expect(rows).toEqual([['Bank'], ['a', 'b', 'c'], ['1', '2'], ['1', '2', '3', '4'], ['x', 'y', '']])
  })

  it('текст без роздільників — одна колонка; порожній текст — жодного рядка', () => {
    expect(parseDelimited('лише текст\nі ще рядок')).toEqual({ delimiter: ',', rows: [['лише текст'], ['і ще рядок']] })
    expect(parseDelimited('')).toEqual({ delimiter: ',', rows: [] })
  })
})

describe('дата з клітинки', () => {
  it('рік попереду: дефіси, крапки, скісні риски або одне число', () => {
    for (const text of ['2026-11-05', '2026.11.05.', '2026.11.05', '2026/11/05', '20261105', '2026. 11. 05.', '2026-11-5']) {
      expect(parseStatementDate(text, 'ymd'), text).toBe('2026-11-05')
    }
  })

  it('день попереду; дворозрядний рік — це 2000+', () => {
    for (const text of ['05.11.2026', '05/11/2026', '5-11-26', '5.11.2026.', '05-11-2026', ' 05.11.26 ']) {
      expect(parseStatementDate(text, 'dmy'), text).toBe('2026-11-05')
    }
    expect(parseStatementDate('31.12.99', 'dmy')).toBe('2099-12-31')
  })

  it('місяць попереду', () => {
    expect(parseStatementDate('11/05/2026', 'mdy')).toBe('2026-11-05')
    expect(parseStatementDate('11/5/26', 'mdy')).toBe('2026-11-05')
    expect(parseStatementDate('11/05/2026', 'dmy')).toBe('2026-05-11')
  })

  it('час після дати відкидається', () => {
    expect(parseStatementDate('2026-11-05 14:32:10', 'ymd')).toBe('2026-11-05')
    expect(parseStatementDate('2026.11.05. 14:32', 'ymd')).toBe('2026-11-05')
    expect(parseStatementDate('2026-11-05T14:32:10Z', 'ymd')).toBe('2026-11-05')
    expect(parseStatementDate('2026-11-05T23:59:59.123+01:00', 'ymd')).toBe('2026-11-05')
    expect(parseStatementDate('05.11.2026 08:15:00', 'dmy')).toBe('2026-11-05')
    expect(parseStatementDate('11/05/2026, 2:32 PM', 'mdy')).toBe('2026-11-05')
    expect(parseStatementDate('20261105 14:32', 'ymd')).toBe('2026-11-05')
  })

  it('дата з чотиризначним роком попереду читається за будь-якого формату', () => {
    for (const format of ['ymd', 'dmy', 'mdy'] as const) {
      expect(parseStatementDate('2026-11-05 14:32:10', format)).toBe('2026-11-05')
      expect(parseStatementDate('2026.11.05.', format)).toBe('2026-11-05')
      expect(parseStatementDate('20261105', format)).toBe('2026-11-05')
    }
  })

  it('формат вирішує, де день, місяць і рік', () => {
    expect(parseStatementDate('05.11.2026', 'ymd')).toBeNull()
    expect(parseStatementDate('17/11/2026', 'mdy')).toBeNull()
    expect(parseStatementDate('11/17/2026', 'dmy')).toBeNull()
    expect(parseStatementDate('26-11-05', 'ymd')).toBe('2026-11-05')
    expect(parseStatementDate('26-11-05', 'dmy')).toBe('2005-11-26')
  })

  it('дати, яких немає в календарі', () => {
    expect(parseStatementDate('2026.02.30.', 'ymd')).toBeNull()
    expect(parseStatementDate('31/04/2026', 'dmy')).toBeNull()
    expect(parseStatementDate('29.02.2027', 'dmy')).toBeNull()
    expect(parseStatementDate('29.02.2028', 'dmy')).toBe('2028-02-29')
    expect(parseStatementDate('2026-13-01', 'ymd')).toBeNull()
    expect(parseStatementDate('00.11.2026', 'dmy')).toBeNull()
    expect(parseStatementDate('20261305', 'ymd')).toBeNull()
  })

  it('не дати', () => {
    const texts = ['', 'abc', 'hamarosan', '2026.11.01. - 2026.11.30.', '1.234,56', '12.345.678', '-12 345', '14:32', '2026-11']
    // Обірваний рік, різні роздільники в одній даті й «день» із трьох чи чотирьох цифр.
    texts.push('05.11.202', '2026-11.05', '05.11/2026', '2026-11-0005', '2026.11.123')
    for (const text of texts) {
      expect(parseStatementDate(text, 'ymd'), text).toBeNull()
      expect(parseStatementDate(text, 'dmy'), text).toBeNull()
    }
    // Довгий номер операції й рік поза межами — не дата.
    expect(parseStatementDate('202611050001', 'ymd')).toBeNull()
    expect(parseStatementDate('0001-01-01', 'ymd')).toBeNull()
    expect(parseStatementDate('2026-11-05 і ще щось', 'ymd')).toBeNull()
  })
})

describe('сума з клітинки', () => {
  it('суми в написаннях різних банків', () => {
    expect(parseStatementAmount('-12 345,67', 2)).toBe(-1234567)
    expect(parseStatementAmount('12,345.67', 2)).toBe(1234567)
    expect(parseStatementAmount('1.234,56', 2)).toBe(123456)
    expect(parseStatementAmount('1 234', 0)).toBe(1234)
    expect(parseStatementAmount('(123.45)', 2)).toBe(-12345)
    expect(parseStatementAmount('123,45-', 2)).toBe(-12345)
    expect(parseStatementAmount('+500', 0)).toBe(500)
    expect(parseStatementAmount('-4590', 0)).toBe(-4590)
    expect(parseStatementAmount('12.5', 2)).toBe(1250)
  })

  it('позначка валюти до чи після числа', () => {
    expect(parseStatementAmount('-12 345 HUF', 0)).toBe(-12345)
    expect(parseStatementAmount('12 345 Ft', 0)).toBe(12345)
    expect(parseStatementAmount('500 Ft.', 0)).toBe(500)
    expect(parseStatementAmount('€ 12,50', 2)).toBe(1250)
    expect(parseStatementAmount('12,50 €', 2)).toBe(1250)
    expect(parseStatementAmount('-€12.50', 2)).toBe(-1250)
    expect(parseStatementAmount('EUR -12.50', 2)).toBe(-1250)
    expect(parseStatementAmount('12.50EUR', 2)).toBe(1250)
    expect(parseStatementAmount('- 1 500,00 грн', 2)).toBe(-150000)
    expect(parseStatementAmount('(1 500 Ft)', 0)).toBe(-1500)
  })

  it('нерозривні, вузькі й тонкі пробіли', () => {
    expect(parseStatementAmount(`1${NBSP}234${NBSP}567,89`, 2)).toBe(123456789)
    expect(parseStatementAmount(`-12${NARROW}345${NBSP}Ft`, 0)).toBe(-12345)
    expect(parseStatementAmount(`1${THIN}234`, 0)).toBe(1234)
    expect(parseStatementAmount(` ${MINUS}1${NBSP}500 `, 0)).toBe(-1500)
  })

  it('крапка й кома разом: десятковий знак — останній', () => {
    expect(parseStatementAmount('1.234.567,89', 2)).toBe(123456789)
    expect(parseStatementAmount('1,234,567.89', 2)).toBe(123456789)
    expect(parseStatementAmount("1'234.50", 2)).toBe(123450)
    expect(parseStatementAmount('1’234’567.50', 2)).toBe(123456750)
    expect(parseStatementAmount('1.234,5', 2)).toBe(123450)
  })

  it('один роздільник і три цифри після нього — це тисячі', () => {
    expect(parseStatementAmount('12.345', 0)).toBe(12345)
    expect(parseStatementAmount('12,345', 0)).toBe(12345)
    expect(parseStatementAmount('1,234', 2)).toBe(123400)
    expect(parseStatementAmount('1.234', 2)).toBe(123400)
    expect(parseStatementAmount('1.234.567', 0)).toBe(1234567)
    expect(parseStatementAmount('1,234,567', 2)).toBe(123456700)
  })

  it('три цифри після роздільника — дробова частина, коли тисячами вони бути не можуть', () => {
    // Валюта з трьома знаками після коми.
    expect(parseStatementAmount('1,234', 3)).toBe(1234)
    // Нуль або понад три цифри перед роздільником.
    expect(parseStatementAmount('0,123', 2)).toBe(12)
    expect(parseStatementAmount('1234,567', 2)).toBe(123457)
    // Тисячі вже відділено пробілом.
    expect(parseStatementAmount('12 345,678', 2)).toBe(1234568)
  })

  it('зайві знаки після коми округлюються, половина — від нуля', () => {
    expect(parseStatementAmount('0,005', 2)).toBe(1)
    expect(parseStatementAmount('-0,005', 2)).toBe(-1)
    expect(parseStatementAmount('0,004', 2)).toBe(0)
    expect(parseStatementAmount('0,995', 2)).toBe(100)
    expect(parseStatementAmount('12,3456', 2)).toBe(1235)
    expect(parseStatementAmount('1.234,56', 0)).toBe(1235)
    expect(parseStatementAmount('-1 234,5', 0)).toBe(-1235)
    expect(parseStatementAmount('1 234,49', 0)).toBe(1234)
  })

  it('гроші не проходять через дробові числа', () => {
    expect(parseStatementAmount('4,35', 2)).toBe(435)
    expect(parseStatementAmount('1,15', 2)).toBe(115)
    expect(parseStatementAmount('19,99', 2)).toBe(1999)
    expect(parseStatementAmount('8,7', 2)).toBe(870)
    expect(parseStatementAmount('0,1', 2)! + parseStatementAmount('0,2', 2)!).toBe(30)
    expect(parseStatementAmount('999 999 999,99', 2)).toBe(99999999999)
  })

  it('мінус у різних написаннях; нуль лишається нулем без знака', () => {
    expect(parseStatementAmount(`${MINUS}250`, 0)).toBe(-250)
    expect(parseStatementAmount('–250', 0)).toBe(-250)
    expect(parseStatementAmount('250-', 0)).toBe(-250)
    expect(Object.is(parseStatementAmount('-0,00', 2), 0)).toBe(true)
    expect(Object.is(parseStatementAmount('(0)', 0), 0)).toBe(true)
  })

  it('не числа', () => {
    const texts = ['', ' ', '-', 'abc', 'HUF', 'n/a', '12 34', '1.234.56', '1,23,456', '12.', '1e5', '5%', '12:30']
    // Два знаки й дужка без пари.
    texts.push('--5', '+-5', '-5-', '(5', '5)')
    for (const text of texts) {
      expect(parseStatementAmount(text, 2), text).toBeNull()
    }
    // Дати й номери рахунків сумою не стають.
    for (const text of ['2026-11-05', '2026.11.05.', '05/11/2026', '00000000-00000000', 'HU00 0000 0000 0000', '0000******0000']) {
      expect(parseStatementAmount(text, 0), text).toBeNull()
    }
  })

  it('ціла частина довша за 9 цифр — не сума', () => {
    expect(parseStatementAmount('1234567890', 0)).toBeNull()
    expect(parseStatementAmount('1 234 567 890,00', 2)).toBeNull()
    expect(parseStatementAmount('999999999', 0)).toBe(999999999)
    expect(parseStatementAmount('0000000012', 0)).toBe(12)
  })
})

describe('здогадка про колонки', () => {
  it('угорський банк: службові рядки, сума зі знаком, windows-1250', () => {
    const { text, encoding } = decodeStatement(windows1250(HU_SIGNED))
    expect(encoding).toBe('windows-1250')
    expect(text).toBe(HU_SIGNED)
    const { delimiter, rows } = parseDelimited(text)
    expect(delimiter).toBe(';')
    expect(rows).toHaveLength(11)
    expect(guessMapping(rows)).toEqual({
      headerRows: 5,
      date: 0,
      dateFormat: 'ymd',
      amount: 2,
      debit: null,
      credit: null,
      description: [4, 5],
      currency: 3,
    })
  })

  it('угорський банк: витрати й надходження окремими колонками', () => {
    const { delimiter, rows } = parseDelimited(HU_TWO_COLUMNS)
    expect(delimiter).toBe(';')
    expect(rows).toHaveLength(5)
    expect(guessMapping(rows)).toEqual({
      headerRows: 1,
      date: 0,
      dateFormat: 'ymd',
      amount: null,
      debit: 4,
      credit: 5,
      description: [2, 3],
      currency: null,
    })
  })

  it('англомовний файл: дата завершення, а комісія й залишок — не сума', () => {
    const { delimiter, rows } = parseDelimited(REVOLUT_LIKE)
    expect(delimiter).toBe(',')
    expect(guessMapping(rows)).toEqual({
      headerRows: 1,
      date: 3,
      dateFormat: 'ymd',
      amount: 5,
      debit: null,
      credit: null,
      description: [4],
      currency: 7,
    })
  })

  it('табуляція, день попереду й 1.234,56', () => {
    const { delimiter, rows } = parseDelimited(TAB_EUROPEAN)
    expect(delimiter).toBe('\t')
    expect(guessMapping(rows)).toEqual({
      headerRows: 1,
      date: 0,
      dateFormat: 'dmy',
      amount: 3,
      debit: null,
      credit: null,
      description: [1, 2],
      currency: 4,
    })
  })

  it('без заголовка: колонки за вмістом, дані з першого рядка', () => {
    const { delimiter, rows } = parseDelimited(NO_HEADER)
    expect(delimiter).toBe(';')
    expect(guessMapping(rows)).toEqual({
      headerRows: 0,
      date: 4,
      dateFormat: 'ymd',
      amount: 2,
      debit: null,
      credit: null,
      description: [8, 9],
      currency: 3,
    })
  })

  it('день чи місяць попереду видно зі значень; коли не видно — день', () => {
    const format = (dates: string[]) => guessMapping([['Date', 'Amount'], ...dates.map((date) => [date, '-4.50'])])?.dateFormat
    expect(format(['05/11/2026', '17/11/2026'])).toBe('dmy')
    expect(format(['11/05/2026', '11/17/2026'])).toBe('mdy')
    expect(format(['05/11/2026', '03/04/2026'])).toBe('dmy')
    expect(format(['5-11-26', '17-11-26'])).toBe('dmy')
    expect(format(['2026-11-05', '2026-11-17'])).toBe('ymd')
    // Одна дата з роком попереду серед інших формату не міняє.
    expect(format(['05/11/2026', '17/11/2026', '2026-11-28'])).toBe('dmy')
  })

  it('дата проведення має перевагу над датою валютування, хоч та й стоїть першою', () => {
    const rows = rowsOf(
      'Értéknap;Könyvelés dátuma;Összeg;Közlemény\n2026.11.02.;2026.11.03.;-4 590;Minta bolt\n2026.11.10.;2026.11.10.;350 000;Munkabér',
    )
    expect(guessMapping(rows)).toMatchObject({ date: 1, amount: 2, description: [3] })
    // Сама дата валютування теж годиться, коли іншої немає, але дата з незнайомою назвою — краща.
    expect(guessMapping(rowsOf('Értéknap;Összeg\n2026.11.02.;-4 590'))).toMatchObject({ date: 0, amount: 1 })
    expect(guessMapping(rowsOf('Értéknap;Nap;Összeg\n2026.11.02.;2026.11.03.;-4 590'))).toMatchObject({ date: 1, amount: 2 })
  })

  it('довгі назви збігаються за початком слова, короткі — лише цілком', () => {
    // «Jóváírások» і «Terhelések» — множина: надходження тут стоять першими, і це видно лише з назв.
    const plural = rowsOf('Dátum;Jóváírások;Terhelések;Közlemény\n2026.11.03.;;4 590;Minta bolt\n2026.11.10.;350 000;;Munkabér')
    expect(guessMapping(plural)).toMatchObject({ amount: null, debit: 2, credit: 1, description: [3] })
    // «Időpont» — це час операції, а не «ID»: він кращий за дату з незнайомою назвою.
    const time = rowsOf('Nap;Időpont;Összeg\n2026.11.02.;2026.11.03. 14:32;-4 590\n2026.11.04.;2026.11.05. 09:10;-990')
    expect(guessMapping(time)).toMatchObject({ date: 1, amount: 2 })
  })

  it('сума зі знаком має перевагу над парою колонок; комісія й залишок ігноруються', () => {
    const rows = rowsOf(
      [
        'Dátum;Értéknap;Közlemény;Terhelés;Jóváírás;Összeg;Díj;Egyenleg',
        '2026.11.03.;2026.11.02.;Minta bolt;4 590;;-4 590;0;245 410',
        '2026.11.10.;2026.11.10.;Munkabér;;350 000;350 000;0;595 410',
      ].join('\n'),
    )
    expect(guessMapping(rows)).toMatchObject({ date: 0, amount: 5, debit: null, credit: null, description: [2] })
  })

  it('назви з кількох слів: сума обміну, комісія й номер рахунку не плутаються з головними', () => {
    const rows = rowsOf(
      [
        'ID,Date,Amount,Currency,Description,Payment Reference,Running Balance,Exchange Rate,' +
          'Payee Name,Payee Account Number,Merchant,Total fees,Exchange To Amount',
        'CARD-000001,05-11-2026,-12.40,EUR,Card transaction issued by Sample Bakery,,987.60,,,,Sample Bakery,0.00,',
        'TRANSFER-000002,17-11-2026,-250.00,EUR,Sent money to Example Landlord,rent november,737.60,,' +
          'Example Landlord,HU00000000000000000000000000,,0.45,',
        'TRANSFER-000003,28-11-2026,2850.00,EUR,Received money from Invented Employer,salary,3587.60,395.5,,,,0.00,1127175',
      ].join('\n'),
    )
    expect(guessMapping(rows)).toEqual({
      headerRows: 1,
      date: 1,
      dateFormat: 'dmy',
      amount: 2,
      debit: null,
      credit: null,
      description: [4, 5, 8, 10],
      currency: 3,
    })
  })

  it('англійські назви пари колонок і місяць попереду', () => {
    const rows = rowsOf(
      [
        'Date,Description,Paid out,Paid in,Balance',
        '11/05/2026,SAMPLE BAKERY,12.40,,987.60',
        '11/17/2026,EXAMPLE LANDLORD,250.00,,737.60',
        '11/28/2026,INVENTED EMPLOYER,,2850.00,3587.60',
      ].join('\n'),
    )
    expect(guessMapping(rows)).toEqual({
      headerRows: 1,
      date: 0,
      dateFormat: 'mdy',
      amount: null,
      debit: 2,
      credit: 3,
      description: [1],
      currency: null,
    })
  })

  it('українські назви колонок', () => {
    const rows = rowsOf(
      [
        'Дата;Опис;Призначення платежу;Сума;Валюта;Залишок',
        '05.11.2026;Вигадана пекарня;Оплата карткою;-120,50;UAH;8 879,50',
        '17.11.2026;Зразковий супермаркет;Оплата карткою;-845,00;UAH;8 034,50',
      ].join('\n'),
    )
    expect(guessMapping(rows)).toEqual({
      headerRows: 1,
      date: 0,
      dateFormat: 'dmy',
      amount: 3,
      debit: null,
      credit: null,
      description: [1, 2],
      currency: 4,
    })
  })

  it('заголовок незнайомою мовою: колонки за вмістом, а службові рядки з датами — ще не дані', () => {
    const rows = rowsOf(
      [
        'Banco Inventado;;;',
        'Fecha de consulta;01/12/2026;;',
        'Fecha de apertura;15/01/2020;;',
        'Disponible inicial;01/11/2026;1.000,00;',
        'Fecha;Concepto;Importe;Disponible',
        '05/11/2026;PANADERIA EJEMPLO;-12,40;987,60',
        '17/11/2026;ALQUILER NOVIEMBRE;-250,00;737,60',
        '28/11/2026;NOMINA EMPRESA;2.850,00;3.587,60',
      ].join('\n'),
    )
    expect(guessMapping(rows)).toEqual({
      headerRows: 5,
      date: 0,
      dateFormat: 'dmy',
      amount: 2,
      debit: null,
      credit: null,
      description: [1],
      currency: null,
    })
  })

  it('службовий рядок з однієї клітинки — не назви колонок', () => {
    const rows = rowsOf('Számlaszám: HU00 0000 0000 0000\nPELDA ABC ARUHAZ;20261103;-4590\nMINTA BENZINKUT;20261105;-12990')
    expect(guessMapping(rows)).toMatchObject({ headerRows: 1, date: 1, amount: 2, description: [0] })
  })

  it('рядок даних зі словами «Date» і «Credit» — не заголовок', () => {
    const rows = rowsOf('2026-11-03,Credit,Date night refund,45.00\n2026-11-05,Debit,Sample Bakery,-12.40')
    expect(guessMapping(rows)).toMatchObject({ headerRows: 0, date: 0, amount: 3, description: [1, 2] })
  })

  it('пара колонок за назвою: одна може бути порожня, але не обидві', () => {
    const expensesOnly = rowsOf('Dátum;Közlemény;Terhelés;Jóváírás\n2026.11.03.;Minta bolt;4 590;\n2026.11.05.;Példa patika;12 990;')
    expect(guessMapping(expensesOnly)).toMatchObject({ amount: null, debit: 2, credit: 3 })
    // Обидві порожні: сума стоїть деінде й шукається за вмістом.
    const elsewhere = rowsOf('Date,Details,Debit,Credit,Value\n2026-11-03,Sample Bakery,,,-12.40\n2026-11-05,Example Landlord,,,-250.00')
    expect(guessMapping(elsewhere)).toMatchObject({ amount: 4, debit: null, credit: null, description: [1] })
  })

  it('комісія не стає сумою: ні за назвою, ні коли в колонці самі нулі', () => {
    const named = rowsOf('Date,Fee,Value,Details\n2026-11-03,0.35,12.40,Sample Bakery\n2026-11-05,0.10,250.00,Example Landlord')
    expect(guessMapping(named)).toMatchObject({ headerRows: 1, date: 0, amount: 2, description: [3] })
    const zeros = rowsOf('2026-11-03;0;4590;PELDA ABC ARUHAZ\n2026-11-05;0;12990;MINTA BENZINKUT')
    expect(guessMapping(zeros)).toMatchObject({ headerRows: 0, date: 0, amount: 2 })
    // Комісія в одному рядку поруч із сумою — це не пара «витрати — надходження».
    const once = rowsOf('2026-11-03;4590;0;PELDA ABC ARUHAZ\n2026-11-05;12990;0;MINTA BENZINKUT\n2026-11-12;150000;350;MINTA BERBEADO')
    expect(guessMapping(once)).toMatchObject({ amount: 1, debit: null, credit: null })
  })

  it('валюта: колонка з назвою, а без назв — найближча до суми', () => {
    const named = rowsOf(
      'Date,Currency,Description,Exchange To,Amount\n2026-11-03,EUR,Sample Bakery,HUF,-12.40\n2026-11-05,EUR,Example Shop,HUF,-3.10',
    )
    expect(guessMapping(named)).toMatchObject({ amount: 4, currency: 1, description: [2] })
    const unnamed = rowsOf('2026-11-03;EUR;PELDA ABC ARUHAZ;-4590;HUF\n2026-11-05;EUR;MINTA BENZINKUT;-12990;HUF')
    expect(guessMapping(unnamed)).toMatchObject({ amount: 3, currency: 4, description: [2] })
  })

  it('в опис не йдуть вид і стан операції та колонка, що вже стала датою', () => {
    const typed = rowsOf('Date,Type,State,Amount\n2026-11-03,CARD_PAYMENT,COMPLETED,-4.50\n2026-11-05,TRANSFER,PENDING,-120.00')
    expect(guessMapping(typed)).toMatchObject({ date: 0, amount: 3, description: [] })
    const dated = rowsOf('Reference date,Amount,Description\n2026-11-03,-4.50,Sample Coffee House\n2026-11-05,-120.00,To Example Person')
    expect(guessMapping(dated)).toMatchObject({ headerRows: 1, date: 0, amount: 1, description: [2] })
  })

  it('залишок не стає сумою, навіть коли стоїть першим і назв немає', () => {
    const lines = ['20261103;245410;4590;PELDA ABC ARUHAZ', '20261105;232420;12990;MINTA BENZINKUT', '20261112;82420;150000;MINTA BERBEADO']
    const expected = { headerRows: 0, date: 0, amount: 2, debit: null, credit: null, description: [3] }
    expect(guessMapping(rowsOf(lines.join('\n')))).toMatchObject(expected)
    // Те саме, коли найновіші операції зверху.
    expect(guessMapping(rowsOf([...lines].reverse().join('\n')))).toMatchObject(expected)
  })

  it('друга дата одним числом і код операції з трьох літер не стають сумою й валютою', () => {
    const rows = rowsOf(
      [
        '20261103;20261102;POS;4590;HUF;PELDA ABC ARUHAZ',
        '20261105;20261104;POS;12990;HUF;MINTA BENZINKUT',
        '20261112;20261112;ATM;20000;HUF;KESZPENZFELVETEL',
      ].join('\n'),
    )
    expect(guessMapping(rows)).toEqual({
      headerRows: 0,
      date: 0,
      dateFormat: 'ymd',
      amount: 3,
      debit: null,
      credit: null,
      // Код операції — теж слова, тому потрапляє в опис; валютою він не став.
      description: [2, 5],
      currency: 4,
    })
  })

  it('службові рядки з датою запиту й залишком на початок і кінець періоду — ще не заголовок і не дані', () => {
    const rows = rowsOf(
      [
        'Kitalált Bank Zrt.',
        // Слово «dátuma» є, але назви суми в рядку немає: це не заголовок, хоч далі й іде рядок із датою та числом.
        'Lekérdezés dátuma;2026.12.01.',
        'Nyitó egyenleg;2026.11.01.;1 250 000',
        'Záró egyenleg;2026.11.30.;1 233 065',
        'Dátum;Közlemény;Összeg',
        '2026.11.03.;Minta bolt;-12 345',
        '2026.11.05.;Példa patika;-4 590',
      ].join('\n'),
    )
    expect(guessMapping(rows)).toMatchObject({ headerRows: 5, date: 0, amount: 2, description: [1] })
  })

  it('із двох рядків, схожих на заголовок, береться той, за яким ідуть дані', () => {
    const rows = rowsOf(
      [
        'Függő tételek',
        'Dátum;Összeg;Megjegyzés',
        'Nincs függő tétel',
        'Könyvelt tételek',
        'Dátum;Összeg;Közlemény',
        '2026.11.03.;-12 345;Minta bolt',
        '2026.11.05.;-4 590;Példa patika',
      ].join('\n'),
    )
    expect(guessMapping(rows)).toMatchObject({ headerRows: 5, date: 0, amount: 1, description: [2] })
  })

  it('із кількох колонок суми береться та, що з найкоротшою назвою', () => {
    const data = (first: string, second: string) =>
      [`Dátum;${first};${second};Közlemény`, '2026.11.03.;-31,20;-12 345;Minta bolt', '2026.11.05.;-11,60;-4 590;Példa patika'].join('\n')
    expect(guessMapping(rowsOf(data('Eredeti összeg', 'Összeg')))).toMatchObject({ amount: 2 })
    expect(guessMapping(rowsOf(data('Összeg', 'Összeg devizában')))).toMatchObject({ amount: 1 })
  })

  it('без назв опис складається з найрізноманітніших колонок зі словами, не більше трьох', () => {
    // Колонка кодів, де слова лише в одній клітинці з трьох, до опису не береться, а вид операції й назва банку — найодноманітніші.
    const rows = rowsOf(
      [
        '20261103;-4590;A-000111;KARTYAS VASARLAS;KITALALT BANK;PELDA ABC ARUHAZ;ELELMISZER;HETI BEVASARLAS',
        '20261105;-12990;B-000222;KARTYAS VASARLAS;KITALALT BANK;MINTA BENZINKUT;UZEMANYAG;TANKOLAS',
        '20261112;-150000;KOD ABC;ATUTALAS;KITALALT BANK;MINTA BERBEADO;LAKBER;NOVEMBER',
      ].join('\n'),
    )
    expect(guessMapping(rows)).toMatchObject({ date: 0, amount: 1, description: [5, 6, 7] })
  })

  it('дві колонки без назв, заповнені по черзі, — витрати й надходження', () => {
    const rows = rowsOf(
      ['2026-11-03;PELDA ABC ARUHAZ;4590;', '2026-11-05;MINTA BENZINKUT;12990;', '2026-11-10;KITALALT MUNKALTATO;;350000'].join('\n'),
    )
    expect(guessMapping(rows)).toMatchObject({ headerRows: 0, amount: null, debit: 2, credit: 3, description: [1] })
  })

  it('null, коли немає даних, дати або суми', () => {
    expect(guessMapping([])).toBeNull()
    expect(guessMapping(rowsOf('Date,Amount,Description'))).toBeNull()
    expect(guessMapping(rowsOf('Date,Description\n2026-11-05,Sample\n2026-11-06,Other'))).toBeNull()
    expect(guessMapping(rowsOf('Name,Amount\nSample,-4.50\nOther,12.00'))).toBeNull()
    expect(guessMapping(rowsOf('просто текст\nі ще рядок'))).toBeNull()
  })
})

describe('відповідність, виправлена вручну', () => {
  it('придатна: колонки існують, є дата й сума, і вони різні', () => {
    expect(isValidMapping(mappingOf({}), 2)).toBe(true)
    expect(isValidMapping(mappingOf({ amount: null, debit: 1, credit: 2, description: [3, 4], currency: 5, headerRows: 6 }), 6)).toBe(true)
    expect(isValidMapping(mappingOf({ amount: null, debit: 1 }), 2)).toBe(true)
    expect(isValidMapping(mappingOf({ amount: null, credit: 1 }), 2)).toBe(true)
    // Здогадка самого застосунку завжди придатна.
    for (const text of [HU_SIGNED, HU_TWO_COLUMNS, REVOLUT_LIKE, TAB_EUROPEAN, NO_HEADER]) {
      const rows = rowsOf(text)
      const mapping = guessMapping(rows)!
      expect(isValidMapping(mapping, statementWidth(rows, mapping.headerRows)), text.slice(0, 20)).toBe(true)
    }
  })

  it('непридатна', () => {
    const bad: [string, Partial<ColumnMapping>, number?][] = [
      ['колонки дати немає у виписці', { date: 2 }],
      ['колонки суми немає у виписці', { amount: 2 }],
      ['суми немає зовсім', { amount: null }],
      ['дата й сума — одна колонка', { amount: 0 }],
      ['сума зі знаком разом із парою', { debit: 2 }, 3],
      ['витрати й надходження — одна колонка', { amount: null, debit: 1, credit: 1 }],
      ['дата серед пари', { amount: null, debit: 0, credit: 1 }],
      ['валюта — колонка дати', { currency: 0 }],
      ['валюта — колонка суми', { currency: 1 }],
      ['опис поза випискою', { description: [1, 7] }],
      ['від\'ємний номер', { amount: -1 }],
      ['дробовий номер', { date: 0.5 }],
      ['від\'ємна кількість рядків заголовка', { headerRows: -1 }],
      ['невідомий формат дати', { dateFormat: 'ydm' as ColumnMapping['dateFormat'] }],
    ]
    for (const [name, over, width = 2] of bad) expect(isValidMapping(mappingOf(over), width), name).toBe(false)
  })

  it('перший рядок після заголовка читається як операція — або ні', () => {
    const mapping = mappingOf({ headerRows: 0, amount: 2, description: [1] })
    expect(readsFirstRow(rowsOf('2026-12-01,Sample,-5400\n2026-12-03,Other,1290'), mapping)).toBe(true)
    // Назви колонок, порожня сума, нуль — не операція.
    expect(readsFirstRow(rowsOf('Date,Merchant,Amount\n2026-12-01,Sample,-5400'), mapping)).toBe(false)
    expect(readsFirstRow(rowsOf('2026-12-01,Sample,\n2026-12-03,Other,1290'), mapping)).toBe(false)
    expect(readsFirstRow(rowsOf('2026-12-01,Sample,0'), mapping)).toBe(false)
    // Із заголовком дивляться на рядок після нього.
    expect(readsFirstRow(rowsOf('Date,Merchant,Amount\n2026-12-01,Sample,-5400'), { ...mapping, headerRows: 1 })).toBe(true)
    expect(readsFirstRow(rowsOf('Date,Merchant,Amount'), { ...mapping, headerRows: 1 })).toBe(false)
  })

  it('без здогадки вибір починається з перших двох колонок і одного рядка заголовка', () => {
    const rows = rowsOf('Name,When,How much\nSample,5 Nov,four\nOther,6 Nov,twelve')
    expect(guessMapping(rows)).toBeNull()
    const blank = blankMapping(rows)
    expect(blank).toEqual({ headerRows: 1, date: 0, dateFormat: 'dmy', amount: 1, debit: null, credit: null, description: [], currency: null })
    expect(isValidMapping(blank, statementWidth(rows, blank.headerRows))).toBe(true)
    // Єдиний рядок — це вже дані, а не заголовок.
    expect(blankMapping(rowsOf('a,b')).headerRows).toBe(0)
  })
})

describe('колонки для вибору', () => {
  it('назва з рядка заголовка й перше непорожнє значення з даних', () => {
    const rows = rowsOf(HU_TWO_COLUMNS)
    expect(statementColumns(rows, 1)).toEqual([
      { index: 0, name: 'Dátum', sample: '2026.11.02' },
      { index: 1, name: 'Típus', sample: 'Átutalás' },
      { index: 2, name: 'Partner', sample: 'Minta Közmű Zrt.' },
      { index: 3, name: 'Közlemény', sample: 'Számla: 2026/10;\nügyfél: 000111' },
      { index: 4, name: 'Terhelés', sample: '18 450,00' },
      { index: 5, name: 'Jóváírás', sample: '520 000,00' },
      { index: 6, name: 'Egyenleg', sample: '431 550,00' },
    ])
    expect(statementWidth(rows, 1)).toBe(7)
  })

  it('без заголовка назв немає, а зовсім порожні колонки пропускаються', () => {
    const rows = rowsOf(NO_HEADER)
    const columns = statementColumns(rows, 0)
    expect(columns.map((c) => c.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(columns.every((c) => c.name === '')).toBe(true)
    expect(columns[7]).toEqual({ index: 7, name: '', sample: 'HU00111111111111111111111111' })
    expect(statementColumns([['a', '', 'c'], ['1', '', '']], 1)).toEqual([
      { index: 0, name: 'a', sample: '1' },
      { index: 2, name: 'c', sample: '' },
    ])
    expect(statementColumns([], 0)).toEqual([])
    expect(statementWidth([], 0)).toBe(0)
  })

  it('службові рядки над заголовком на перелік не впливають', () => {
    const rows = rowsOf(HU_SIGNED)
    expect(statementColumns(rows, 5).map((c) => c.name)).toEqual(['Könyvelés dátuma', 'Értéknap', 'Összeg', 'Devizanem', 'Partner neve', 'Közlemény', 'Egyenleg'])
    expect(statementWidth(rows, 5)).toBe(7)
  })
})

describe('підпис формату виписки', () => {
  it('нормалізовані назви колонок заголовка', () => {
    const rows = rowsOf(HU_SIGNED)
    const key = mappingKey(rows, guessMapping(rows)!.headerRows)
    expect(key).toBe('konyveles datuma|erteknap|osszeg|devizanem|partner neve|kozlemeny|egyenleg')
    const english = mappingKey(rowsOf(REVOLUT_LIKE), 1)
    expect(english).toBe('type|product|started date|completed date|description|amount|fee|currency|state|balance')
  })

  it('регістр, діакритика, цифри й розділові знаки на підпис не впливають', () => {
    const key = mappingKey([['Dátum', 'Összeg (HUF)', 'Közlemény 1', '']], 1)
    expect(key).toBe('datum|osszeg huf|kozlemeny|')
    expect(mappingKey([['DATUM', 'osszeg_huf', 'közlemény-2', '']], 1)).toBe(key)
  })

  it('дані виписки на підпис не впливають, а набір і порядок колонок — так', () => {
    const november = [['Dátum', 'Összeg'], ['2026.11.03.', '-4 590']]
    const december = [['Dátum', 'Összeg'], ['2026.12.01.', '-990'], ['2026.12.02.', '120 000']]
    expect(mappingKey(december, 1)).toBe(mappingKey(november, 1))
    expect(mappingKey([['Összeg', 'Dátum']], 1)).not.toBe(mappingKey(november, 1))
    expect(mappingKey([['Dátum', 'Összeg', 'Közlemény']], 1)).not.toBe(mappingKey(november, 1))
  })

  it('службовий рядок із датами дає сталий підпис', () => {
    expect(mappingKey([['Időszak:', '2026.11.01. - 2026.11.30.']], 1)).toBe(mappingKey([['Időszak:', '2026.12.01. - 2026.12.31.']], 1))
  })

  it('виписка без заголовка: підпис із кількості колонок', () => {
    expect(mappingKey(rowsOf(NO_HEADER), 0)).toBe('#11')
    expect(mappingKey([], 0)).toBe('#0')
    expect(mappingKey([['a', 'b']], 5)).toBe('#2')
  })
})

describe('рядки виписки', () => {
  it('угорський банк: сума зі знаком, валюта з колонки, підсумок пропущено як закороткий', () => {
    const { lines, skipped } = readAll(HU_SIGNED)
    expect(lines.map(asRow)).toEqual([
      [6, '2026-11-03', 'expense', 12345, 'HUF', 'MINTA ÉLELMISZER KFT · Kártyás vásárlás 2026.11.02 **** 0000'],
      [7, '2026-11-05', 'expense', 4590, 'HUF', 'PÉLDA GYÓGYSZERTÁR · Kártyás vásárlás 2026.11.04 **** 0000'],
      [8, '2026-11-10', 'income', 450000, 'HUF', 'MINTA MUNKÁLTATÓ ZRT · Munkabér 2026. október'],
      [9, '2026-11-12', 'expense', 185000, 'HUF', 'Kitalált Bérbeadó · Lakbér november – Fő utca, fűtés'],
      [10, '2026-11-28', 'expense', 23990, 'HUF', 'ŐRSÉGI FŰSZERBOLT · Kártyás vásárlás 2026.11.27 **** 0000'],
    ])
    // Службові рядки й заголовок до пропущених не потрапляють.
    expect(skipped).toEqual([{ line: 11, reason: 'short' }])
  })

  it('дві колонки: вид визначає заповнена; лапки й перенос рядка в описі', () => {
    const { lines, skipped } = readAll(HU_TWO_COLUMNS)
    expect(lines.map(asRow)).toEqual([
      [2, '2026-11-02', 'expense', 18450, null, 'Minta Közmű Zrt. · Számla: 2026/10; ügyfél: 000111'],
      [3, '2026-11-04', 'expense', 2380, null, 'Példa Pékség; Budapest · Vásárlás "bankkártyával"'],
      [4, '2026-11-10', 'income', 520000, null, 'Kitalált Kft. · Munkabér'],
      [5, '2026-11-15', 'expense', 990, null, 'Számlavezetési díj'],
    ])
    expect(skipped).toEqual([])
  })

  it('англомовний файл: євроценти, а незавершена операція без дати пропущена', () => {
    const { lines, skipped } = readAll(REVOLUT_LIKE)
    expect(lines).toEqual([
      { line: 2, date: '2026-11-04', kind: 'expense', amount: 450, currency: 'EUR', description: 'Sample Coffee House' },
      { line: 3, date: '2026-11-05', kind: 'expense', amount: 12000, currency: 'EUR', description: 'To Example Person' },
      { line: 4, date: '2026-11-06', kind: 'income', amount: 50000, currency: 'EUR', description: 'Top-Up by *0000' },
      { line: 5, date: '2026-11-07', kind: 'expense', amount: 10000, currency: 'EUR', description: 'Exchanged to HUF' },
    ])
    expect(skipped).toEqual([{ line: 6, reason: 'date' }])
  })

  it('виправлена відповідність: користувач вибирає іншу колонку дати', () => {
    const { rows, mapping } = readAll(REVOLUT_LIKE)
    const { lines, skipped } = readStatement(rows, { ...mapping, date: 2 }, decimals)
    expect(lines.map((line) => line.date)).toEqual(['2026-11-03', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'])
    expect(lines[4]).toMatchObject({ line: 6, kind: 'expense', amount: 2390, description: 'Imaginary Bistro, Budapest' })
    expect(skipped).toEqual([])
  })

  it('табуляція: день попереду й 1.234,56', () => {
    const { lines } = readAll(TAB_EUROPEAN)
    expect(lines.map((line) => [line.date, line.kind, line.amount, line.currency, line.description])).toEqual([
      ['2026-11-05', 'expense', 1240, 'EUR', 'Sample Bakery · card 0000'],
      ['2026-11-17', 'expense', 123456, 'EUR', 'Example Landlord · rent november'],
      ['2026-11-28', 'income', 285000, 'EUR', 'Invented Employer · salary'],
    ])
  })

  it('без заголовка: перший рядок файлу — уже запис', () => {
    const { lines, skipped } = readAll(NO_HEADER)
    expect(lines.map((line) => [line.line, line.date, line.kind, line.amount, line.description])).toEqual([
      [1, '2026-11-03', 'expense', 4590, 'PELDA ABC ARUHAZ · VASARLAS KARTYAVAL'],
      [2, '2026-11-05', 'expense', 12990, 'MINTA BENZINKUT · VASARLAS KARTYAVAL'],
      [3, '2026-11-10', 'income', 350000, 'KITALALT MUNKALTATO KFT · MUNKABER'],
      [4, '2026-11-12', 'expense', 150000, 'MINTA BERBEADO · LAKBER NOVEMBER'],
    ])
    expect(skipped).toEqual([])
  })

  it('причини пропуску: закороткий рядок, дата, сума, нуль', () => {
    const rows = [
      ['Dátum', 'Közlemény', 'Összeg'],
      ['2026.11.03.', 'Minta bolt', '-4 590'],
      ['2026.11.04.', 'Csak megjegyzés'],
      ['hamarosan', 'Függő tétel', '-1 000'],
      ['2026.11.05.', 'Hibás összeg', 'n/a'],
      ['2026.11.06.', 'Nulla', '0'],
      ['2026.11.07.', 'Üres összeg', ''],
      ['2026.02.30.', 'Nincs ilyen nap', '-500'],
    ]
    const { lines, skipped } = readStatement(rows, mappingOf({ headerRows: 1, amount: 2, description: [1] }), decimals)
    expect(lines.map((line) => line.line)).toEqual([2])
    expect(skipped).toEqual([
      { line: 3, reason: 'short' },
      { line: 4, reason: 'date' },
      { line: 5, reason: 'amount' },
      { line: 6, reason: 'zero' },
      { line: 7, reason: 'amount' },
      { line: 8, reason: 'date' },
    ])
  })

  it('кількість знаків після коми — за валютою рядка', () => {
    const rows = [
      ['2026-11-03', '-1 500', 'HUF'],
      ['2026-11-04', '-12,50', 'eur'],
      ['2026-11-05', '-12,50', 'HUF'],
      ['2026-11-06', '-7,4', ''],
      ['2026-11-07', '100', 'Ft'],
      ['2026-11-08', '25'],
    ]
    const { lines } = readStatement(rows, mappingOf({ currency: 2 }), decimals)
    expect(lines.map((line) => [line.amount, line.currency])).toEqual([
      [1500, 'HUF'],
      [1250, 'EUR'],
      [13, 'HUF'],
      // Без коду валюти — валюта виписки, тут форинт.
      [7, null],
      [100, null],
      [25, null],
    ])
  })

  it('дві колонки: знак не важить, заповнені обидві — береться різниця', () => {
    const rows = [
      ['2026-11-03', '4 590', ''],
      ['2026-11-04', '-4 590', ''],
      ['2026-11-05', '', '350 000'],
      ['2026-11-06', '0', '1 200'],
      ['2026-11-07', '500', '200'],
      ['2026-11-08', '', ''],
      ['2026-11-09', '0', '0'],
      ['2026-11-10', 'x', '100'],
      ['2026-11-11', '700'],
      ['2026-11-12'],
    ]
    const { lines, skipped } = readStatement(rows, mappingOf({ amount: null, debit: 1, credit: 2 }), decimals)
    expect(lines.map((line) => [line.line, line.kind, line.amount])).toEqual([
      [1, 'expense', 4590],
      [2, 'expense', 4590],
      [3, 'income', 350000],
      [4, 'income', 1200],
      [5, 'expense', 300],
      [9, 'expense', 700],
    ])
    expect(skipped).toEqual([
      { line: 6, reason: 'amount' },
      { line: 7, reason: 'zero' },
      { line: 8, reason: 'amount' },
      { line: 10, reason: 'short' },
    ])
  })

  it('лише колонка витрат або лише колонка надходжень', () => {
    const rows = [['2026-11-03', '4 590'], ['2026-11-04', '']]
    expect(readStatement(rows, mappingOf({ amount: null, debit: 1 }), decimals)).toEqual({
      lines: [{ line: 1, date: '2026-11-03', kind: 'expense', amount: 4590, currency: null, description: '' }],
      skipped: [{ line: 2, reason: 'amount' }],
    })
    expect(readStatement(rows, mappingOf({ amount: null, credit: 1 }), decimals).lines[0]).toMatchObject({ kind: 'income', amount: 4590 })
  })

  it('опис: без порожніх клітинок і повторів, переноси рядків стають пробілами', () => {
    const rows = [['2026-11-03', '-100', 'MINTA BOLT', '', 'Minta Bolt', 'első sor\n  második sor', 'Budapest']]
    const { lines } = readStatement(rows, mappingOf({ description: [2, 3, 4, 5, 9] }), decimals)
    expect(lines[0]!.description).toBe('MINTA BOLT · első sor második sor')
    expect(readStatement(rows, mappingOf({ description: [6, 2] }), decimals).lines[0]!.description).toBe('Budapest · MINTA BOLT')
    expect(readStatement(rows, mappingOf({}), decimals).lines[0]!.description).toBe('')
  })

  it('опис не довший за 500 знаків, а емодзі на межі не розрізається', () => {
    const long = readStatement([['2026-11-03', '-100', 'x'.repeat(400), 'y'.repeat(400)]], mappingOf({ description: [2, 3] }), decimals)
    expect(long.lines[0]!.description).toHaveLength(500)
    expect(long.lines[0]!.description.endsWith('y')).toBe(true)
    const smile = String.fromCodePoint(0x1f600)
    const edge = readStatement([['2026-11-03', '-100', 'x'.repeat(499) + smile + 'z']], mappingOf({ description: [2] }), decimals)
    expect(edge.lines[0]!.description).toBe('x'.repeat(499))
  })

  it('формат дати з відповідності: той самий текст читається по-різному', () => {
    const rows = [['05/11/2026', '-100'], ['17/11/2026', '-200']]
    const european = readStatement(rows, mappingOf({ dateFormat: 'dmy' }), decimals)
    expect(european.lines.map((line) => line.date)).toEqual(['2026-11-05', '2026-11-17'])
    const american = readStatement(rows, mappingOf({ dateFormat: 'mdy' }), decimals)
    expect(american.lines.map((line) => line.date)).toEqual(['2026-05-11'])
    expect(american.skipped).toEqual([{ line: 2, reason: 'date' }])
  })
})

describe('можливі дублі', () => {
  const lines: StatementLine[] = [
    { line: 2, date: '2026-11-03', kind: 'expense', amount: 4590, currency: null, description: 'MINTA BOLT' },
    { line: 3, date: '2026-11-03', kind: 'expense', amount: 4590, currency: null, description: 'MINTA BOLT' },
    { line: 4, date: '2026-11-04', kind: 'expense', amount: 1250, currency: 'EUR', description: 'Sample Coffee House' },
    { line: 5, date: '2026-11-10', kind: 'income', amount: 350000, currency: 'HUF', description: 'Munkabér' },
  ]

  const found = (...args: Parameters<typeof findStatementDuplicates>) => [...findStatementDuplicates(...args)].sort(([a], [b]) => a - b)

  it('той самий день, вид, сума й валюта', () => {
    const existing = [tx({ date: '2026-11-10', kind: 'income', amount: 350000 }), tx({ date: '2026-11-04', amount: 1250, currency: 'EUR' })]
    expect(found(lines, existing, 'HUF')).toEqual([
      [4, '2026-11-04'],
      [5, '2026-11-10'],
    ])
  })

  it('один наявний запис покриває лише один рядок', () => {
    const purchase = () => tx({ date: '2026-11-03', amount: 4590 })
    expect(found(lines, [purchase()], 'HUF')).toEqual([[2, '2026-11-03']])
    expect(found(lines, [purchase(), purchase()], 'HUF')).toEqual([
      [2, '2026-11-03'],
      [3, '2026-11-03'],
    ])
    expect(found(lines, [purchase(), purchase(), purchase()], 'HUF')).toHaveLength(2)
  })

  it('рядок без валюти порівнюється в базовій валюті', () => {
    const forints = [tx({ date: '2026-11-03', amount: 4590, currency: 'HUF' })]
    expect(found(lines, forints, 'HUF')).toEqual([[2, '2026-11-03']])
    expect(found(lines, forints, 'EUR')).toEqual([])
  })

  it('інший вид, сума чи валюта — не дубль; видалені записи не рахуються', () => {
    const existing = [
      tx({ date: '2026-11-03', amount: 4590, kind: 'income' }),
      tx({ date: '2026-11-03', amount: 4591 }),
      tx({ date: '2026-11-04', amount: 1250, currency: 'HUF' }),
      tx({ date: '2026-11-10', kind: 'income', amount: 350000, deleted: true }),
    ]
    expect(found(lines, existing, 'HUF')).toEqual([])
    expect(found([], existing, 'HUF')).toEqual([])
    expect(found(lines, [], 'HUF')).toEqual([])
  })

  it('запис, внесений за день-три до дати з виписки чи після неї, теж схожий', () => {
    const salary = lines.slice(3)
    expect(found(salary, [tx({ date: '2026-11-07', kind: 'income', amount: 350000 })], 'HUF')).toEqual([[5, '2026-11-07']])
    expect(found(salary, [tx({ date: '2026-11-13', kind: 'income', amount: 350000 })], 'HUF')).toEqual([[5, '2026-11-13']])
    expect(found(salary, [tx({ date: '2026-11-06', kind: 'income', amount: 350000 })], 'HUF')).toEqual([])
    expect(found(salary, [tx({ date: '2026-11-14', kind: 'income', amount: 350000 })], 'HUF')).toEqual([])
    // Межу можна задати; нуль лишає тільки збіги день у день.
    expect(found(salary, [tx({ date: '2026-11-14', kind: 'income', amount: 350000 })], 'HUF', 4)).toEqual([[5, '2026-11-14']])
    expect(found(salary, [tx({ date: '2026-11-09', kind: 'income', amount: 350000 })], 'HUF', 0)).toEqual([])
  })

  it('збіг день у день забирає запис раніше, ніж сусідній рядок', () => {
    const coffee: StatementLine[] = [
      { line: 2, date: '2026-11-02', kind: 'expense', amount: 890, currency: null, description: 'KAVE' },
      { line: 3, date: '2026-11-03', kind: 'expense', amount: 890, currency: null, description: 'KAVE' },
      { line: 4, date: '2026-11-04', kind: 'expense', amount: 890, currency: null, description: 'KAVE' },
    ]
    // Внесено каву третього й четвертого: другого числа запису немає, і позичати чужий рядок не можна.
    const existing = [tx({ date: '2026-11-03', amount: 890 }), tx({ date: '2026-11-04', amount: 890 })]
    expect(found(coffee, existing, 'HUF')).toEqual([
      [3, '2026-11-03'],
      [4, '2026-11-04'],
    ])
    // Запис від першого числа день у день не збігається ні з чим: він дістається найближчому вільному рядку.
    expect(found(coffee, [...existing, tx({ date: '2026-11-01', amount: 890 })], 'HUF')).toEqual([
      [2, '2026-11-01'],
      [3, '2026-11-03'],
      [4, '2026-11-04'],
    ])
  })

  it('із кількох близьких записів береться найближчий, а за рівної відстані — раніший', () => {
    const one: StatementLine[] = [{ line: 2, date: '2026-11-10', kind: 'expense', amount: 5000, currency: null, description: 'BOLT' }]
    expect(found(one, [tx({ date: '2026-11-13', amount: 5000 }), tx({ date: '2026-11-09', amount: 5000 })], 'HUF')).toEqual([[2, '2026-11-09']])
    expect(found(one, [tx({ date: '2026-11-12', amount: 5000 }), tx({ date: '2026-11-08', amount: 5000 })], 'HUF')).toEqual([[2, '2026-11-08']])
  })
})

describe('підпис опису', () => {
  it('значущі слова за абеткою: без цифр, регістру, діакритики й службових слів', () => {
    expect(descriptionKey('MINTA ÉLELMISZER KFT · Kártyás vásárlás 2026.11.02 **** 0000')).toBe('elelmiszer minta')
    expect(descriptionKey('Minta Élelmiszer Kft. · kártyás vásárlás 2026.12.07 **** 1111')).toBe('elelmiszer minta')
    // Літери з надрядковими знаками зводяться до основи: «ї» стає «і», як «é» стає «e».
    expect(descriptionKey('Зразкова крамниця, Київ · оплата карткою')).toBe('зразкова киів крамниця')
  })

  it('порожній, коли значущих слів немає', () => {
    expect(descriptionKey('')).toBe('')
    expect(descriptionKey('Kártyás vásárlás 2026.11.02 **** 0000')).toBe('')
  })
})

describe('підказка типу', () => {
  const note = (text: string, categoryId: string, over: Parameters<typeof tx>[0] = {}) => tx({ note: text, categoryId, ...over })

  it('назва крамниці з примітки знаходиться в описі з виписки', () => {
    const history = [note('Minta market', 'groceries'), note('бензин', 'fuel'), note('Példa gyógyszertár', 'health')]
    const fromStatement = 'MINTA MARKET 0123 BUDAPEST · Kártyás vásárlás 2026.11.02 **** 0000'
    expect(suggestStatementCategory(fromStatement, 'expense', history)).toBe('groceries')
    expect(suggestStatementCategory('Бензин 95', 'expense', history)).toBe('fuel')
  })

  it('регістр і діакритика не важать', () => {
    const history = [note('Példa gyógyszertár', 'health'), note('ŐRSÉGI FŰSZERBOLT', 'groceries')]
    expect(suggestStatementCategory('PELDA GYOGYSZERTAR', 'expense', history)).toBe('health')
    expect(suggestStatementCategory('orsegi fuszerbolt', 'expense', history)).toBe('groceries')
  })

  it('цифри, дати, коди карток і розділові знаки не заважають', () => {
    const history = [note('Kitalált Bérbeadó, lakbér 2026/10', 'rent')]
    expect(suggestStatementCategory('KITALALT BERBEADO *** LAKBER 2026.11 REF000111 **** 0000', 'expense', history)).toBe('rent')
  })

  it('довша примітка з назвою крамниці теж схожа', () => {
    const history = [note('Minta market продукти на тиждень', 'groceries')]
    expect(suggestStatementCategory('MINTA MARKET 0123', 'expense', history)).toBe('groceries')
  })

  it('береться тип, що найчастіше трапляється серед найсхожіших', () => {
    const history = [
      note('Minta market', 'household'),
      note('Minta market', 'groceries'),
      note('Minta market', 'groceries'),
      note('minta MARKET', 'groceries'),
    ]
    expect(suggestStatementCategory('MINTA MARKET 0123 BUDAPEST', 'expense', history)).toBe('groceries')
  })

  it('схожіший запис важить більше за частіший', () => {
    const history = [
      note('Minta kút benzin', 'fuel'),
      note('Minta kút kávé', 'cafe'),
      note('Minta kút kávé', 'cafe'),
      note('Minta kút kávé', 'cafe'),
    ]
    expect(suggestStatementCategory('MINTA KUT BENZIN', 'expense', history)).toBe('fuel')
    expect(suggestStatementCategory('MINTA KUT KAVE', 'expense', history)).toBe('cafe')
  })

  it('за рівної кількості голосів перемагає тип зі схожішими записами', () => {
    // «Budapest» є в записах майже всіх типів і важить мало, тож обидва записи про «Minta market» — серед найсхожіших.
    const others = ['Alfa', 'Beta', 'Gamma', 'Delta', 'Epszilon', 'Zeta'].map((shop, i) => note(`${shop} Budapest`, `category-${i}`))
    const history = [note('Minta market Budapest', 'household'), note('Minta market', 'groceries'), ...others]
    expect(suggestStatementCategory('MINTA MARKET', 'expense', history)).toBe('groceries')
    expect(suggestStatementCategory('MINTA MARKET', 'expense', [...history].reverse())).toBe('groceries')
    // А точніший збіг на боці іншого типу повертає перевагу йому.
    expect(suggestStatementCategory('MINTA MARKET BUDAPEST', 'expense', history)).toBe('household')
  })

  it('голос — це запис, а не слово: примітка з кількома спільними словами рахується раз', () => {
    // «Market» є в записах майже всіх типів і важить мало, тож записи із самим «Minta» теж серед найсхожіших — і їх більше.
    const others = ['Alfa', 'Beta', 'Gamma', 'Delta', 'Epszilon'].map((shop, i) => note(`${shop} market`, `category-${i}`))
    const history = [note('Minta market', 'household'), note('Minta', 'groceries'), note('Minta', 'groceries'), ...others]
    expect(suggestStatementCategory('MINTA MARKET', 'expense', history)).toBe('groceries')
  })

  it('серед найсхожіших частіший тип перемагає, навіть коли записи іншого типу трохи схожіші', () => {
    // «Market» є в записах половини типів і важить учетверо менше за «Minta», тож записи із самим «Minta» ще серед
    // найсхожіших: їхня схожість — 0,9 проти 1 у точних. Шість голосів проти п'яти, хоча сума схожості в п'яти точних більша.
    const letter = (i: number) => String.fromCharCode(97 + i)
    const markets = Array.from({ length: 17 }, (_, i) => note(`Bolt${letter(i)} market`, `market-${i}`))
    const rest = Array.from({ length: 15 }, (_, i) => note(`Egyeb${letter(i)}`, `rest-${i}`))
    const often = Array.from({ length: 6 }, () => note('Minta', 'often'))
    const exact = Array.from({ length: 5 }, () => note('Minta market', 'exact'))
    expect(suggestStatementCategory('MINTA MARKET', 'expense', [...exact, ...often, ...markets, ...rest])).toBe('often')
  })

  it('за рівної кількості голосів складається схожість усіх записів типу, а не лише першого', () => {
    const others = ['Alfa', 'Beta', 'Gamma', 'Delta', 'Epszilon'].map((shop, i) => note(`${shop} market`, `category-${i}`))
    const household = [note('Minta market', 'household'), note('Minta', 'household')]
    const groceries = [note('Minta market', 'groceries'), note('Minta market', 'groceries')]
    expect(suggestStatementCategory('MINTA MARKET', 'expense', [...household, ...groceries, ...others])).toBe('groceries')
  })

  it('за повної рівності перемагає тип запису, що стоїть в історії раніше', () => {
    const history = [note('Beta', 'first'), note('Alfa', 'second'), note('Beta', 'second'), note('Alfa', 'first')]
    expect(suggestStatementCategory('ALFA BETA', 'expense', history)).toBe('first')
    expect(suggestStatementCategory('BETA ALFA', 'expense', history)).toBe('first')
  })

  it('вид запису враховується', () => {
    const history = [note('Minta Kft munkabér', 'salary', { kind: 'income' }), note('Minta Kft bolt', 'groceries')]
    expect(suggestStatementCategory('MINTA KFT', 'income', history)).toBe('salary')
    expect(suggestStatementCategory('MINTA KFT', 'expense', history)).toBe('groceries')
    expect(suggestStatementCategory('MINTA KFT', 'income', [history[1]!])).toBeNull()
  })

  it('видалені записи не підказують', () => {
    const history = [note('Minta market', 'groceries', { deleted: true })]
    expect(suggestStatementCategory('MINTA MARKET', 'expense', history)).toBeNull()
  })

  it('нічого схожого — null', () => {
    const history = [note('Minta market', 'groceries'), note('', 'other'), note('2026/10', 'other')]
    expect(suggestStatementCategory('ISMERETLEN BOLT', 'expense', history)).toBeNull()
    expect(suggestStatementCategory('', 'expense', history)).toBeNull()
    expect(suggestStatementCategory('2026.11.02 **** 0000', 'expense', history)).toBeNull()
    expect(suggestStatementCategory('MINTA MARKET', 'expense', [])).toBeNull()
    // Окремі літери — не слова.
    expect(suggestStatementCategory('T J', 'expense', [note('T J', 'other')])).toBeNull()
  })

  it('службові слова виписки самі не підказують', () => {
    const history = [note('Minta market · Kártyás vásárlás', 'groceries')]
    expect(suggestStatementCategory('PELDA PATIKA · Kártyás vásárlás 2026.11.04 **** 0000', 'expense', history)).toBeNull()
  })

  it('слово, що є в записах майже всіх типів, важить мало', () => {
    const shops = ['Alfa', 'Beta', 'Gamma', 'Delta', 'Epszilon', 'Zeta', 'Eta', 'Teta']
    const history = shops.map((shop, i) => note(`${shop} bolt Budapest`, `category-${i}`))
    expect(suggestStatementCategory('UJ HELY BUDAPEST', 'expense', history)).toBeNull()
    expect(suggestStatementCategory('GAMMA BUDAPEST', 'expense', history)).toBe('category-2')
  })

  it('нова крамниця зі спільним словом у назві чужого типу не дістає', () => {
    const history = [
      note('PÉLDA GYÓGYSZERTÁR · Kártyás vásárlás 2026.11.04 **** 0000', 'health'),
      note('MINTA ÉLELMISZER KFT · Kártyás vásárlás 2026.11.02 **** 0000', 'groceries'),
      note('MINTA ÉLELMISZER KFT · Kártyás vásárlás 2026.11.16 **** 0000', 'groceries'),
      note('Kitalált Bérbeadó · Lakbér november', 'rent'),
    ]
    // Одне спільне слово з двох чи трьох — це ще не та сама крамниця.
    expect(suggestStatementCategory('ÚJ PÉLDA KÖNYVESBOLT · Kártyás vásárlás 2026.12.02 **** 0000', 'expense', history)).toBeNull()
    expect(suggestStatementCategory('PÉLDA KÖNYVESBOLT', 'expense', history)).toBeNull()
    expect(suggestStatementCategory('MINTA KÁVÉZÓ', 'expense', history)).toBeNull()
    expect(suggestStatementCategory('MINTA BOLT 0123, Budapest', 'expense', history)).toBeNull()
    // А знайома крамниця з іншою датою й номером картки впізнається.
    expect(suggestStatementCategory('MINTA ÉLELMISZER KFT · Kártyás vásárlás 2026.11.30 **** 0000', 'expense', history)).toBe('groceries')
    expect(suggestStatementCategory('PÉLDA GYÓGYSZERTÁR · Kártyás vásárlás 2026.12.01 **** 0000', 'expense', history)).toBe('health')
  })

  it('улюблена крамниця впізнається, хоч би скільки її записів було, і в іншому місті теж', () => {
    // Слова крамниці є в більшості приміток, але всі ці записи одного типу: вони важать найбільше.
    const market = Array.from({ length: 30 }, () => note('MINTA MARKET BUDAPEST', 'groceries'))
    const others = ['Alfa', 'Beta', 'Gamma', 'Delta'].map((shop, i) => note(`${shop} Budapest`, `category-${i}`))
    const history = [...market, ...others]
    expect(suggestStatementCategory('MINTA MARKET GYOR', 'expense', history)).toBe('groceries')
    expect(suggestStatementCategory('MINTA MARKET', 'expense', history)).toBe('groceries')
    // Саме місто нічого не підказує: воно є в записах усіх типів.
    expect(suggestStatementCategory('UJ HELY BUDAPEST', 'expense', history)).toBeNull()
  })

  it('нові записи в тому самому масиві історії враховуються', () => {
    const history = [note('Minta market', 'groceries')]
    expect(suggestStatementCategory('PELDA PATIKA', 'expense', history)).toBeNull()
    history.push(note('Példa patika', 'health'))
    expect(suggestStatementCategory('PELDA PATIKA', 'expense', history)).toBe('health')
  })
})

describe('від файлу до записів', () => {
  it('байти → текст → рядки → відповідність → записи → дублі й підказки', () => {
    const { text } = decodeStatement(windows1250(HU_SIGNED))
    const { rows } = parseDelimited(text)
    const mapping = guessMapping(rows)!
    const { lines } = readStatement(rows, mapping, decimals)
    const existing = [
      tx({ date: '2026-11-05', amount: 4590, note: 'Példa gyógyszertár', categoryId: 'health' }),
      tx({ date: '2026-10-10', kind: 'income', amount: 450000, note: 'Minta Munkáltató munkabér', categoryId: 'salary' }),
      tx({ date: '2026-10-12', amount: 185000, note: 'Kitalált Bérbeadó lakbér', categoryId: 'rent' }),
    ]
    expect([...findStatementDuplicates(lines, existing, 'HUF')]).toEqual([[7, '2026-11-05']])
    const suggested = lines.map((line) => suggestStatementCategory(line.description, line.kind, existing))
    expect(suggested).toEqual([null, 'health', 'salary', 'rent', null])
  })
})
