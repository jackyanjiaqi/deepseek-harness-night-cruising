/**
 * Verification: the panel's remote page cache expires, so a peer that gained new
 * turns is not masked by a page cached earlier in the same process.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'

const source = fs.readFileSync(new URL('../src/routes.js', import.meta.url), 'utf8')
assert.match(source, /const CACHE_TTL_MS = \d+/, 'the panel cache has a TTL')
assert.match(source, /#fresh\(entry\)[\s\S]{0,200}Date\.now\(\) - entry\.at > CACHE_TTL_MS/, 'freshness compares the entry age')
assert.match(source, /getPage\(key\) \{\s*return this\.#fresh/, 'page reads are freshness-checked')
assert.match(source, /getIndex\(key\) \{\s*return this\.#fresh/, 'index reads are freshness-checked')

// The panel also revalidates a reopened session instead of repainting only the cache.
const client = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
assert.match(client, /void loadTranscript\(selection, 0, true\)/, 'reopening a cached session revalidates it')

console.log('PASS panel page cache expires and a reopened session revalidates')
console.log('ALL PASS')
