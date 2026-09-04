# Level analysis (2026-09-02) — Arrow / Take Me Out / Worm Maze

Parameterised BigQuery templates behind the "Level Aksiyon Planı" report. Placeholders: `__P__` project,
`__DS__` dataset, `__A__`/`__B__` (and `__C__`) yyyymmdd. Datasets: arrow-sort-out.analytics_542727652,
take-me-out-62e81.analytics_546256933, worm-maze.analytics_547283417.

- q1.sql  per-platform per-level funnel: starters, completers, fails, post-win continuation split by
          "saw an interstitial at this level" vs not, uninstall-with-this-as-last-level (Android), median time-to-win
- q2.sql  install-cohort D1/D3/D7/D14, uninstall %, ARPU + LTV by day since install, eCPM
- q3.sql  ad revenue by format / network / day
- q_exp.sql  A/B arms (experiment_exposure within a day of install) → retention, reach, ARPU
- q_un.sql   Android uninstall timing buckets vs max level reached
- q_coh.sql  matched-window install cohorts (same observation horizon) for before/after comparisons
- q_s1.sql   first-session depth
- an.py      derives per-level metrics + binomial-SE flags from the q1 CSVs (expects bq/<name>.csv)

Traps baked in: `level` is int on Android / double on iOS (COALESCE); many days exist ONLY as
events_intraday_* → filter with REGEXP_EXTRACT(_TABLE_SUFFIX, r'([0-9]{8})$'); app_remove is Android-only;
never compare reach across windows of different length (old users pass through deep levels).
