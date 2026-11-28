# Your Dining Bucks Planner design system

Students use this application to project Dining Bucks spending and compare campus dining options. Lead Home with dining resources and a campus venue feature, then place the projection and full-width dining table below. Keep published dining information distinct from sample planning and account data.

## Official TTU references

| Reference | Application convention |
| --- | --- |
| [Hospitality Services](https://www.depts.ttu.edu/hospitality/) | Layered university and service navigation, bold black headings, and restrained use of scarlet |
| [23 at Sneed](https://www.depts.ttu.edu/hospitality/locations/23atsneed.php) | Clear venue and building hierarchy, real venue photography, square actions, and direct access to hours and menus |
| [Temporary dining hours](https://www.depts.ttu.edu/hospitality/Dining-Hours-Temporary.php) | Visually separate special schedules from regular hours and keep closure labels explicit |
| [Web brand guidelines](https://www.ttu.edu/brand/websites/) and [Visual Identity](https://www.ttu.edu/brand/visual-identity/) | Web palette, font hierarchy, and use of approved marks |
| [Global Template](https://www.ttu.edu/webguidelines/template/) and [Style Examples](https://www.ttu.edu/webguidelines/template/examples/) | Black utility strip, white masthead, stepped breadcrumb, charcoal footer, and square controls |
| [Texas Tech web color contrast guidance](https://tinyurl.com/w4px9nje) and [Operating Policy 72.23](https://www.depts.ttu.edu/opmanual/OP72.23.php) | Contrast combinations and university approval for reproducing registered marks |

The desktop Global Template applies a wide masthead and a narrower reading column. The sampled Hospitality location and template examples used a roughly 930px reading column at 1280px. The Planner uses a common 1200px cap so calendar cells, comparisons, and charts keep usable space. At 850px and below, a labeled menu exposes the same navigation in document flow.

## Foundations

| Figma variable | CSS token | Value and use |
| --- | --- | --- |
| TTU / Scarlet | `--scarlet` | #E90802 for rules, current navigation, chart series, and primary action hover |
| TTU / Black | `--black` | #000000 for headings, the utility strip, and primary actions |
| TTU / White | `--white` | #FFFFFF for surfaces and text on black or charcoal |
| TTU / Light Gray | `--light-gray` | #EDEDED for table headings, loading geometry, and secondary surfaces |
| TTU / Dark Gray | `--dark-gray` | #333333 for body text and the footer |
| TTU / Medium Gray | `--medium-gray` | #757575 for control edges and chart guides |
| Keyboard focus | `--focus` | #126EAB on light surfaces. White outlines mark focus in dark regions |
| Positive / Negative | `--positive`, `--negative` | #216743 and #A71B20 for semantic status, paired with visible labels or shapes |

Use locally bundled, SIL Open Font License Inter with Tahoma as the fallback. The TTU reference uses Neue Plak as its primary typeface. The project has no confirmed Neue Plak license, so Inter also serves as the heading font. Use 28–38px page headings, 22px section headings, 16px body text, and 14–15px controls. Give buttons square corners and at least 44px height. Keep white-on-black primary actions and black-on-white secondary actions. White on scarlet measures 4.67:1 and white on charcoal 12.63:1. Use dark gray for text on light gray and reserve medium gray for interfaces and chart guides.

## Components and layout

- The shared shell uses a black utility strip, white application masthead, separate breadcrumb, and charcoal footer. The utility strip identifies Texas Tech University, and the masthead and footer identify Your Dining Bucks Planner as an independent student project. The utility link takes users to the official Hospitality Services website.
- The class-project masthead displays the supplied Double T next to the application name and project disclosure. The prototype eRaider control remains text-labeled and disabled. Dining API photographs and source links retain their existing role as venue information.
- Align header, breadcrumb, content, and footer to the same 1200px cap with 32px desktop and 16px mobile gutters. Use 8px spacing steps, thin neutral separators, and scarlet section rules on the projection and planner editor.
- Home introduces a scarlet dining-link strip and an API-sourced venue photo before the projection, sortable comparison, and nutrition lookup. The venue feature rotates through photos in the existing dining response every seven seconds. Previous and next controls and labeled slide dots work manually. Photos slide in the direction of travel when motion is enabled, and rotation pauses on hover, keyboard focus, reduced motion, or when the tab is hidden. The projection stays in a caller-owned Plain slot with its original inputs and IDs. Both weekly Balance charts share a scale. Planner keeps its financial overview above the calendar and selected-day editor. Dining Info keeps the filterable list and location detail keeps hours and menus beside imagery, description, and maps. Account forms retain their original fields and share the same shell and styling.
- Keep keyboard focus visible and preserve Plain loading placeholders, retry controls, and labels for error, empty, and stale states.

## Interaction states and data

- Reserve the scrollbar gutter so navigation between long and short pages keeps the same alignment. Use the same main, header, and footer width token on every route.
- Show projected remaining Dining Bucks with cents and a semester-end label. Compare the budget and projected spending in cents when possible so exact-cent scenarios stay exact. For an over-budget scenario, emphasize the projected depletion day instead. Invalid values keep the last valid plot and show corrective text.
- Directory search matches venue names or buildings. Building and scheduled-open filters combine with search and run on the existing dining response. A clear-filters action restores the full directory. Thumbnails come from the API and keep their footprint if an image is missing or fails.
- Availability uses distinct, labeled open, closed, holiday, and unconfirmed states. The API determines schedule precedence. On detail pages, highlight the dated operating-hours row matching the API’s Central Time date.
- Home and Dining Info warm the connection to TTU’s image host. Plain binds the API’s image URLs directly. Home gives its current slide priority and prepares one following slide after the current photo loads, honoring pause, reduced motion, and supported data-saver settings. Directory thumbnails and Balance suggestions load lazily.
- Nutrition loads as its section approaches the viewport, or immediately when opened from a nutrition link. The charts reserve their space while Chart.js loads, and weekly summaries render independently.
- Weekly charts use a common Y-axis maximum and interval. Summaries distinguish sample totals, the difference from the daily target across recorded days, and the full daily breakdown. Missing days stay unrecorded.
- Planner opens on the browser’s current local date. An underline marks today independently of the selected date outline and budget state. Keep the full location name in the editor and accessible day label when the cell truncates it. Entries survive month navigation for the current page visit and reset on reload.

## Plain components

- Navbar and footer own the shared shell. The page-heading component owns the page title.
- Form fields, calendar controls and grid, financial statistics, chart content, and the comparison table use reusable slotted frames. Caller-owned slots retain their native labels, IDs, bindings, and event handlers. Initialize page behavior after Plain mounts the slots.
- The calendar keeps one native button per day. Each button has an accessible name with the full location and spending state even when the visible location is shortened.

## Motion

- Pages navigate without a cross-document fade. Reserve motion for route hover, opening menus, updating charts, changing calendar months, and pending content.
- Render the initial projection immediately, then animate edits over 190ms. Update the status and axis labels immediately. Calendar cells reveal briefly after month changes, and the selected date heading transitions when the selection changes. Menu contents enter briefly on open. Reduced motion skips these animations and chart interpolation.

## Feature inventory and equivalence

The baseline is the team's working copy at commit `46f3f44`. The comparison below applies to all records returned by the existing API.

| Original surface and elements | Redesigned equivalent |
| --- | --- |
| Shared skip link and main target, application title linked to Home, breadcrumb separator and page, Login, Home, Balance, Planner, Dining Info, current-page indication | Same targets and route labels within the shared responsive shell |
| Signed-out profile image linking to Login, signed-in profile image and native options menu, Log out, Escape and outside-click dismissal | Same two profile states and session behavior in the header |
| Footer brand and all five links with active state on Home, Balance, Planner, and Dining Info | Shared charcoal footer with the same links and disclosure on all routes |
| Home table with location name and deep link, building, scheduled availability, lowest fixed price or unavailable, sortable Location and Price controls, aria-sort and hours/menu footer link | Full-width table in document flow with building labels, availability text, sortable headers and the original links |
| Home budget and planned spending inputs, 112-day projection with balance gauge, max budget and zero labels, target line, projected line, endpoint marker, day 0/56/112 labels, timeline caption and live status | Same editable inputs and calculations, wider plot, labeled axes, legend, and readable live status |
| Home Open Planner and View Balance links | Paired primary and secondary links beneath the projection |
| Home nutrition selector including direct query/hash access, serving size, Calories, Protein, Carbohydrates, Fat, Fiber, Sodium, Sugar, published allergens, availability fallbacks | Location-first nutrition selector with published venue matches and a separate group for unassigned records. Direct item links select their group automatically. The nutrient table and fields are preserved. |
| Comparison, nutrition, dining details and suggestions loading, stale, empty and error text and retry controls | Same Plain states and actions with shared loading placeholders and feedback styling |
| Balance heading, signed-in notice, sample balance disclosure and 10.50 daily target, Last Week and This Week charts, both full daily summaries, spending bars, target line, chart axes and legend | Two ruled weekly figures with complete accessible summaries and unchanged sample data |
| Balance suggestion name and deep link, building, menu item and price, optional image | Same records in a responsive suggestion grid |
| Planner budget, Daily Avg, Total Spent, Remaining, on/over budget key, selected-day date/status, location and spending inputs, Save Day, Clear, saved feedback and pointer | Separate dated editor, top-level financial statistics, and labeled calendar key. The full date heading replaces the visual pointer. |
| Planner month/year selects and options, seven weekday headers, all day buttons and labels/states, Last Month, Next Month, overall budget swatch and status | Large calendar grid with visible spending and location, the same month navigation and day state, and the overall budget summary above. Entries remain in memory until reload |
| Dining Info title, location/building disclosure controls and indicators, selected/open state, location query deep link, scheduled status, regular weekday hours and timezone, dated hours and source link | Directory links open dedicated location pages with the original hours and source links. Existing query links redirect to the new detail route. |
| Dining menu disclosures, item names/prices or fallback, section, category, days, rotation, allergen notes and nutrition links, meal service/Dining Bucks/guest rates, external links | Same sections inside the expanded location, with ruled native menu disclosures |
| Dining sidebar selected name, image, building caption, description, TTU location link, Double T logo | Companion detail column with the same venue content and image, inline Read More and Read Less, and a map and link. The Double T appears in the shared masthead. |
| Login heading/help, email pattern, password, submit, sample Balance redirect and browser-session cookie | Compact account workspace with the same native validation and prototype session flow |
| Sign Up heading, registration message, disabled email/password and Sign Up/eRaider buttons, eRaider logo, divider and Login link | Matching account form treatment with original disabled states and Login destination |

Plain 0.1.2 continues to load component templates and behavior modules. Keep relative HTML links, the existing dining API client, local planner state, and prototype account behavior when extending the design.
