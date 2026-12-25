# makes takes of every line: python generate.py <folder> [takes]. needs mlx-audio 0.6.12
import json
import sys
from pathlib import Path

import mlx.core as mx
import numpy as np
from mlx_audio.audio_io import write as write_audio
from mlx_audio.tts.utils import load_model

MODEL = "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-bf16"

folder = Path(sys.argv[1])
takes = int(sys.argv[2]) if len(sys.argv) > 2 else 5
folder.mkdir(parents=True, exist_ok=True)
model = load_model(MODEL)
for line in json.loads((Path(__file__).parent / "lines.json").read_text()):
    for take in range(takes):
        # seeded, so a take can be made again
        mx.random.seed(100 + take)
        parts = model.generate_voice_design(text=line["say"], instruct=line["voice"], language="English")
        audio = np.concatenate([np.array(part.audio) for part in parts])
        write_audio(str(folder / f"{line['id']}-{take}.wav"), audio, model.sample_rate)
        print(line["id"], take, f"{len(audio) / model.sample_rate:.2f}s", flush=True)
