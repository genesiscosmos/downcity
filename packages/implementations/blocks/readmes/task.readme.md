# Task archive

Tasks no longer start work, scripts or reminders. Stored `enabled` flags describe the old schedule, not a live timer. Open Tasks to review retained items and history. You can still accept a result or save feedback; feedback never starts another run.

## Move an automation to Hooks

1. Stop the old City process and let in-flight work finish. Back up the complete data root. Do not run two versions against the same data.
2. Check the task ID, last successful occurrence, timezone, delivery destination, Agent and Workspace. Compare existing Hooks first. Missed occurrences will not be replayed.
3. Create a paused Hook for the next future occurrence. Use a one-time or daily clock, or an installed watch. Check the timezone and intended recipients. Arbitrary cron expressions and legacy scripts are not converted automatically. Keep unsupported cases inactive.
4. Review and approve the rule. For a Generated Block, preview and approve its exact source, then bind the approved version. Enable one rule only and verify the first delivery against its run record.
5. Before rollback, pause the replacement and verify no work remains in flight. Restoring an old runtime can reactivate old `enabled` schedules.
