<h1><img src="site/public/logo.png" alt="float" width="320" /></h1>

https://github.com/user-attachments/assets/a550cefe-ab19-40d4-aed9-ccdc9c8de908

Iterate on visuals and audio with an agent. The agent submits images, 3D models, video or audio, you mark them up and
comment in your browser, and the agent gets back what you said and exactly where you pointed.

It reviews images, GIFs, models with their animations and GLSL shaders, video and audio. How it all works is described
in [docs/spec.md](docs/spec.md).

## Install

Needs [Bun](https://bun.sh).

```sh
bun install
bun run build
ln -s "$PWD/dist/flo" ~/.local/bin/flo
```

Then link `skills/float` into your agent's skills folder.

## Use

```sh
flo submit front.png side.png --title "Sword renders"
flo wait <id>
```

`flo --help` covers the rest. The command is `flo` because `float` is a reserved word in zsh.

Reviews are kept in `~/.local/share/float`. The server only accepts connections from this machine unless you pass
`--host 0.0.0.0`, which also makes the token in the link required.

## Develop

```sh
bun run flo --help   # run from source
bun run check        # lint, types and tests
bun run test:e2e     # build, then a full review in Chromium
```
