"""Layout stage — kept as the name for passes 1–3 together.

Pass 1 finds step numbers. Pass 2 checks the sequence. Pass 3 splits each
step into an assembly picture and a parts list. `bib layout` still runs all
three so older notes keep working.
"""

from brick_instruction_builder.pipeline.regions import run_layout, run_regions
from brick_instruction_builder.pipeline.steps import looks_like_step_number


def looks_like_step_number_for_tests(
    *,
    text: str,
    height: float,
    bottom: float,
    followed_by_x: bool,
) -> bool:
    """Exposed for unit tests — same rules as pass 1."""
    return looks_like_step_number(
        text=text,
        height=height,
        bottom=bottom,
        followed_by_x=followed_by_x,
    )


__all__ = ["run_layout", "run_regions", "looks_like_step_number_for_tests"]
