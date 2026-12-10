# /channels redesign: feature parity checklist

Every control on the old 4,190-line `app/channels/page.tsx` and where it lives now.
Verified on the lab (http://localhost:18247) at 390 px and 1440 px, light and dark.

| Old control (old page) | New home | Verified |
|---|---|---|
| Header "TV Channels" + subtitle | Page header (subtitle hidden < sm) | ✅ shots `*-01-list` |
| Header **Export M3U** (`/media.m3u`) | Page header button; also channel overflow menu → Export M3U / Copy M3U link | ✅ |
| Mobile channel `<Select>` dropdown | Replaced by the phone list screen (search, chips, groups) → detail screen | ✅ `390-*-01-list`, `390-*-02-*` |
| Desktop `ChannelSidebar` list | `ChannelListRail` (search, filter chips, collapsible groups, virtualized > 30 rows, resizable 280–420 px, width remembered) | ✅ 200-channel run |
| Create channel inline form (number, name, icon, group select/custom) | `ChannelFormSheet` mode=create (rail **Add**, phone FAB **Add channel**, key `n`) | ✅ `*-10-new-channel` |
| Create → "From Collections" (`BulkCreateFromCollections`) | Same component, same tab inside the create sheet | ✅ |
| Edit form (number, name, icon, group, catchup on/off + window) | `ChannelFormSheet` mode=edit (row pencil; overflow → Edit channel) | ✅ prefilled check |
| Channel header **Watch** (`/guide/?play=N`) | Hero header Watch | ✅ |
| Channel header **Delete** (no confirm) | Overflow → Delete channel, now with a confirm dialog | ✅ |
| 4-stat block (shows, movies, total items, generated programs) | Hero stat chips (same numbers) | ✅ |
| Tabs Programming / Schedule ("Coming soon") / Filler (placeholder) | Tabs Programming / **Schedule (real 24 h timeline)** / Filler (same placeholder) / **Rules** | ✅ `*-03-schedule`, `*-05-filler` |
| Programming: Channel Configuration list, drag to reorder, expand show → episodes, episode drag reorder, remove item | `ChannelProgrammingTab` + `ChannelProgrammingList` (same handlers); new per-row menu: Move to top, Shuffle on/off, Remove | ✅ |
| Programming: Shuffle All | Programming tab toolbar + Arrange menu | ✅ |
| Programming: Add Content | Hero Add Content + Programming toolbar Add Content | ✅ |
| Mobile "Quick Actions" card (regenerate, shuffle…) | Hero Regenerate + **Arrange** menu | ✅ `*-06-arrange-menu` |
| Desktop Quick Actions select: Regenerate, Quick Shuffle, Shuffle All, Clear Auto-Sort, Smart Shuffle ×4, Sort ×9, Franchises, Reverse | `ChannelActionsMenu` ("Arrange"), same items and handlers; picking a franchise opens the Rules tab with the preview | ✅ |
| Franchise preview panel (Link franchise & auto-add / Sort only / Cancel) | Rules tab → "Order & Franchise" card | ✅ `*-04-rules` |
| Programming Rules card (Default Episode Order, Respect Episode Order, Block Shuffle) | Rules tab → "Programming Rules" card (same ids `respect-order`, `block-shuffle`) | ✅ |
| AddContentDialog: search, filters panel (all filters), Clear Selection, tabs TV Shows / Movies / Collections, Select All, Add N…, per-movie Add, collections Add, episode/season picker, per-show Add Selected, automation section, Cancel, Add Selected (N) | `AddContentSheet`: desktop split pane with selection tray; phone full-screen Browse › Select › Review; all the same controls; filters behind "Filters (N active)" with removable chips; automation in the tray / Review step | ✅ payload diff identical |
| `?channelId=` deep link; `/channels/[id]` redirect | Same; also reads `?channel=` and old `/channels/<id>` paths | ✅ |

## New (no old equivalent)

- Rail multi-select: bulk delete (confirm lists names), bulk group, bulk catchup on/off.
- Rail reorder mode with drag + preview numbers → `channels.reorder` (one transaction).
- Duplicate channel (overflow menu), built from existing APIs. Per-show "auto-add new episodes" is not exposed by the lineup API, so copies start with it off.
- Phone detail sticky bar: Back / previous / next channel; browser Back returns to the list.
- Desktop shortcuts: `/` search, `n` new channel, `r` regenerate (ignored while typing or in a dialog).
- Error boundary per tab, skeletons, empty states, toast on every mutation.
- Bulk and duplicate calls are paced (one at a time, retry on refusal) because the bundled nginx rate-limits `/rpc` to ~10 req/s.

## Kept but no longer rendered

- `components/channels/ChannelSidebar.tsx`, `ChannelDetailPanel.tsx` (files kept, unused by the page).
- `InlineBulkCreateFromCollections` (was already unused; moved verbatim).
