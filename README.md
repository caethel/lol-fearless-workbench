# Fearless Oracle — LoL Fearless Scouting & Draft Workbench

An anti-black-box League of Legends macro scouting and Hard Fearless Draft workbench built for the **Cloud9 × JetBrains Hackathon 2026** (Category 2: Macro Scouting & Draft Management System).

**Live demo (synthetic data):** https://lol-fearless-workbench.vercel.app/


## Run locally

```
cd web
npm install
npm run dev
```

Without GRID data, the app shows a labelled synthetic demo dataset.

To use real data, place the GRID starter repository next to this project (or set `STL_DATA_DIR`), then run from the project root:

```
python3 -m pip install -r etl/requirements.txt
python3 etl/build_slice1.py
```

## Legal
GRID Hackathon Data: Governed by the proprietary Sky's The Limit 2026 — Cloud9 × JetBrains Hackathon Data License. Not open source; no redistribution or commercial use, and no use of covered data/derivatives after the license ends.

Fearless Oracle isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

Fearless Oracle was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.

The MIT License applies to this project's original code. It does not cover GRID data, data derived from it (subject to GRID's proprietary license) or Riot Games assets.