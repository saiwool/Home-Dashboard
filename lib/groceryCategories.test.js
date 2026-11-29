import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  GROCERY_CATEGORIES,
  categorizeGrocery,
  groceryBasePhraseCount,
  groceryNameKey,
  groceryPhraseEntries,
  groupByCategory,
  parseGroceryText,
  partitionNewGroceryItems,
} from './groceryCategories.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

function names(text) {
  return parseGroceryText(text).map((item) => item.name)
}

function named(text) {
  return parseGroceryText(text).map((item) => `${item.name} | ${item.category}`)
}

test('dictionary covers several hundred grocery phrases and every aisle', () => {
  assert.ok(groceryBasePhraseCount() >= 300)
  const categories = new Set(groceryPhraseEntries().map(([, category]) => category))
  for (const category of GROCERY_CATEGORIES) {
    if (category === 'Other') continue
    assert.ok(categories.has(category), category)
  }
  assert.equal(GROCERY_CATEGORIES.at(-1), 'Other')
  assert.equal(GROCERY_CATEGORIES[0], 'Produce')
})

test('parses a dictated list and keeps quantities in the item text', () => {
  assert.deepEqual(names('milk eggs and bread, two pounds of chicken'), [
    'Milk',
    'Eggs',
    'Bread',
    '2 lbs Chicken',
  ])
  assert.deepEqual(names('milk eggs and bread two pounds of chicken'), [
    'Milk',
    'Eggs',
    'Bread',
    '2 lbs Chicken',
  ])
  assert.deepEqual(named('milk eggs and bread, two pounds of chicken'), [
    'Milk | Dairy & Eggs',
    'Eggs | Dairy & Eggs',
    'Bread | Bakery & Bread',
    '2 lbs Chicken | Meat & Seafood',
  ])
})

test('keeps dictionary phrases together without punctuation', () => {
  assert.deepEqual(named('peanut butter green onions ice cream'), [
    'Peanut Butter | Pantry',
    'Green Onions | Produce',
    'Ice Cream | Frozen',
  ])
  assert.deepEqual(names('peanut butter, green onions, ice cream'), [
    'Peanut Butter',
    'Green Onions',
    'Ice Cream',
  ])
  assert.deepEqual(names('mac and cheese'), ['Mac and Cheese'])
  assert.deepEqual(names('salt and pepper'), ['Salt and Pepper'])
  assert.equal(categorizeGrocery('mac and cheese'), 'Pantry')
})

test('splits the word and when it separates items', () => {
  assert.deepEqual(names('bread and butter'), ['Bread', 'Butter'])
  assert.deepEqual(names('peanut butter and jelly'), ['Peanut Butter', 'Jelly'])
  assert.deepEqual(names('milk, eggs; bread'), ['Milk', 'Eggs', 'Bread'])
})

test('trims, capitalizes, dedupes, and drops empty pieces', () => {
  assert.deepEqual(names('  Milk\nmilk\nEGGS  '), ['Milk', 'Eggs'])
  assert.deepEqual(names('and and , ;'), [])
  assert.deepEqual(names(''), [])
  assert.deepEqual(names('- milk\n- eggs\n1. bread'), ['Milk', 'Eggs', 'Bread'])
  assert.equal(groceryNameKey('  2 lbs   Chicken '), '2 lbs chicken')
})

test('reads simple quantities and keeps the item', () => {
  assert.deepEqual(names('a dozen eggs'), ['1 dozen Eggs'])
  assert.deepEqual(names('half gallon of milk'), ['1/2 gal Milk'])
  assert.deepEqual(names('3 green onions'), ['3 Green Onions'])
  assert.deepEqual(names('a gallon of milk'), ['1 gal Milk'])
  assert.deepEqual(names('2 lbs chicken breast'), ['2 lbs Chicken Breast'])
  assert.deepEqual(names('box of cereal'), ['1 box Cereal'])
  assert.deepEqual(names('can opener'), ['Can Opener'])
  assert.equal(categorizeGrocery('2 lbs chicken breast'), 'Meat & Seafood')
})

test('categories prefer the specific phrase, including plurals', () => {
  assert.equal(categorizeGrocery('tomatoes'), 'Produce')
  assert.equal(categorizeGrocery('strawberries'), 'Produce')
  assert.equal(categorizeGrocery('organic bananas'), 'Produce')
  assert.equal(categorizeGrocery('frozen peas'), 'Frozen')
  assert.equal(categorizeGrocery('peas'), 'Produce')
  assert.equal(categorizeGrocery('chicken broth'), 'Pantry')
  assert.equal(categorizeGrocery('chicken breast'), 'Meat & Seafood')
  assert.equal(categorizeGrocery('hot dogs'), 'Meat & Seafood')
  assert.equal(categorizeGrocery('hot dog buns'), 'Bakery & Bread')
  assert.equal(categorizeGrocery('dog food'), 'Pet')
  assert.equal(categorizeGrocery('baby wipes'), 'Baby')
  assert.equal(categorizeGrocery('baby carrots'), 'Produce')
  assert.equal(categorizeGrocery('paper towels'), 'Household & Cleaning')
  assert.equal(categorizeGrocery('shampoo'), 'Personal Care & Health')
  assert.equal(categorizeGrocery('apple juice'), 'Beverages')
  assert.equal(categorizeGrocery('apples'), 'Produce')
  assert.equal(categorizeGrocery('coconut milk'), 'Pantry')
  assert.equal(categorizeGrocery('almond milk'), 'Dairy & Eggs')
  assert.equal(categorizeGrocery('chocolate milk'), 'Dairy & Eggs')
  assert.equal(categorizeGrocery('milk chocolate'), 'Snacks')
  assert.equal(categorizeGrocery('canned tuna'), 'Pantry')
  assert.equal(categorizeGrocery('tuna'), 'Meat & Seafood')
  assert.equal(categorizeGrocery('half and half'), 'Dairy & Eggs')
  assert.equal(categorizeGrocery('2% milk'), 'Dairy & Eggs')
  assert.equal(categorizeGrocery('can opener'), 'Household & Cleaning')
  assert.equal(categorizeGrocery('peppers'), 'Produce')
  assert.equal(categorizeGrocery('pepper'), 'Pantry')
  assert.equal(categorizeGrocery('lefse'), 'Other')
  assert.equal(categorizeGrocery(''), 'Other')
})

test('groups items in store-walk order and skips aisles with nothing', () => {
  const groups = groupByCategory([
    { name: 'Soap', category: 'Personal Care & Health' },
    { name: 'Milk', category: 'Dairy & Eggs' },
    { name: 'Lefse', category: 'Nope' },
    { name: 'Apples', category: 'Produce' },
  ])
  assert.deepEqual(groups.map((group) => group.category), [
    'Produce',
    'Dairy & Eggs',
    'Personal Care & Health',
    'Other',
  ])
})

test('an unchecked item with the same name blocks a duplicate', () => {
  const parsed = parseGroceryText('milk, eggs, bread')
  const { fresh, skipped } = partitionNewGroceryItems(parsed, [
    { name: 'Milk', checked: false },
    { name: 'Bread', checked: true },
  ])
  assert.deepEqual(fresh.map((item) => item.name), ['Eggs', 'Bread'])
  assert.deepEqual(skipped.map((item) => item.name), ['Milk'])
})

test('migration backfill lists the dictionary and the aisle check', () => {
  const sql = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261129_shopping_categories.sql'),
    'utf8',
  )
  assert.match(sql, /shopping_items_category_check/)
  assert.match(sql, /add column if not exists category text/)
  for (const category of GROCERY_CATEGORIES) {
    assert.ok(sql.includes(`'${category}'`), category)
  }
  for (const [phrase, category] of groceryPhraseEntries()) {
    const literal = `('${phrase.replaceAll("'", "''")}', '${category}')`
    assert.ok(sql.includes(literal), literal)
  }
})
