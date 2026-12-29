"""Checks that run before every pick. The website script and the phone app share this file.

Sizes were set on 2022-2024 games and checked once on 2025-2026 games. Effects that did not hold in both are notes at most:
home field, the other team's injuries, playoff chances before the final week."""

FINAL_WEEK = 18


def check(key, pos, status="", practice="", missed=0, left_early=False, starts=None, regular=True, qb_starts=None, corners_out=0, home=None, indoors=None, week=0):
    """Returns (factor for the expected number of an easier Over, reason to avoid it or "", warnings, facts).
    missed: team games he just missed. starts: a quarterback's starts this season. qb_starts: the same for his quarterback."""
    factor, avoid, warnings, facts = 1.0, "", [], []
    out_of_practice = practice.lower().startswith("did not")
    if key != "pass_yds":
        if out_of_practice or (status == "questionable" and missed):
            factor = 0.80
            warnings.append("Warning: he missed the last practice, so I lowered this chance." if out_of_practice
                            else "Warning: he is questionable and this is his first game back, so I lowered this chance.")
        elif status == "questionable":
            factor = 0.92
            warnings.append("Warning: he is questionable. Players like this gain about 7% to 8% fewer yards, so I lowered this chance.")
        elif missed:
            warnings.append("Warning: this is his first game back. Easier picks on players like this win about 5 to 9 points less often.")
    if left_early and not status:
        warnings.append("Warning: he played less than half his usual snaps last game, and he is not listed as hurt. His role may be shrinking.")
    if key == "pass_yds" and not regular:
        if starts is not None and starts < 3:
            avoid = "is a backup quarterback with fewer than 3 starts this season. Backups have a very bad game about 3 times as often."
        else:
            warnings.append("Warning: he is a backup quarterback. Backups have a very bad game about 3 times as often.")
    if key in ("rec_yds", "receptions") and qb_starts == 0:
        warnings.append("Warning: his quarterback makes his first start of the season. Receivers often gain less in that game.")
    if week >= FINAL_WEEK:
        warnings.append("Warning: this is the final week. Teams that cannot change their playoff place often rest their starters.")
    if corners_out >= 2 and pos == "WR":
        facts.append(f"The other team is missing {corners_out} cornerbacks. This may help him, but I did not raise the chance.")
    if home is not None:
        facts.append(f"{'Home' if home else 'Away'} game{', indoors' if indoors else ', outdoors' if indoors is not None else ''}.")
    return factor, avoid, warnings, facts
