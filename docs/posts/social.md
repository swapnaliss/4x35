# Social posts (drafts for the owner)

Each post is under its own `##` heading. Replace `VIDEO-LINK` when the video is live; until then keep the app link.
Before publishing, re-check the Devpost bonus rules for the hashtag and any required tag of the Kiro account.
Image for every post: `docs/screenshots/05-review.png` (review queue with provenance per field).

## X

MT's dead address lines live on in payment files. 4x35 turns free text into ISO 20022 structured
addresses and never invents a value: no provenance, field stays empty, a human reviews. Built with Kiro.
App: https://fourx35-7k5q.onrender.com
#KiroweenHackathon26

## LinkedIn

Swift's MT messages are being retired. The free-text addresses written for them are not.

For the Kiroween 2026 hackathon I built 4x35: it turns free-text payment addresses into ISO 20022
structured or hybrid addresses, shows where each field came from, and lets a person review before
anything is exported. Then it checks the payment file against a published bank pack and says "checked
against" that pack and version, never what the bank will do.

On a contractor list of 500 synthetic records: before review: 0 pass / 500 fail; after review:
171 pass / 329 fail. The rest stay red until a person decides, because the tool does not invent values.

Kiro did real work: specs for every capability, steering for the never-invent rule, hooks, a custom
rule pack agent, MCP, a power and the Crew app.

App: https://fourx35-7k5q.onrender.com
Video: VIDEO-LINK

#KiroweenHackathon26
