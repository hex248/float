# float

A local review tool for iterating on visuals and audio with an agent. The agent submits work, the user
comments on it in a browser, and the agent gets structured feedback saying exactly what each comment points at.

The project is `float`. The command is `flo`, because `float` is a reserved word in zsh and ksh: there,
`float submit x` exits 0 and declares variables instead of running anything.

## Flow

Draft, submit for review, redraft from the comments, submit again, repeat until approved.

`flo submit` returns straight away and `flo wait` blocks. Whether to wait in the foreground or in a background
shell is up to the user and their agent.

## Model

- Review > round > group > item. Item ids stay the same between rounds, which is how versions are compared.
- Every submitted file is copied, so overwriting the original does not affect earlier rounds.
- Everything lives in `~/.local/share/float`.

### Verdicts

- Items, groups and the whole batch can be approved or denied. Approving with comments is fine.
- Denying prompts for a message, which can be blank.
- An item verdict replaces the option to judge its group, and a group or item verdict replaces the option to
  judge the batch. Clearing those verdicts brings the option back.
- A batch with a `pick-one` group cannot be judged as a whole, since approving it would leave the choice open.
- Judging one item inside an already judged group keeps the group's verdict on the other items.
- Nothing reaches the agent until the user submits the review. Unreviewed items are reported as unreviewed.

### Comments

A comment targets an item, a group or the batch, can carry image attachments, and has an optional place and an
optional time.

| Type           | Place                             | Time                                            |
| -------------- | --------------------------------- | ----------------------------------------------- |
| Image          | Point or area                     | None                                            |
| Audio          | None                              | Moment or range                                 |
| GIF            | Point or area                     | Frame or range                                  |
| Video          | Point or area, fixed in the frame | Frame or range, with a waveform if it has sound |
| Animated model | Surface point or area             | Clip name, plus moment or range                 |

Image areas are a rect or a lasso. Model areas are a rect or lasso projected onto the visible surface, or a brush
that paints on the surface.

A model comment records position, normal, mesh, material, triangle ids, UVs, camera, lighting and a marked
screenshot. Positions are in the coordinates of the file. An area is stored as up to 256 samples spread over the
surface, so it can be painted from several angles and does not depend on the mesh staying the same. On animated models the mark follows the surface, and the nearest bone and pose are included.

## Look

The interface matches the website: light by default with a dark theme, and clay for the main buttons, the comment
pins and the frame round the work. The stage itself stays a neutral grey, so the interface does not change how the
work's colours look. Without WebGL the same buttons are plain. The clay is shared with the website, in `src/clay`.

## Viewers

- **Image:** PNG, JPG, WebP.
- **Model:** GLB/glTF (recommended), OBJ, FBX, STL, PLY. Orbit, zoom, pan, and double-click to set the orbit centre.
  Studio, daylight, sunset, night and flat lighting. Models can only use files in their own folder. FBX shows a warning that materials may convert imperfectly.
- **Shaders:** GLSL files and a list of uniforms, assigned by material name or `*`. GLSL and GLB materials only, no
  JavaScript materials. Selection runs the same vertex shader so clicks hit displaced surfaces. Uniforms with a
  `min` and `max` get a slider, colours get a colour picker, and the tuned values are part of the feedback. An approval is for the tuned values, so
  using them in the next round keeps it. Time, resolution and the light can be passed in automatically. Marks are kept
  on the undisplaced mesh, so they follow the surface when a slider or the time moves it.
- **Audio:** waveform timeline. WAV, MP3, OGG, FLAC.
- **Video:** MP4 (H.264) and WebM, with sound off for the older version when comparing. Codecs that browsers may not
  play are refused when submitting.
- **GIF:** decoded by float, since browsers cannot pause one.
- **Animation:** every clip in a GLB, glTF or FBX file, and the rest pose. Marks are kept in the rest pose.
- Timed media share one timeline with play, loop, speed and frame stepping. Marking pauses on the marked frame, and a
  selected range is what plays until its comment is added. Frames count from 0, and are only named when every frame
  of a video lasts equally long.

## Rounds

- Submitting names everything that is still undecided or was denied without a reason, since a submitted round cannot be reopened.
- Compare with the previous round side by side, with linked cameras and playback.
- The agent replies to each comment, shown beside the original.
- Approved items carry over collapsed if they are resubmitted. Approval resets if the file changes.
- A `pick-one` group offers alternatives. Picking one does not deny the rest.

- If a shader does not compile in the browser, `flo wait` stops with the error straight away. Submitting again replaces
  only the broken items in the open round. Comments are kept, but not verdicts on what could not be seen.

## CLI

| Command                             | Purpose                                         |
| ----------------------------------- | ----------------------------------------------- |
| `flo submit <files...>`             | Quick submission without a manifest             |
| `flo submit --manifest float.json`  | Groups, shaders, lighting, pick-one and replies |
| `flo submit --review <id>`          | Add the next round                              |
| `flo wait <id>`                     | Block until feedback arrives. Safe to rerun     |
| `flo feedback <id>`                 | Print the feedback again                        |
| `flo list`, `open`, `prune`, `stop` | Housekeeping                                    |

```json
{
  "title": "Sword, second draft",
  "groups": [
    {
      "id": "sword",
      "mode": "review",
      "items": [
        {
          "id": "blade",
          "file": "blade.glb",
          "lighting": ["studio", "sunset"],
          "shaders": {
            "Steel": {
              "vertex": "steel.vert",
              "fragment": "steel.frag",
              "uniforms": { "wear": { "value": 0.3, "min": 0, "max": 1 } }
            }
          }
        }
      ]
    }
  ],
  "replies": [{ "comment": "c4", "status": "fixed", "note": "Rebaked across the seam." }]
}
```

## Network

Localhost only by default, rejecting other hostnames and cross-origin writes. `--host 0.0.0.0` makes it reachable
from elsewhere and requires the access token included in the printed URL.

The server cannot be asked to read a path or to create a submission. The CLI writes those to disk itself.

## Build order

1. Full loop with images: CLI, server, comments, verdicts, submit, wait, skill
2. Rounds: comparison, replies, carry-over, pick-one
3. Models: viewer, lighting, surface comments, area selection
4. Shaders: GLSL and sliders
5. Timeline: audio, then video, GIF and model animation
