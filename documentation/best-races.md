# Best Races

The Best Races page (`/best-races`, data from `/api/best-races?commander=…&min_entries=8`) ranks the races where a commander has achieved the most, judged against their peers. The page accepts either `?commander=NAME` or `?cmdr=NAME` (`commander` wins if both are given), falling back to the selected profile.

Add `year=` (also accepted by the API) to count only results achieved in that year. Both real years and in-game years work: `2026` and `3312` are equivalent (in-game year = real year + 1286, and any value of 3300 or more is converted). With a year, results come from `results_history` so every submission in that year is considered. The top racers are still defined on all-time results. The page also has a checkbox labelled with the current in-game year (e.g. `3312`) which applies the current year's filter; the label rolls over automatically each January.

## What is considered

- Every race the commander has a result in, using each pilot's fastest stored time.
- Only races with at least `min_entries` pilots (default 8), because success is relative to the field.
- **Top racers** are commanders with at least 50 podium finishes (1st–3rd) or at least 15 wins across all races. Only the 5 with the most wins (then most podiums) are used (`TOP_RACER_MAX`), and VLADIGOR is never included (`TOP_RACER_EXCLUDED`). The commander being viewed is never counted as their own rival.

## Score

For each race, with `N` pilots, `beaten` pilots slower than the commander, and `top_faced` / `top_beaten` top racers who entered / were beaten:

```
field  = (beaten + 1) / (N + 1)
top    = (top_beaten + field) / (top_faced + 1)
margin = (clamp(margin_pct, -20, 20) + 20) / 40
score  = 0.35 * field + 0.35 * top + 0.30 * margin
```

- `field` is smoothed so that a good result in a large field counts for more than the same result in a small one.
- `top` is smoothed towards `field`, so races where no top racer entered are judged on the field alone.
- `margin_pct` is the winner's lead over 2nd place (`lead_pct`) when the commander won, otherwise minus the gap to the winner (`pct_behind_winner`). It separates a dominant win from a photo finish, which matters for commanders who win most of their races. The 20% cap is `BEST_RACES_MARGIN_CAP_PCT`.
- Ties are broken by field size, then race name.

The page has a vehicle filter and a "Hide Remote races" checkbox (hides races tagged Remote, DW3, DR1 or Colonia, the same rule as `/races-list`; the setting is shared with the other race pages). The table also shows the vehicle type pill with the race's tags, position, percentage of pilots beaten, the gap to the winner, the lead over 2nd place, and a ✓/✗ per top racer (listed in the order they finished the race) with how much faster or slower they were.
