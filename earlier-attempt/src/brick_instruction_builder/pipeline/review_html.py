"""Small HTML helpers so Tim can inspect each pass in a browser."""

from __future__ import annotations

from pathlib import Path


def write_html(path: Path, *, title: str, body: str) -> Path:
    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <title>{_escape(title)}</title>
  <style>
    body {{ font-family: Georgia, serif; max-width: 980px; margin: 1.5rem auto;
           padding: 0 1rem; line-height: 1.45; color: #222; background: #fafafa; }}
    h1 {{ font-size: 1.55rem; }}
    h2 {{ margin-top: 1.6rem; }}
    .note {{ background: #fff8e6; border: 1px solid #e6d9a8; padding: 0.75rem 1rem; }}
    .ok {{ background: #eef8ee; border: 1px solid #b7d7b7; padding: 0.75rem 1rem; }}
    .warn {{ background: #fdeeee; border: 1px solid #e0b4b4; padding: 0.75rem 1rem; }}
    img {{ max-width: 100%; border: 1px solid #ccc; background: #fff; }}
    .nav a {{ margin-right: 0.4rem; }}
    section {{ margin: 1.6rem 0; padding-bottom: 1.2rem; border-bottom: 1px solid #ddd; }}
    table {{ border-collapse: collapse; width: 100%; background: #fff; }}
    td, th {{ border: 1px solid #ddd; padding: 0.35rem 0.5rem; vertical-align: top; }}
    code {{ font-size: 0.92em; }}
  </style>
</head>
<body>
{body}
</body>
</html>
"""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(html, encoding="utf-8")
    return path


def _escape(text: str) -> str:
    return (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )
