Drop or save any downloaded Voter Roll .pdf, .html, or .json files into this folder (`imports/`).
The background watcher (`npm run watch-imports`) will automatically:
1. Parse every voter record from the file
2. Save them into MongoDB (`madhuban_voter_db.voters`)
3. Move completed files into `imports/processed/` (or `imports/failed/` if unreadable)

They will automatically appear in the UI at http://localhost:5173/!

