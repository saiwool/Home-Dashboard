import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseGroceryText, partitionNewGroceryItems } from './groceryCategories.js'
import {
  nameForLinkOnly,
  normalizeProductUrl,
  productLinkDomain,
  productUrlError,
  splitItemLink,
} from './productLinks.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const AMAZON = 'https://www.amazon.com/Amazon-Basics-Paper-Towels/dp/B08N5WRWNW/ref=sr_1_1?keywords=paper+towels&qid=123&sr=8-1&th=1&psc=1&tag=household-20'
const CANONICAL = 'https://www.amazon.com/dp/B08N5WRWNW'

test('keeps an Amazon product as /dp/ASIN and drops tracking', () => {
  assert.equal(normalizeProductUrl(`  ${AMAZON}  `), CANONICAL)
  assert.equal(
    normalizeProductUrl('https://www.amazon.com/gp/product/B08N5WRWNW?tag=mytag-20&psc=1'),
    CANONICAL,
  )
  assert.equal(
    normalizeProductUrl('https://smile.amazon.com/dp/B08N5WRWNW?ref_=sxts'),
    CANONICAL,
  )
  assert.equal(
    normalizeProductUrl('https://www.amazon.co.uk/dp/B08N5WRWNW?tag=x'),
    'https://www.amazon.co.uk/dp/B08N5WRWNW',
  )
  assert.equal(productLinkDomain(CANONICAL), 'amazon.com')
  assert.equal(productLinkDomain('https://www.amazon.co.uk/dp/B08N5WRWNW'), 'amazon.co.uk')
})

test('leaves a non-Amazon link intact and rejects anything else', () => {
  const target = 'https://www.target.com/p/milk/-/A-123?clkid=abc'
  assert.equal(normalizeProductUrl(target), target)
  assert.equal(normalizeProductUrl('www.amazon.com/dp/B08N5WRWNW'), CANONICAL)
  assert.equal(normalizeProductUrl(''), null)
  assert.equal(normalizeProductUrl('   '), null)
  assert.equal(normalizeProductUrl('javascript:alert(1)'), null)
  assert.equal(normalizeProductUrl('ftp://example.com/a'), null)
  assert.equal(normalizeProductUrl('http://'), null)
  assert.equal(normalizeProductUrl('milk'), null)
  assert.equal(normalizeProductUrl('https://user:pass@example.com/item'), null)
  assert.equal(productUrlError(''), '')
  assert.equal(productUrlError('not a link'), 'Use a full link that starts with http:// or https://.')
  assert.equal(productUrlError(AMAZON), '')
})

test('a grocery line keeps the words for the aisle and hides the address', () => {
  const parsed = parseGroceryText(`paper towels ${AMAZON}\nmilk\n${AMAZON}`)
  assert.deepEqual(parsed.map((item) => `${item.name} | ${item.category} | ${item.url || ''}`), [
    `Paper Towels | Household & Cleaning | ${CANONICAL}`,
    'Milk | Dairy & Eggs | ',
    `Amazon item | Other | ${CANONICAL}`,
  ])
  assert.equal(parsed.some((item) => /https?:\/\//.test(item.name)), false)
  assert.equal(nameForLinkOnly('https://www.target.com/p/soap'), 'Target item')
})

test('a link in the item name is stored separately', () => {
  assert.deepEqual(splitItemLink(`Paper towels ${AMAZON}`, ''), {
    name: 'Paper towels',
    url: CANONICAL,
  })
  assert.deepEqual(splitItemLink(AMAZON, ''), {
    name: 'Amazon item',
    url: CANONICAL,
  })
  assert.deepEqual(splitItemLink('Milk', 'https://www.target.com/p/milk'), {
    name: 'Milk',
    url: 'https://www.target.com/p/milk',
  })
})

test('two link-only lines with different addresses both stay', () => {
  const other = 'https://www.amazon.com/dp/B000000000'
  const parsed = parseGroceryText(`${CANONICAL}\n${other}`)
  const { fresh, skipped } = partitionNewGroceryItems(parsed, [])
  assert.equal(skipped.length, 0)
  assert.deepEqual(fresh.map((item) => item.url), [CANONICAL, other])
})

test('migration adds an optional http(s) url without deleting items', () => {
  const sql = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261207_shopping_item_links.sql'),
    'utf8',
  )
  const schema = fs.readFileSync(path.join(root, 'supabase/schema.sql'), 'utf8')
  assert.match(sql, /add column if not exists url text/)
  assert.match(sql, /shopping_items_url_check/)
  assert.match(sql, /https\?:\/\//)
  assert.doesNotMatch(sql, /drop table/i)
  assert.doesNotMatch(sql, /delete from/i)
  assert.doesNotMatch(sql, /truncate/i)
  assert.match(schema, /shopping_items_url_check/)
  assert.match(schema, /\n  url text,/)
})
