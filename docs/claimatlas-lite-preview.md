# ClaimAtlas Lite preview

ClaimAtlas Lite has a pre-release preview at:

- Preview: <https://mf523.github.io/mba-isba2438/>
- Deployment state: <https://mf523.github.io/mba-isba2438/preview.json>
- Workflow: [ClaimAtlas Lite preview](https://github.com/mf523/mba-isba2438/actions/workflows/lite-preview.yml)

This is not the stable release governed by LRR-9. It is the latest daily build of
`main` that passed the Lite static build, artifact/privacy inspection, and browser
tests. A failing build never reaches the deployment step, so the last successful
preview stays online.

## Daily refresh contract

Read `preview.json` with a cache-busting query parameter. Report the preview as
verified only when all of the following are true:

1. The metadata request returns HTTP 200 and valid JSON.
2. `status` is `available`, `edition` is `preview`, `url` is the preview URL, and
   `commit` is a full Git commit SHA.
3. A clean browser can open `url`, see `ClaimAtlas Lite`, the visible
   `Pre-release preview` label, and the privacy promise.

Include the URL, deployed commit, and `builtAt` in the refresh. Otherwise report
one precise reason: metadata request failed, metadata was invalid, the live page
did not return success, or the expected preview label/privacy promise was absent.
Do not ask the reader to diagnose the deployment.
