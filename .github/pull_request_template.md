## What changes

<!-- One or two sentences: what a user of the wallet, or a reader of the code, will see differently. -->

## How it is checked

<!-- The test, vector or independent implementation that would have caught a mistake here. -->

## Checklist

- [ ] `npm run typecheck`, `npm test` and `npm run build`
- [ ] `npm run e2e` (or the CI browser job) for anything a user touches
- [ ] `npm run figures` if the README figures or numbers changed
- [ ] No request to any host other than a configured node (the guard tests still pass)
- [ ] No seed phrase or private key other than a published test vector appears anywhere in this PR
