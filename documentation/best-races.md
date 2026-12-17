# Best Races

The Best Races page (`/best-races`, data from `/api/best-races?commander=…&min_entries=8`) ranks the races where a commander has achieved the most, judged against their peers.

## What is considered

- Every race the commander has a result in, using each pilot's fastest stored time.
- Only races with at least `min_entries` pilots (default 8), because success is relative to the field.
- **Top racers** are commanders with at least 50 podium finishes (1st–3rd) or at least 15 wins across all races. The commander being viewed is never counted as their own rival.

## Score

For each race, with `N` pilots, `beaten` pilots slower than the commander, and `top_faced` / `top_beaten` top racers who entered / were beaten:

```
field = (beaten + 1) / (N + 1)
top   = (top_beaten + field) / (top_faced + 1)
score = 0.5 * field + 0.5 * top
```

- `field` is smoothed so that a good result in a large field counts for more than the same result in a small one.
- `top` is smoothed towards `field`, so races where no top racer entered are judged on the field alone.
- Ties are broken by field size, then race name.

The page has a vehicle filter and a "Hide Remote races" checkbox (hides races tagged Remote, DW3, DR1 or Colonia, the same rule as `/races-list`; the setting is shared with the other race pages). The table also shows the vehicle type pill with the race's tags, position, percentage of pilots beaten, the gap to the winner, and a ✓/✗ per top racer with how much faster or slower they were.
