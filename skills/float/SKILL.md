---

name: float
description: Show the user images, 3D models, animations, video and audio for review with the `flo` CLI and get back precise feedback, with pixel or surface locations, times and frames, marked-up views, reference images and approve/deny verdicts. Use when you have made or changed something to look at or listen to (renders, 3D models, animations, sprites, textures, icons, UI screenshots, generated images, videos, sound effects, music) and want the user's opinion, or when they ask to review, compare or iterate on visuals.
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

- Files must be images (PNG, JPG, WebP, GIF), models (GLB, glTF, OBJ, FBX, STL, PLY), video (MP4, WebM) or audio
  (WAV, MP3, OGG, FLAC).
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

### Models

Submit the model itself rather than renders of it, so the user can turn it around and mark its surface.

- Use GLB when you have the choice. FBX and OBJ often lose material settings. Export a `.blend` to GLB first.
- Textures and buffers in separate files must be in the model's folder or below it. They are copied too.
- KTX2 textures are not supported. Draco and Meshopt compression are.
- Give meshes and materials clear names, since comments refer to them.
- The user can switch between `studio`, `daylight`, `sunset`, `night` and `flat` lighting. `flat` shows textures
  without shading. To offer only some, or choose which comes first, add it to the item:
  `{ "id": "sword", "file": "sword.glb", "lighting": ["sunset", "studio"] }`
- Pass on any warnings that `flo submit` prints if they affect what the user will see.

### Video, audio and animation

The user can play, loop, slow down and step through frames, and comment on a moment or a range.

- Encode MP4 as H.264 with `yuv420p`, and WebM as VP9. `flo submit` refuses codecs that browsers may not play.
- Use a constant frame rate, or comments will only have times and no frame numbers.
- Submit a video of something that moves rather than stills of it, and an animated model rather than a video of it.
- Every clip in a GLB, glTF or FBX file can be chosen. The first one plays when the model is opened. Give clips clear
  names, since comments refer to them.

### Shaders

A model's materials can be replaced with GLSL, by material name. `"*"` covers every material without its own:

```json
{
  "id": "sword",
  "file": "sword.glb",
  "shaders": {
    "Steel": {
      "vertex": "steel.vert",
      "fragment": "steel.frag",
      "uniforms": {
        "wear": { "value": 0.3, "min": 0, "max": 1 },
        "tint": { "value": "#8899aa" },
        "offset": { "value": [0.5, 0] },
        "scratches": { "texture": "scratches.png" },
        "uTime": { "auto": "time" }
      }
    }
  }
}
```

- The files are used as a three.js `ShaderMaterial` (WebGL 2). There is no support for JavaScript materials.
- Give numbers a `min` and `max` when the right value is a matter of taste. The user gets a slider, and you get the
  value they chose. `step` is optional.
- Hex colours arrive as linear `vec3`, and the user gets a colour picker for each. Lists of 2 to 4 numbers are vectors. Add `"srgb": true` to a texture that holds
  colours. File paths are relative to the manifest.
- `auto` values are kept up to date by float: `time` in seconds, `resolution` in pixels, and `sunDirection` (world
  space, towards the sun), `sunColor` and `ambientColor`, which follow the chosen lighting. A shader that ignores the
  last three looks the same in every lighting setup.
- End the fragment shader with `#include <tonemapping_fragment>` and `#include <colorspace_fragment>`, or colours
  come out too dark. Other three.js chunks work too, but not your own include files.
- `vertex` is optional. The default one passes on `vUv`, `vNormal` and `vWorldPosition`, both in world space, and
  handles skinning. Your own has to include the skinning chunks if the model is skinned.
- Whether a material is transparent or double-sided comes from the model file.
- Compile the shaders before submitting if you can. `flo submit` catches missing files, wrong material names and
  undeclared uniforms, but compile errors only turn up once the user opens the item. `flo wait` then stops with exit
  code 3 and prints the error. See Waiting.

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
- Exit code 3 means a shader does not compile in the user's browser. Fix it straight away, as they are looking at the
  error. Submit the whole manifest again with `--review <id>`, then wait again. The round stays open, only the broken
  items are replaced, and the user's comments are kept.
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
- Comments on models look like this:

  ```
  - c9 [surface area (brush) around (0.51, 1.14, 1) on mesh "Blade", material "Steel"]: Too shiny
    - spans (0.118, 0.943, 0.0325) to (1, 1.32, 1)
    - UV (0.559, 0.546) to (0.755, 0.627)
    - seen from (5.13, 2.69, 2.72) looking at (0, 1, 0), daylight lighting
    - marked view: /.../attachments/e538.png
  ```

  - Positions are in the file's own coordinates and units, with the transforms of its nodes applied. glTF is Y up,
    so its (x, y, z) is (x, -z, y) in Blender.
  - UVs are as stored in the file. V runs down from the top of the texture in glTF, and up from the bottom in OBJ
    and FBX. An area across a seam has several UV ranges.
  - When an animation or shader had moved the spot, `seen at` says where it appeared. The position is still the one
    on the mesh in its rest pose. `follows bone "Hand.R"` names the bone that moves it the most.
  - `shader time 1.75s` is the value of `time` when it was marked.
  - Only surfaces the user could see are included. Look at the marked view to judge what they meant.
- Comments on things that play say when:

  ```
  - c10 [from 1.2s to 1.85s]: Too harsh
  - c11 [point at pixel (640, 212) of 1280x720, at 2.5s (frame 60)]: The hand pops here
    - marked view: /.../attachments/0b7c.png
  - c12 [surface point at (0.4, 1.1, 0.2) on mesh "Arm", at 0.5s in clip "Walk"]: Clips through the coat
  ```

  - Frames count from 0, so frame 60 is the 61st. Blender's first frame is usually 1. `frame:` instead of
    `marked view:` is a picture of the whole frame, for a comment on a moment without a spot.
  - A range covers everything from its start to its end, so look at or listen to all of it.
- Comments can also be on a group or, at the top, on everything.
- `approved` can still come with comments. Address them, but do not rework the rest of that item.
- `denied` needs another draft. The message can be blank, so look at the comments. If there is no message and no
  comment, ask what is wrong instead of guessing.
- `denied (approved in an earlier round, file unchanged)` means the user changed their mind about work they had
  accepted.
- `picked` names the alternative the user chose. `not picked` is not criticism of the others. A `denied` pick-one
  group means none of them were right.
- `Tuned: wear of "Steel" from 0.3 to 0.45` means the user moved a slider. Colours look the same, as in
  `from #8899aa to #aab4c0`. Use that value from then on. If the item
  was approved, the approval was for that value: put exactly it in the manifest and the approval carries over.
- `Could not be shown:` means a shader was still broken when they submitted, so they never saw that item.
- `unreviewed` means the user did not decide. Do not treat it as approval.
- `mixed` means the things inside have different verdicts.
- Comment ids are unique within the review. Use them in your replies.

`--json` gives the same feedback as JSON, including every lasso point, and the position, normal, UV and triangle of
each sample in a marked model area.

`flo --help` lists the remaining commands.
