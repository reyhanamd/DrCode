## Summary

<!-- Briefly describe what this Pull Request fixes or adds and why. -->

## Problem & Root Cause

<!-- Link any related issue (`Closes #...`) and explain the root cause. -->

## Changes Made

- 
- 

## Type of Change

- [ ] Bug fix (non-breaking change fixing an issue)
- [ ] New feature or scanner/validator rule
- [ ] Security hardening
- [ ] Documentation or screenshot update
- [ ] Refactor or test improvement

## Verification Checklist

Run all checks locally and confirm they pass before requesting review:

- [ ] `npx tsx --test lib/core.test.ts lib/oauth.test.ts` passes
- [ ] `./node_modules/.bin/tsc --noEmit` passes with zero errors
- [ ] `npm run lint` and `./node_modules/.bin/eslint firestore.rules` pass cleanly
- [ ] `npm run build` succeeds
- [ ] Verified rendered behavior in browser (screenshots attached for UI changes)

## Screenshots (if UI changed)

<!-- Attach before/after screenshots here. -->
