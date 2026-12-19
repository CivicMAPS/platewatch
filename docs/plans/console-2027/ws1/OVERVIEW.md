# WS1 · CommandMAPS shell, navigation and shared parts

Branch: `claude/console-ws1-commandmaps-shell`

## Summary

Rebuild the PlateWatch console's frame to match the CommandMAPS management dashboard in `CivicMAPS/CivicMaps-preview` (`civicmaps/commandmaps/src`), and reorganise the navigation. Every current console page and feature stays; this workstream changes the frame around them and adds the parts that WS2, WS3 and WS4 build on.

## Reference (CivicMaps-preview, commit e53ec8c)

| Part | Where in CivicMaps-preview |
| --- | --- |
| Header bar, nav, settings icon, user and role, logout, mobile menu | `civicmaps/commandmaps/src/components/AppShell.tsx` |
| Design tokens (Civic Navy `#1B2A4A`, Operations Teal `#1A7A6D`, Patrol Gold `#D4A843`, status colours), type | `civicmaps/design-system/colors_and_type.css`, `README.md` (the profile is authoritative) |
| Side drawer (right, full height, dimmed backdrop, close button) | `civicmaps/commandmaps/src/features/markup/MarkUpPage.tsx` (detail drawer) |
| Type-to-complete dropdown | `civicmaps/commandmaps/src/features/code21/Code21Page.tsx` (combobox near the end of the file) |
| Filter bar | `Code21Page.tsx` (status and search filters) |
| KPI tile | `civicmaps/commandmaps/src/features/dashboard/DashboardPage.tsx` (`Tile`) |
| Click-through kit | `civicmaps/design-system/ui-kits/commandmaps/` |

## What changes

1. **Header** as in CommandMAPS: navy bar, product name in Patrol Gold, primary nav with Lucide-style icons, user name and role, settings icon and Log out on the right, hamburger menu below 768 px.
2. **Navigation, reorganised** (proposal; owner approval required):

   | Nav item | Pages (all current pages kept) |
   | --- | --- |
   | Dashboard | New map dashboard (WS4); today's Live page becomes its operations panel. Stays one click away (officer safety). |
   | Sightings | Sightings (WS2, WS3) |
   | Notices ▾ | Infringements, To post, Review requests, Online payments, Pay portal |
   | Lists ▾ | Lists, Tagged vehicles |
   | Staff ▾ | Roster, Duty, Accounts, Devices |
   | Reports ▾ | 701 / 702, Paid sessions (test), Audit |

   Counts (badges) stay on the items that carry them today. Old tab addresses keep working.
3. **Shared parts** for the later workstreams, each usable on its own: side drawer, filter bar, type-to-complete dropdown, date range with a "Today only" box, pager, KPI tile, map tile (WS3 and WS4).
4. **Design tokens**: move the console from its own colours to the CivicMAPS profile tokens already shipped at `server/console/civicmaps/colors_and_type.css`.

## Out of scope

Page content (WS2 to WS4), any server change except what the map provider needs in the security policy.
