# Verification and publication

Arithmetic tests run independently of the homepage. The
[browser check](../../source/web/test/layout.browser.mjs) verifies an empty
presentation host above the fixed footer with its original static logo.
Keep optional rendering and playback tests separate from that default.

| Workflow | Trigger and scope | Result |
| --- | --- | --- |
| [Site](site.yml) | Pull requests and pushes to main | Builds the native tools and site, runs tests, checks the empty homepage in Chromium, then uploads `static-site` and `layout-previews`. |
| [Communications](correspondence.yml) | Pull requests and main pushes that touch the service or workflow | Checks syntax, runs synthetic tests and builds the separate service image. |
| [Dashboard](correspondence-dashboard.yml) | Schedule, manual dispatch and owner comments on #6 | Updates the public operations issue from a limited status report. |
| [Writing review](writing-review.yml) | Selected main pushes, schedule, manual dispatch and owner comments on #11 | Updates the unsent writing review issue. |

The issue workflows have write access to issues. Their fixed repository and owner
checks must agree with the [service configuration](../../source/communications/public-repository.mjs).
Changes to a site view require neither issue writes nor mail delivery.

Check the specific commit in [Actions](https://github.com/grwtsk/grwtsk.com/actions).
Use the [test guide](../../source/web/test/README.md) to investigate a failure.
Follow the [web guide](../../source/web/README.md#publish-and-verify) to verify
deployment separately. A build artifact alone establishes only what CI built.
