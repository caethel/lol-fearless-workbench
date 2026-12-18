# lol-fearless-workbench

## Slice 1 data build

Keep the GRID starter repository next to this project. The ETL reads it from
`STL_DATA_DIR` (default `../stl-hackathon-2026-grid-starter`) and writes only
small aggregate JSON files to the ignored `web/public/data/` directory.

```bash
python3 -m pip install -r etl/requirements.txt
python3 etl/build_slice1.py
pytest
```

`data/champion_roles.json` is the editable role source of truth. It contains
starter assignments for champions observed in the completed-game drafts; review
and adjust the standard `TOP`, `JGL`, `MID`, `BOT`, and `SUP` tags as needed.
The generated JSON is local-only and should not be committed or shared outside
the hackathon team. The ETL counts valid feed sessions independently, so the
valid first session of series `2885343` is retained while its invalid second
session is excluded.

## Font

The logo and main view titles use Devil Breeze Demi by WesLo Fonts (Wesley Pastrana), downloaded from [DaFont](https://www.dafont.com/devil-breeze.font) and served locally from `web/public/fonts/`. The font is free for personal use; the author requires permission for commercial use. Obtain permission from the author before using this font commercially.