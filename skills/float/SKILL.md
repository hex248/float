---

name: float
description: Show the user images for review with the `flo` CLI and get back precise feedback, with pixel locations, marked-up views, reference images and approve/deny verdicts. Use when you have made or changed something visual (renders, sprites, textures, icons, UI screenshots, generated images) and want the user's opinion, or when they ask to review, compare or iterate on visuals.
---

# float

`flo` puts your work on a local web page where the user marks and comments on it. You get back what they said and
exactly where they pointed. The command is `flo`. Never run `float`: zsh treats it as a keyword, exits 0 and does
nothing.

## The loop

1. Make a draft.
2. Submit it: `flo submit --manifest float.json`
3. Give the user the printed link.
4. Get their feedback: `flo wait <id>`
5. Make the next draft from the comments.
6. Submit it to the same review: `flo submit --manifest float.json --review <id>`
7. Repeat until everything is approved.

Check your own work before submitting, so the user's time goes on what only they can judge.

## Submitting

For a few files: `flo submit front.png side.png --title "Sword renders"`

To name and group them, write a manifest. File paths are relative to it:

```json
{
  "title": "Sword, first draft",
  "groups": [
    {
      "id": "blade",
      "title": "Blade",
      "items": [
        { "id": "blade-front", "title": "Front", "file": "renders/front.png" },
        { "id": "blade-side", "title": "Side", "file": "renders/side.png" }
      ]
    }
  ]
}
```

- Files must be PNG, JPG or WebP. For models, video or audio, submit still renders or screenshots.
- Ids use lowercase letters, numbers and hyphens. Item ids are unique across the manifest. Keep the same id for the
  same thing in every round.
- Group things the user will judge together.
- Files are copied, so you can overwrite them afterwards.
- A new round is refused until the user has submitted the current one.

## Waiting

`flo submit` returns immediately. `flo wait <id>` blocks until the user submits, which can take a long time.

- If you can run background shells, run `flo wait <id>` in one. Carry on with work that does not depend on the
  feedback, or end your turn if you will be notified.
- Otherwise run it in the foreground. If your shell has a time limit, use `--timeout <seconds>` below that limit.
  Exit code 2 means there is no feedback yet, so run it again.
- Stopping `wait` loses nothing. `flo feedback <id>` prints submitted feedback again.

## Reading feedback

```
### Item blade-front: Front

Source: /work/renders/front.png
Verdict: denied
Message: Close, but the seam is distracting
- c7 [rect (410, 96) to (520, 700) of 1024x1024]: Make the texture seamless
  - marked view: /.../marked/1b9d.png
  - attachment: /.../attachments/77aa.png
```

- Open every marked view and attachment before changing anything. The marked view shows the spot in yellow. An
  attachment is usually a reference for what the user wants.
- Pixels count from the top left of the submitted image.
- Comments can also be on a group or, at the top, on everything.
- `approved` can still come with comments. Address them, but do not rework the rest of that item.
- `denied` needs another draft. The message can be blank, so look at the comments.
- `unreviewed` means the user did not decide. Do not treat it as approval.
- `mixed` means the things inside have different verdicts.
- Comment ids are unique within the review. When you submit the next round, tell the user what you did about each.

`--json` gives the same feedback as JSON, including every lasso point.

`flo --help` lists the remaining commands.
