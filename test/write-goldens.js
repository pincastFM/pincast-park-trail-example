// `npm run goldens`: runs the conformance suite with the kit's switch on, so it writes the files in
// test/goldens instead of comparing with them. It runs that suite alone, because the setup tests read the
// same files. UPDATE_GOLDENS=1 npm test needs a shell that takes a variable before a command; this doesn't.
process.env.UPDATE_GOLDENS = '1'
const { startVitest } = await import('vitest/node')
const vitest = await startVitest('test', ['test/conformance.test.js'], { watch: false })
await vitest.close()
