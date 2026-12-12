# PlateWatch 1.5.1 dependency review

Baseline commit `45547d119a5f9ceac93a86c8d078372a82a2eb36` on main.

| npm 11.19.1 check | Critical | High | Moderate | Low |
| --- | ---: | ---: | ---: | ---: |
| `npm audit` | 5 | 1 | 9 | 0 |
| `npm audit --omit=dev` | 0 | 0 | 0 | 0 |

npm counts affected package entries, including parents that inherit an advisory.
The underlying advisories apply to cross-spawn, tar, glob, minimatch and terser.
These packages run during development or builds. The audit does not establish
application exploitability or cover native dependencies and application logic.

## Remediation checks

- [ ] Update the Capacitor and Workbox dependency trees and verify the resolved versions with `npm ls cross-spawn tar glob minimatch terser --all`.
- [ ] Repeat both audits after a clean install and document any remaining advisories.
- [ ] Run type checking, tests, the production PWA build and the Android debug build before merging dependency changes.
