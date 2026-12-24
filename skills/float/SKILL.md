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
6. Add a reply to each comment, then submit it to the same review: `flo submit --manifest float.json --review <id>`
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
- Set `"mode": "pick-one"` on a group when its items are alternatives and the user should choose one. Do not use
  it for things that will all be kept.
- Files are copied, so you can overwrite them afterwards.
- In later rounds, keep approved items in the manifest. While the file is byte for byte the same, the approval
  carries over and the user does not have to look again. Do not re-render approved work: any change resets it.
- After a pick-one group is settled, drop the alternatives that were not picked and move the picked item to a
  normal group.
- A new round is refused until the user has submitted the current one.

### Replying to comments

From the second round on, answer every comment from the previous one. The user sees each reply beside their
comment and can compare both versions side by side:

```json
{
  "title": "Sword, second draft",
  "groups": [],
  "replies": [
    { "comment": "c7", "status": "fixed", "note": "Rebaked the texture across the seam" },
    { "comment": "c8", "status": "declined", "note": "The UV layout has no room. I can redo it if you want" }
  ]
}
```

(`groups` is filled in as usual.) `status` is `fixed`, `partial` or `declined`. Be honest: say `partial` if some of
it is left, and give the reason when you decline. `flo submit` lists any comments you left without a reply.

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
- `denied` needs another draft. The message can be blank, so look at the comments. If there is no message and no
  comment, ask what is wrong instead of guessing.
- `denied (approved in an earlier round, file unchanged)` means the user changed their mind about work they had
  accepted.
- `picked` names the alternative the user chose. `not picked` is not criticism of the others. A `denied` pick-one
  group means none of them were right.
- `unreviewed` means the user did not decide. Do not treat it as approval.
- `mixed` means the things inside have different verdicts.
- Comment ids are unique within the review. Use them in your replies.

`--json` gives the same feedback as JSON, including every lasso point.

`flo --help` lists the remaining commands.
